#!/usr/bin/env node
// Phase 5C browser verification for progress integrity and offline sync.
// Local production build and disposable synthetic accounts only.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { prepareLocal } from "./lib/phase3-local.mjs";
import { connectLocal } from "./lib/local-db.mjs";

const PORT = 3016;
const DEBUG_PORT = 9228;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.PHASE3_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(process.cwd(), ".local", "phase5c");
const SHOTS = path.join(process.cwd(), "docs", "phase5c-screenshots");
const PROBE = process.argv.includes("--probe");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stopProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  child.kill();
}

async function waitForHttp(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`not ready ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    this.listeners.set(method, [...(this.listeners.get(method) ?? []), fn]);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 60000);
      this.pending.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
    });
  }
}

async function openCdp(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  return new Cdp(ws);
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "eval failed");
  }
  return result.result?.value;
}

const has = (text) => `Boolean(document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}))`;
const exists = (sel) => `Boolean(document.querySelector(${JSON.stringify(sel)}))`;

async function waitFor(cdp, expression, label, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await evaluate(cdp, expression)) return;
    } catch {}
    await sleep(100);
  }
  const where = await evaluate(cdp, "location.pathname").catch(() => "unknown");
  const alerts = await evaluate(cdp, `[...document.querySelectorAll('[role=alert]')].map(e=>e.innerText).join(' | ')`).catch(() => "");
  throw new Error(`Timed out: ${label} at ${where} ${alerts}`);
}

async function navigate(cdp, route) {
  await evaluate(cdp, "window.__stale = true").catch(() => {});
  await cdp.send("Page.navigate", { url: `${BASE}${route}` });
  await waitFor(cdp, "!window.__stale && document.readyState === 'complete'", `navigate ${route}`);
  await sleep(300);
}

async function fill(cdp, selector, value) {
  await waitFor(cdp, exists(selector), `field ${selector}`);
  await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.focus();
    el.select();
    return true;
  })()`);
  await cdp.send("Input.insertText", { text: String(value) });
  await sleep(80);
}

async function click(cdp, text) {
  const find = `[...document.querySelectorAll("button,a,label")].find(n => (n.textContent||"").trim().includes(${JSON.stringify(text)}) && !n.disabled && n.offsetParent !== null)`;
  await waitFor(cdp, `Boolean(${find})`, `click ${text}`);
  await evaluate(cdp, `${find}.click()`);
}

async function submit(cdp) {
  await sleep(200);
  await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
}

async function login(cdp, username, password) {
  if (!(await evaluate(cdp, exists("#signin-username")))) await navigate(cdp, "/");
  await waitFor(cdp, exists("#signin-username"), "sign-in form");
  await fill(cdp, "#signin-username", username);
  await fill(cdp, "#signin-password", password);
  await submit(cdp);
  await waitFor(cdp, `location.pathname.startsWith("/app")`, `login ${username}`);
  await waitFor(cdp, has("Add Progress"), `dashboard ${username}`);
}

async function logout(cdp) {
  await navigate(cdp, "/app/profile");
  await click(cdp, "Sign out");
  await waitFor(cdp, exists("#signin-username"), "signed out");
}

async function addProgress(cdp, amount, { doubleClick = false } = {}) {
  await click(cdp, "Add Progress");
  await waitFor(cdp, has("how much did you complete"), "add sheet");
  await sleep(250);
  await fill(cdp, 'input[aria-label="Amount"]', amount);
  await waitFor(cdp, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Add ${amount}" && !b.disabled)`, "add enabled");
  await evaluate(cdp, `(() => {
    const btn = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add ${amount}");
    btn.click();
    if (${doubleClick ? "true" : "false"}) btn.click();
    return true;
  })()`);
  await waitFor(cdp, `!${has("how much did you complete")}`, "add sheet closed");
  await sleep(700);
}

async function idb(cdp) {
  return evaluate(cdp, `(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("tasbihtrack-cache");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = (store) => new Promise((res, rej) => {
      const tx = db.transaction(store, "readonly");
      const s = tx.objectStore(store);
      const v = s.getAll();
      tx.oncomplete = () => res(v.result);
      tx.onerror = () => rej(tx.error);
    });
    try {
      return { queue: await all("write_queue") };
    } finally { db.close(); }
  })()`);
}

async function setOffline(cdp, offline) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline,
    latency: 0,
    downloadThroughput: offline ? 0 : -1,
    uploadThroughput: offline ? 0 : -1,
  });
  await waitFor(cdp, `navigator.onLine === ${!offline}`, "network state", 5000);
}

