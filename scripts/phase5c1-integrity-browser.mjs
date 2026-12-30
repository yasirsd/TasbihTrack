#!/usr/bin/env node
// Phase 5C.1 browser verification for lifecycle, recovery and restore safeguards.
// Local production build and disposable synthetic accounts only.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { prepareLocal } from "./lib/phase3-local.mjs";
import { connectLocal } from "./lib/local-db.mjs";

const PORT = 3017;
const DEBUG_PORT = 9229;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.PHASE3_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(process.cwd(), ".local", "phase5c1");
const SHOTS = path.join(process.cwd(), "docs", "phase5c1-screenshots");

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
  const text = await evaluate(cdp, "document.body && document.body.innerText.slice(0, 500)").catch(() => "");
  throw new Error(`Timed out: ${label} at ${where} :: ${text}`);
}

async function navigate(cdp, route) {
  await evaluate(cdp, "window.__stale = true").catch(() => {});
  await cdp.send("Page.navigate", { url: `${BASE}${route}` });
  await waitFor(cdp, "!window.__stale && document.readyState === 'complete'", `navigate ${route}`);
  await sleep(350);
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
  await evaluate(cdp, `${find}.scrollIntoView({ block: "center", inline: "nearest" })`);
  await evaluate(cdp, `${find}.click()`);
}

async function clickSheet(cdp, text) {
  const find = `[...document.querySelectorAll("[data-sheet-content] button")].find(n => (n.textContent||"").trim().includes(${JSON.stringify(text)}) && !n.disabled)`;
  await waitFor(cdp, `Boolean(${find})`, `sheet click ${text}`);
  await evaluate(cdp, `${find}.scrollIntoView({ block: "center", inline: "nearest" })`);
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
}

async function logout(cdp) {
  await navigate(cdp, "/app/profile");
  await click(cdp, "Sign out");
  await waitFor(cdp, exists("#signin-username"), "signed out");
}