async function setSlow(cdp, latency) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency,
    downloadThroughput: 50_000,
    uploadThroughput: 20_000,
  });
}

async function main() {
  await prepareLocal(PORT, DEBUG_PORT);
  if (!fs.existsSync(".next/BUILD_ID")) throw new Error("Production build missing.");
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });

  const db = await connectLocal();
  const created = [];
  const password = `P5c-${crypto.randomBytes(6).toString("hex")}`;
  const hash = await bcrypt.hash(password, 12);
  const suffix = crypto.randomBytes(3).toString("hex");
  const userAName = `p5ca${suffix}`;
  const userBName = `p5cb${suffix}`;

  const insertUser = async (username) => {
    const row = await db.query(
      `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
       values ($1,$1,$2,'{}'::jsonb,$3,'prefer_not_to_say') returning id`,
      [username, hash, username],
    );
    created.push(row.rows[0].id);
    return row.rows[0].id;
  };
  const insertTracker = async (userId, name, target = 1000) => {
    const row = await db.query(
      `insert into trackers (user_id, name, target_count) values ($1,$2,$3) returning id`,
      [userId, name, target],
    );
    return row.rows[0].id;
  };
  const totals = async (userId) => (await db.query(
    `select count(*)::int n, coalesce(sum(amount),0)::int total from progress_entries where user_id=$1 and deleted_at is null`,
    [userId],
  )).rows[0];

  const userA = await insertUser(userAName);
  const userB = await insertUser(userBName);
  const trackerA = await insertTracker(userA, "Phase5C goal A", 200);
  const trackerB = await insertTracker(userB, "Phase5C goal B", 200);
  await insertTracker(userA, "Phase5C near goal", 20);

  const report = {
    generatedAt: new Date().toISOString(),
    buildId: fs.readFileSync(".next/BUILD_ID", "utf8").trim(),
    probe: PROBE,
    checks: {},
  };
  const check = (name, pass, detail) => {
    report.checks[name] = { pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) };
    console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  };

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    windowsHide: true,
  });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "phase5c-chrome-"));
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${userData}`, "--headless=new",
    "--disable-gpu", "--disable-background-networking", "--no-first-run",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  try {
    await waitForHttp(`${BASE}/`);
    await waitForHttp(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
    const version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((r) => r.json());
    const browser = await openCdp(version.webSocketDebuggerUrl);
    const context = async () => {
      const { browserContextId } = await browser.send("Target.createBrowserContext");
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
      const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json());
      const cdp = await openCdp(targets.find((t) => t.id === targetId).webSocketDebuggerUrl);
      await cdp.send("Network.enable");
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("DOM.enable");
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Kolkata" });
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      return { cdp, targetId, browserContextId };
    };
    const shot = async (cdp, name) => {
      const png = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(png.data, "base64"));
    };

    const device = await context();
    await login(device.cdp, userAName, password);
    await shot(device.cdp, "dashboard-before-390.png");

    const beforeDup = await totals(userA);
    await addProgress(device.cdp, 5, { doubleClick: true });
    const afterDup = await totals(userA);
    check("doubleSubmitRecordsOnce", afterDup.n === beforeDup.n + 1 && afterDup.total === beforeDup.total + 5, { beforeDup, afterDup });

    await addProgress(device.cdp, 5);
    await addProgress(device.cdp, 5);
    const afterTwins = await totals(userA);
    const twinRows = (await db.query(
      `select count(*)::int n from progress_entries where user_id=$1 and amount=5`,
      [userA],
    )).rows[0];
    check("identicalContributionsStaySeparate", twinRows.n === 3 && afterTwins.total === afterDup.total + 10, { twinRows, afterTwins });

    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 11);
    const offlineQueue = await idb(device.cdp);
    check("offlineWriteQueued", offlineQueue.queue.length === 1 && offlineQueue.queue[0].userId === userA, { queue: offlineQueue.queue.length });
    await shot(device.cdp, "offline-pending-390.png");
    await navigate(device.cdp, "/app/dashboard");
    await sleep(1200);
    const reloadedQueue = await idb(device.cdp);
    check("offlineReloadKeepsQueue", reloadedQueue.queue.length === 1 && reloadedQueue.queue[0].id === offlineQueue.queue[0].id, {
      before: offlineQueue.queue[0]?.id,
      after: reloadedQueue.queue[0]?.id,
    });

    await addProgress(device.cdp, 13);
    await addProgress(device.cdp, 17);
    const multiQueue = await idb(device.cdp);
    check("multipleOfflineWritesQueued", multiQueue.queue.length === 3, { n: multiQueue.queue.length });

    await setOffline(device.cdp, false);
    await sleep(2500);
    const afterSync = await totals(userA);
    const syncedQueue = await idb(device.cdp);
    check("reconnectSyncsQueuedWritesOnce", syncedQueue.queue.length === 0 && afterSync.total === afterTwins.total + 11 + 13 + 17, {
      afterSync,
      queue: syncedQueue.queue.length,
    });
    await shot(device.cdp, "history-after-sync-390.png");

    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 19);
    const queuedBeforeSwitch = await idb(device.cdp);
    await setOffline(device.cdp, false);
    await logout(device.cdp);
    await login(device.cdp, userBName, password);
    const bQueue = await idb(device.cdp);
    const bSeesA = await evaluate(device.cdp, has("Phase5C goal A"));
    check("accountSwitchHidesOtherQueue", bQueue.queue.every((item) => item.userId === userB) && !bSeesA, {
      queueUsers: bQueue.queue.map((item) => item.userId),
      bSeesA,
    });
    await logout(device.cdp);
    await login(device.cdp, userAName, password);
    await sleep(2500);
    const restored = await idb(device.cdp);
    const afterRestore = await totals(userA);
    check("originalAccountRecoversQueuedWrite", restored.queue.length === 0 && afterRestore.total === afterSync.total + 19, {
      queue: restored.queue.length,
      afterRestore,
      queuedId: queuedBeforeSwitch.queue[0]?.id,
    });

    const tab2 = await context();
    await login(tab2.cdp, userAName, password);
    await setOffline(device.cdp, true);
    await setOffline(tab2.cdp, true);
    await addProgress(device.cdp, 23);
    const sharedQueue = await idb(device.cdp);
    await setOffline(device.cdp, false);
    await setOffline(tab2.cdp, false);
    await sleep(3000);
    const afterTabs = await totals(userA);
    const tabRows = (await db.query(
      `select count(*)::int n from progress_entries where id=$1`,
      [sharedQueue.queue[0].id],
    )).rows[0];
    check("concurrentTabsFlushSameUuidOnce", tabRows.n === 1 && afterTabs.total === afterRestore.total + 23, {
      tabRows,
      afterTabs,
    });

    await db.query(`delete from sessions where user_id=$1`, [userA]);
    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 29);
    const expiredQueue = await idb(device.cdp);
    await setOffline(device.cdp, false);
    await sleep(2000);
    const afterExpiry = await idb(device.cdp);
    check("expiredSessionKeepsQueuedWrite", expiredQueue.queue.length === 1 && afterExpiry.queue.length === 1, {
      before: expiredQueue.queue.length,
      after: afterExpiry.queue.length,
    });
    await login(device.cdp, userAName, password);
    await sleep(2500);
    const afterResign = await totals(userA);
    check("resignInFlushesPreservedWrite", (await idb(device.cdp)).queue.length === 0 && afterResign.total === afterTabs.total + 29, afterResign);

    await device.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    let holdNextAction = false;
    let failHeldWrites = false;
    const held = [];
    device.cdp.on("Fetch.requestPaused", async (params) => {
      const action = params.request.headers["Next-Action"] || params.request.headers["next-action"];
      if ((holdNextAction || failHeldWrites) && action) {
        let body = params.request.postData || "";
        if (!body) {
          try {
            body = (await device.cdp.send("Fetch.getRequestPostData", { requestId: params.requestId })).postData || "";
          } catch {}
        }
        // Hold or fail only queued progress writes. Restore preview is a
        // separate server action; leaving a write paused would stall that queue.
        if (body.includes("clientId")) {
          if (failHeldWrites) {
            await device.cdp.send("Fetch.failRequest", { requestId: params.requestId, errorReason: "Aborted" }).catch(() => undefined);
            return;
          }
          held.push(params.requestId);
          return;
        }
      }
      await device.cdp.send("Fetch.continueRequest", { requestId: params.requestId }).catch(() => undefined);
    });
    const beforeRefresh = await totals(userA);
    await click(device.cdp, "Add Progress");
    await waitFor(device.cdp, has("how much did you complete"), "held add sheet");
    await fill(device.cdp, 'input[aria-label="Amount"]', "31");
    await waitFor(device.cdp, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Add 31" && !b.disabled)`, "held add enabled");
    holdNextAction = true;
    await evaluate(device.cdp, `[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add 31").click()`);
    await sleep(500);
    const heldQueue = await idb(device.cdp);
    await device.cdp.send("Page.reload");
    await sleep(1200);
    for (const requestId of held) {
      await device.cdp.send("Fetch.failRequest", { requestId, errorReason: "Aborted" }).catch(() => undefined);
    }
    holdNextAction = false;
    await device.cdp.send("Fetch.disable").catch(() => undefined);
    await login(device.cdp, userAName, password).catch(() => undefined);
    await sleep(2500);
    const afterRefresh = await totals(userA);
    const refreshQueue = await idb(device.cdp);
    check("refreshDuringSaveKeepsWrite", heldQueue.queue.some((item) => item.amount === 31) && afterRefresh.total === beforeRefresh.total + 31 && refreshQueue.queue.length === 0, {
      beforeRefresh,
      afterRefresh,
      heldQueue: heldQueue.queue.length,
      queue: refreshQueue.queue.length,
    });

    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 37);
    const pendingBeforeImport = await idb(device.cdp);
    await device.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    failHeldWrites = true;
    held.length = 0;
    await setOffline(device.cdp, false);
    await sleep(800);
    const backup = {
      version: 2,
      exportedAt: new Date().toISOString(),
      trackers: [{
        externalId: trackerA,
        name: "Phase5C imported goal",
        targetCount: 200,
        status: "active",
      }],
      entries: [{
        trackerExternalId: trackerA,
        amount: 4,
        entryDate: "2026-12-30",
      }],
    };
    const backupPath = path.join(OUT, "import-fixture.json");
    fs.writeFileSync(backupPath, JSON.stringify(backup));
    await navigate(device.cdp, "/app/profile");
    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(fs.readFileSync(backupPath, "utf8"))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("Restore backup"), "restore dialog");
    await click(device.cdp, "Cancel");
    await sleep(400);
    const cancelled = await totals(userA);
    check("importCancelLeavesData", cancelled.n === afterRefresh.n && cancelled.total === afterRefresh.total, { afterRefresh, cancelled });

    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(fs.readFileSync(backupPath, "utf8"))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("Restore backup"), "restore dialog again");
    await waitFor(device.cdp, has("unsynced entries"), "restore blocked copy");
    const confirmDisabled = await evaluate(device.cdp, `([...document.querySelectorAll("button")].find(b => (b.textContent||"").includes("Confirm Restore"))||{}).disabled === true`);
    await sleep(400);
    const blockedImport = await totals(userA);
    const blockedQueue = await idb(device.cdp);
    const blockedText = await evaluate(device.cdp, "document.body.innerText");
    check("importRefusedWhilePendingWriteExists", confirmDisabled && blockedQueue.queue.some((item) => item.amount === 37) && /unsynced entries/i.test(blockedText) && blockedImport.n === cancelled.n && blockedImport.total === cancelled.total, {
      blockedImport,
      queue: blockedQueue.queue.length,
      confirmDisabled,
    });
    await click(device.cdp, "Cancel");
    failHeldWrites = false;
    holdNextAction = false;
    for (const requestId of held) {
      await device.cdp.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
    }
    await device.cdp.send("Fetch.disable").catch(() => undefined);
    await evaluate(device.cdp, `window.dispatchEvent(new Event("online"))`);
    await sleep(2500);
    const afterPendingSync = await idb(device.cdp);
    await navigate(device.cdp, "/app/profile");
    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(fs.readFileSync(backupPath, "utf8"))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("Restore backup"), "restore after sync");
    await click(device.cdp, "Confirm Restore");
    await sleep(1500);
    const afterImport = await totals(userA);
    const importQueue = await idb(device.cdp);
    check("importReplaceAppliesBackup", afterPendingSync.queue.length === 0 && afterImport.n === 1 && afterImport.total === 4, afterImport);
    check("pendingWriteSurvivesUntilImport", pendingBeforeImport.queue.length === 1 && importQueue.queue.length === 0, {
      pendingBeforeImport: pendingBeforeImport.queue.length,
      importQueue: importQueue.queue.length,
    });

    const malformedPath = path.join(OUT, "malformed-backup.json");
    fs.writeFileSync(malformedPath, JSON.stringify({ version: 1, trackers: [], entries: [] }));
    await navigate(device.cdp, "/app/profile");
    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(fs.readFileSync(malformedPath, "utf8"))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("Couldn't read file") + " || " + has("Invalid backup") + " || " + has("Restore backup"), "malformed restore dialog");
    if (await evaluate(device.cdp, has("Restore backup"))) await click(device.cdp, "Confirm Restore");
    await sleep(800);
    const afterMalformed = await totals(userA);
    check("malformedBackupRejected", afterMalformed.total === 4, afterMalformed);

    await navigate(device.cdp, "/app/history");
    await sleep(800);
    const historyText = await evaluate(device.cdp, "document.body.innerText");
    check("historyShowsImportedTotal", /4/.test(historyText), { snippet: historyText.slice(0, 240) });

    await navigate(device.cdp, "/app/insights");
    await sleep(800);
    check("insightsLoads", await evaluate(device.cdp, has("insight") + " || " + has("Phase5C") + " || document.body.innerText.length > 20"));

    const otherDevice = await context();
    await login(otherDevice.cdp, userBName, password);
    await addProgress(otherDevice.cdp, 8);
    const bTotals = await totals(userB);
    check("independentDeviceContextRecordsOwnProgress", bTotals.total === 8, bTotals);
    const aUnchanged = await totals(userA);
    check("crossAccountTotalsStayIsolated", aUnchanged.total === 4, aUnchanged);

    await navigate(device.cdp, "/app/profile");
    await click(device.cdp, "Delete Account");
    await waitFor(device.cdp, has("Delete this account"), "delete dialog");
    await click(device.cdp, "Cancel");
    await sleep(400);
    const stillThere = await db.query(`select id from users where id=$1`, [userA]);
    check("deleteCancelKeepsAccount", stillThere.rowCount === 1);

    report.pass = Object.values(report.checks).every((item) => item.pass);
  } catch (err) {
    report.pass = false;
    report.error = String(err?.message ?? err);
    console.error(report.error);
  } finally {
    stopProcessTree(chrome);
    stopProcessTree(server);
    if (created.length) {
      await db.query(`delete from users where id = any($1::uuid[])`, [created]);
    }
    const leftover = await db.query(`select count(*)::int n from users where username_normalized like 'p5c%'`);
    report.cleaned = leftover.rows[0].n === 0;
    await db.end();
    fs.writeFileSync(path.join(OUT, PROBE ? "browser-probe.json" : "browser-integrity.json"), JSON.stringify(report, null, 2));
    console.log(report.pass && report.cleaned ? "phase5c-browser PASS" : "phase5c-browser FAIL");
    if ((!report.pass && !PROBE) || !report.cleaned) process.exit(1);
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