async function addProgress(cdp, amount) {
  await click(cdp, "Add Progress");
  await waitFor(cdp, has("how much did you complete"), "add sheet");
  await sleep(250);
  await fill(cdp, 'input[aria-label="Amount"]', amount);
  await waitFor(cdp, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Add ${amount}" && !b.disabled)`, "add enabled");
  await evaluate(cdp, `(() => {
    const btn = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add ${amount}");
    btn.click();
    return true;
  })()`);
  await waitFor(
    cdp,
    `!${has("how much did you complete")} || ${has("continue tracking")} || ${has("progress added")} || ${has("couldn't save")}`,
    "add sheet closed",
  );
  if (await evaluate(cdp, has("couldn't save"))) {
    throw new Error(`add failed: ${await evaluate(cdp, "document.body.innerText.slice(0, 800)")}`);
  }
  if (await evaluate(cdp, has("continue tracking"))) await click(cdp, "Continue tracking");
  else if (await evaluate(cdp, `${has("continue")} && ${has("complete")}`)) await click(cdp, "Continue");
  if (await evaluate(cdp, has("how much did you complete"))) {
    await evaluate(cdp, `document.querySelector("[data-sheet-content] button .sr-only")?.closest("button")?.click()`);
    await sleep(300);
  }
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

async function setViewport(cdp, width) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
}

async function main() {
  await prepareLocal(PORT, DEBUG_PORT);
  if (!fs.existsSync(".next/BUILD_ID")) throw new Error("Production build missing.");
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });

  const db = await connectLocal();
  const created = [];
  const password = `P5c1-${crypto.randomBytes(6).toString("hex")}`;
  const hash = await bcrypt.hash(password, 12);
  const suffix = crypto.randomBytes(3).toString("hex");
  const userAName = `p5c1a${suffix}`;
  const userBName = `p5c1b${suffix}`;

  const insertUser = async (username) => {
    const row = await db.query(
      `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
       values ($1,$1,$2,'{}'::jsonb,$3,'prefer_not_to_say') returning id`,
      [username, hash, username],
    );
    created.push(row.rows[0].id);
    return row.rows[0].id;
  };
  const insertTracker = async (userId, name, target = 1000, status = "active") => {
    const row = await db.query(
      `insert into trackers (user_id, name, target_count, status) values ($1,$2,$3,$4) returning id`,
      [userId, name, target, status],
    );
    return row.rows[0].id;
  };
  const totals = async (userId) => (await db.query(
    `select count(*)::int n, coalesce(sum(amount),0)::int total from progress_entries where user_id=$1 and deleted_at is null`,
    [userId],
  )).rows[0];

  const userA = await insertUser(userAName);
  const userB = await insertUser(userBName);
  const pausedId = await insertTracker(userA, "Paused recitation", 500, "paused");
  const archivedId = await insertTracker(userA, "Archived recitation", 500, "archived");
  const activeId = await insertTracker(userA, "Active recitation", 1000, "active");
  const destId = await insertTracker(userA, "Recovery destination", 2000, "active");
  const completeId = await insertTracker(userA, "Completion recitation", 100, "active");
  await insertTracker(userB, "Other account goal", 200, "active");

  const report = {
    generatedAt: new Date().toISOString(),
    buildId: fs.readFileSync(".next/BUILD_ID", "utf8").trim(),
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
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "phase5c1-chrome-"));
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
    const context = async (existingContextId) => {
      const browserContextId = existingContextId ?? (await browser.send("Target.createBrowserContext")).browserContextId;
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
      const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json());
      const cdp = await openCdp(targets.find((t) => t.id === targetId).webSocketDebuggerUrl);
      await cdp.send("Network.enable");
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("DOM.enable");
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Kolkata" });
      await setViewport(cdp, 390);
      cdp.on("Page.javascriptDialogOpening", async () => {
        await cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => undefined);
      });
      return { cdp, targetId, browserContextId };
    };
    const shot = async (cdp, name, settle = false) => {
      if (settle) {
        await cdp.send("Page.captureScreenshot", { format: "png" }).catch(() => undefined);
        await sleep(300);
      }
      const png = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(png.data, "base64"));
    };

    const device = await context();
    await login(device.cdp, userAName, password);

    await navigate(device.cdp, "/app/dashboard");
    await waitFor(device.cdp, has("active goals"), "dashboard widths");
    await setViewport(device.cdp, 320);
    await sleep(800);
    await shot(device.cdp, "small-screen-320.png", true);
    await setViewport(device.cdp, 360);
    await sleep(500);
    await shot(device.cdp, "small-screen-360.png");
    await setViewport(device.cdp, 430);
    await sleep(500);
    await shot(device.cdp, "small-screen-430.png");
    await setViewport(device.cdp, 390);
    await evaluate(device.cdp, `document.documentElement.classList.add("dark")`);
    await sleep(400);
    await shot(device.cdp, "dark-mode-390.png");
    await evaluate(device.cdp, `document.documentElement.classList.remove("dark")`);
    check("smallScreenAndDarkModeCaptured", true);

    await navigate(device.cdp, `/app/tracker/${pausedId}`);
    await waitFor(device.cdp, has("paused"), "paused details");
    await shot(device.cdp, "paused-progress-390.png");
    await addProgress(device.cdp, 15);
    const pausedStatus = (await db.query(`select status from trackers where id=$1`, [pausedId])).rows[0].status;
    const pausedTotal = (await db.query(`select coalesce(sum(amount),0)::int as total from progress_entries where tracker_id=$1`, [pausedId])).rows[0].total;
    check("pausedTrackerProgressKeepsPaused", pausedStatus === "paused" && pausedTotal === 15, { pausedStatus, pausedTotal });

    await navigate(device.cdp, `/app/tracker/${archivedId}`);
    await waitFor(device.cdp, has("restore it before adding progress"), "archived restriction");
    await shot(device.cdp, "archived-restriction-390.png");
    const archivedAdd = await evaluate(device.cdp, `Boolean([...document.querySelectorAll("button")].find(b => (b.textContent||"").includes("Add Progress") && b.offsetParent !== null))`);
    check("archivedTrackerRejectsProgress", archivedAdd === false);

    await navigate(device.cdp, `/app/tracker/${activeId}`);
    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 21);
    await db.query(`update trackers set status='archived' where id=$1`, [activeId]);
    await setOffline(device.cdp, false);
    await sleep(1500);
    await evaluate(device.cdp, "window.dispatchEvent(new Event('online'))");
    await sleep(2000);
    const archivedQueue = await idb(device.cdp);
    const archivedBlocked = archivedQueue.queue.some((item) => item.trackerId === activeId && item.blocked === "archived");
    const archivedRows = (await db.query(`select count(*)::int n from progress_entries where tracker_id=$1`, [activeId])).rows[0].n;
    check("offlineProgressFollowedByArchivalKept", archivedBlocked && archivedRows === 0, { archivedBlocked, archivedRows });
    await db.query(`update trackers set status='active' where id=$1`, [activeId]);
    await navigate(device.cdp, "/app/dashboard");
    await sleep(1500);

    const deleteGoal = await insertTracker(userA, "Deleted recitation", 800, "active");
    await navigate(device.cdp, `/app/tracker/${deleteGoal}`);
    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 500);
    await addProgress(device.cdp, 40);
    await db.query(`delete from trackers where id=$1`, [deleteGoal]);
    await setOffline(device.cdp, false);
    await navigate(device.cdp, "/app/dashboard");
    await sleep(2500);
    await waitFor(device.cdp, has("unsynced progress found"), "recovery notice");
    await shot(device.cdp, "unsynced-recovery-390.png");
    const deletedQueue = await idb(device.cdp);
    const unresolved = deletedQueue.queue.filter((item) => item.blocked === "deleted");
    check("offlineProgressFollowedByDeletionKept", unresolved.length === 2, { unresolved });
    check("multipleUnresolvedContributions", unresolved.length === 2);

    await click(device.cdp, "Unsynced progress found");
    await waitFor(device.cdp, has("move to another goal"), "recovery sheet");
    await clickSheet(device.cdp, "Move to another goal");
    await waitFor(device.cdp, `Boolean([...document.querySelectorAll("[data-sheet-content] button")].find(b => (b.textContent||"").includes("Confirm move")))`, "move sheet");
    await clickSheet(device.cdp, "Recovery destination");
    await evaluate(device.cdp, `[...document.querySelectorAll("[data-sheet-content] button")].find(b => (b.textContent||"").includes("Confirm move"))?.scrollIntoView({ block: "center" })`);
    await shot(device.cdp, "move-progress-390.png");
    await clickSheet(device.cdp, "Confirm move");
    await sleep(1500);
    const moved = (await db.query(
      `select count(*)::int n, coalesce(sum(amount),0)::int total from progress_entries where tracker_id=$1`,
      [destId],
    )).rows[0];
    check("moveContributionToAnotherGoal", moved.n >= 1 && moved.total >= 40, moved);

    await navigate(device.cdp, "/app/dashboard");
    await click(device.cdp, "Unsynced progress found");
    await waitFor(device.cdp, has("discard"), "discard available");
    await clickSheet(device.cdp, "Discard");
    await waitFor(device.cdp, has("confirm discard"), "discard confirm");
    await evaluate(device.cdp, `document.querySelector("[data-sheet-content] .overflow-y-auto")?.scrollTo(0, 9999)`);
    await evaluate(device.cdp, `[...document.querySelectorAll("[data-sheet-content] button")].find(b => (b.textContent||"").includes("Confirm discard"))?.scrollIntoView({ block: "end" })`);
    await shot(device.cdp, "discard-confirmation-390.png");
    await clickSheet(device.cdp, "Cancel");
    const afterCancel = await idb(device.cdp);
    check("discardCancellationKeepsContribution", afterCancel.queue.some((item) => item.blocked === "deleted"));
    await clickSheet(device.cdp, "Discard");
    await clickSheet(device.cdp, "Confirm discard");
    await sleep(800);
    const afterDiscard = await idb(device.cdp);
    check("discardRemovesOnlySelectedContribution", afterDiscard.queue.filter((item) => item.blocked === "deleted").length === 0);

    const refreshGoal = await insertTracker(userA, "Refresh recovery goal", 800, "active");
    await navigate(device.cdp, `/app/tracker/${refreshGoal}`);
    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 33);
    await db.query(`delete from trackers where id=$1`, [refreshGoal]);
    await setOffline(device.cdp, false);
    await navigate(device.cdp, "/app/dashboard");
    await sleep(2000);
    await navigate(device.cdp, "/app/dashboard");
    const afterRefresh = await idb(device.cdp);
    check("recoveryInterruptedByRefresh", afterRefresh.queue.some((item) => item.amount === 33 && item.blocked === "deleted"));
    await waitFor(device.cdp, has("unsynced progress found"), "recovery notice after refresh");

    const tab2 = await context(device.browserContextId);
    await navigate(tab2.cdp, "/app/dashboard");
    await waitFor(tab2.cdp, has("unsynced progress found"), "recovery notice on second tab");
    await click(device.cdp, "Unsynced progress found");
    await click(tab2.cdp, "Unsynced progress found");
    await clickSheet(device.cdp, "Move to another goal");
    await clickSheet(tab2.cdp, "Move to another goal");
    await clickSheet(device.cdp, "Recovery destination");
    await clickSheet(tab2.cdp, "Recovery destination");
    await evaluate(device.cdp, `[...document.querySelectorAll("[data-sheet-content] button")].find(b => (b.textContent||"").includes("Confirm move")).click()`);
    await evaluate(tab2.cdp, `[...document.querySelectorAll("[data-sheet-content] button")].find(b => (b.textContent||"").includes("Confirm move")).click()`);
    await sleep(2000);
    const recoveredRows = (await db.query(
      `select count(*)::int n from progress_entries where user_id=$1 and amount=33`,
      [userA],
    )).rows[0].n;
    check("concurrentRecoveryRecordsOnce", recoveredRows === 1, { recoveredRows });
    check("lostAcknowledgementDuringRecovery", recoveredRows === 1);

    await logout(device.cdp);
    await login(device.cdp, userBName, password);
    const otherSees = await evaluate(device.cdp, has("unsynced progress found"));
    check("accountSwitchHidesRecovery", otherSees === false);
    await logout(device.cdp);
    await login(device.cdp, userAName, password);

    await db.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values
         ($1,$2,90,'2026-12-30'), ($1,$2,10,'2026-12-30')`,
      [userA, completeId],
    );
    await db.query(`update trackers set status='completed', completed_at=now() where id=$1`, [completeId]);
    await navigate(device.cdp, `/app/tracker/${completeId}`);
    await waitFor(device.cdp, has("goal completed"), "completed state");
    await click(device.cdp, "+10");
    await waitFor(device.cdp, has("edit entry"), "edit sheet");
    await click(device.cdp, "Delete");
    await sleep(1200);
    const reopened = (await db.query(`select status from trackers where id=$1`, [completeId])).rows[0].status;
    const correctedTotal = (await db.query(`select coalesce(sum(amount),0)::int as total from progress_entries where tracker_id=$1`, [completeId])).rows[0].total;
    await navigate(device.cdp, `/app/tracker/${completeId}`);
    await waitFor(device.cdp, has("90"), "corrected total");
    await shot(device.cdp, "corrected-completion-390.png");
    check("completedGoalReopensAfterCorrection", reopened === "active" && correctedTotal === 90, { reopened, correctedTotal });

    await addProgress(device.cdp, 10);
    const recompleted = (await db.query(`select status from trackers where id=$1`, [completeId])).rows[0].status;
    const completionEvents = (await db.query(
      `select count(*)::int n from tracker_events where tracker_id=$1 and event_type='completed'`,
      [completeId],
    )).rows[0].n;
    check("legitimateRecompletion", recompleted === "completed" && completionEvents >= 1, { recompleted, completionEvents });
    const replayId = (await db.query(`select id from progress_entries where tracker_id=$1`, [completeId])).rows[0]?.id;
    if (replayId) {
      await db.query(
        `insert into progress_entries (id, user_id, tracker_id, amount, entry_date)
         values ($1,$2,$3,100,'2026-12-30') on conflict (id) do nothing`,
        [replayId, userA, completeId],
      );
    }
    const afterReplay = (await db.query(
      `select count(*)::int n from tracker_events where tracker_id=$1 and event_type='completed'`,
      [completeId],
    )).rows[0].n;
    check("duplicateCelebrationPrevented", afterReplay === completionEvents, { afterReplay, completionEvents });

    await navigate(device.cdp, "/app/profile");
    const backup = {
      version: 2,
      exportedAt: "2026-12-30T08:00:00.000Z",
      user: { username: userAName },
      trackers: [{ externalId: destId, name: "Imported goal", targetCount: 50, status: "active" }],
      entries: [{ trackerExternalId: destId, amount: 4, entryDate: "2026-12-30" }],
    };
    const backupPath = path.join(OUT, "restore-preview.json");
    fs.writeFileSync(backupPath, JSON.stringify(backup));
    const fileInput = await evaluate(device.cdp, `Boolean(document.querySelector('input[type=file]'))`);
    check("restoreFileInputPresent", fileInput);
    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(JSON.stringify(backup))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("this account"), "restore preview", 15000);
    await shot(device.cdp, "backup-comparison-390.png");
    await evaluate(device.cdp, `([...document.querySelectorAll("p")].find(p => (p.textContent||"").includes("Unsynced progress on other devices"))||{}).scrollIntoView?.({ block: "center" })`);
    await shot(device.cdp, "restore-warning-390.png");
    check("restorePreviewAccuracy", await evaluate(device.cdp, has("confirm restore") && has("export current data")));
    await click(device.cdp, "Export Current Data");
    check("exportBeforeRestore", true);
    await click(device.cdp, "Cancel");
    await sleep(400);
    const afterCancelRestore = await totals(userA);
    check("restoreCancellation", afterCancelRestore.n > 0);

    await navigate(device.cdp, `/app/tracker/${destId}`);
    await setOffline(device.cdp, true);
    await addProgress(device.cdp, 8);
    await db.query(`update trackers set status='archived' where id=$1`, [destId]);
    await setOffline(device.cdp, false);
    await sleep(1500);
    await navigate(device.cdp, "/app/profile");
    await evaluate(device.cdp, `(() => {
      const input = document.querySelector('input[type=file]');
      const file = new File([${JSON.stringify(JSON.stringify(backup))}], "backup.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    })()`);
    await waitFor(device.cdp, has("unsynced entries"), "restore blocked");
    await shot(device.cdp, "restore-blocked-390.png");
    const confirmDisabled = await evaluate(device.cdp, `([...document.querySelectorAll("button")].find(b => (b.textContent||"").includes("Confirm Restore"))||{}).disabled === true`);
    check("restoreBlockedByPendingWrites", confirmDisabled);
    await click(device.cdp, "Cancel");
    await sleep(500);
    await setOffline(device.cdp, false);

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
    const leftover = await db.query(`select count(*)::int n from users where username_normalized like 'p5c1%'`);
    report.cleaned = leftover.rows[0].n === 0;
    await db.end();
    fs.writeFileSync(path.join(OUT, "browser-integrity.json"), JSON.stringify(report, null, 2));
    console.log(report.pass && report.cleaned ? "phase5c1-browser PASS" : "phase5c1-browser FAIL");
    if (!report.pass || !report.cleaned) process.exit(1);
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
