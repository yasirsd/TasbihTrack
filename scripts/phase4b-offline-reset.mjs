#!/usr/bin/env node
// Phase 4B browser verification: offline progress across an owner-assisted
// password reset, plus authenticator replacement on the owner screen.
// Local production build and synthetic accounts only. Secrets stay in memory.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import bcrypt from "bcryptjs";
import { prepareLocal } from "./lib/phase3-local.mjs";
import { connectLocal } from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD } from "./lib/synthetic-data.mjs";

const require = createRequire(import.meta.url);
const { Secret, TOTP } = require("otpauth");

const PORT = 3015;
const DEBUG_PORT = 9227;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.PHASE3_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CREDS = path.join(process.cwd(), ".local", "phase4-browser.json");
const OUT = path.join(process.cwd(), ".local", "phase4b");
const SHOTS = path.join(process.cwd(), "docs", "phase4b-screenshots");
const AMOUNT = 37;
const BASELINE = 13;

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

async function login(cdp, username, password, expectText) {
  if (!(await evaluate(cdp, exists("#signin-username")))) await navigate(cdp, "/");
  await waitFor(cdp, exists("#signin-username"), "sign-in form");
  await fill(cdp, "#signin-username", username);
  await fill(cdp, "#signin-password", password);
  await submit(cdp);
  await waitFor(cdp, `location.pathname.startsWith("/app")`, `login ${username}`);
  if (expectText) await waitFor(cdp, has(expectText), `dashboard ${username}`);
}

async function logout(cdp) {
  await navigate(cdp, "/app/profile");
  await click(cdp, "Sign out");
  await waitFor(cdp, exists("#signin-username"), "signed out");
}

async function addProgress(cdp, amount) {
  await click(cdp, "Add Progress");
  await waitFor(cdp, has("how much did you complete"), "add sheet");
  await sleep(300);
  await fill(cdp, 'input[aria-label="Amount"]', amount);
  await waitFor(cdp, `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Add ${amount}" && !b.disabled)`, "add enabled");
  await evaluate(cdp, `[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add ${amount}").click()`);
  await waitFor(cdp, `!${has("how much did you complete")}`, "add sheet closed");
  await sleep(800);
}

const hero = (cdp) => evaluate(cdp, `Number(document.querySelector(".hero-number")?.textContent.replace(/[^0-9]/g,""))`);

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
      const v = s.getAll(); const k = s.getAllKeys();
      tx.oncomplete = () => res(k.result.map((key, i) => ({ key, value: v.result[i] })));
      tx.onerror = () => rej(tx.error);
    });
    try {
      const cache = await all("cache");
      const queue = (await all("write_queue")).map(r => r.value);
      const session = cache.find(r => r.key === "session:last")?.value;
      return {
        queue,
        snapshots: cache.filter(r => String(r.key).startsWith("snapshot:")).map(r => r.value.userId),
        sessionUser: session?.user?.id ?? null,
      };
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

function totp(secret) {
  return TOTP.generate({ secret: Secret.fromBase32(secret), algorithm: "SHA1", digits: 6, period: 30 });
}

async function main() {
  await prepareLocal(PORT, DEBUG_PORT);
  if (!fs.existsSync(".next/BUILD_ID")) throw new Error("Production build missing.");
  const creds = JSON.parse(fs.readFileSync(CREDS, "utf8"));
  if (creds.ownerUsername !== "recowner" || creds.userUsername !== "recuser") throw new Error("Unexpected accounts");
  if (process.env.TASBIHTRACK_APP_OWNER_USER_ID !== creds.ownerId) throw new Error("Local owner mismatch");
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });

  const db = await connectLocal();
  const report = { generatedAt: new Date().toISOString(), buildId: fs.readFileSync(".next/BUILD_ID", "utf8"), checks: {} };
  const check = (name, pass, detail) => {
    report.checks[name] = { pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) };
    console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
    if (!pass) throw new Error(`Check failed: ${name}`);
  };
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const totals = async (userId) => (await q(
    `select count(*)::int n, coalesce(sum(amount),0)::int total from progress_entries where user_id=$1 and deleted_at is null`,
    [userId],
  ))[0];

  const A = creds.userId;
  const B = (await q(`select id from users where username_normalized='bench_small'`))[0].id;
  const tracker = (await q(`select id, name, status, completed_at from trackers where user_id=$1 and deleted_at is null`, [A]));
  if (tracker.length !== 1) throw new Error("Expected one synthetic tracker for user A");
  const goal = tracker[0];
  const before = await totals(A);
  const beforeB = await totals(B);
  const eventsBefore = (await q(`select id from tracker_events where user_id=$1`, [A])).map((r) => r.id);
  const entriesBefore = (await q(`select id from progress_entries where user_id=$1`, [A])).map((r) => r.id);

  await db.query(`update users set password_hash=$2 where id=$1`, [A, await bcrypt.hash(creds.userPassword, 12)]);
  await db.query(`delete from sessions where user_id = any($1::uuid[])`, [[A, creds.ownerId]]);
  await db.query(`delete from owner_mfa where user_id=$1`, [creds.ownerId]);
  await db.query(`delete from owner_emergency_codes where user_id=$1`, [creds.ownerId]);
  await db.query(`delete from account_recovery_requests where user_id=$1`, [A]);
  await db.query(`delete from recovery_rate_events`);

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    windowsHide: true,
  });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "phase4b-chrome-"));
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
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      cdp.actions = [];
      cdp.on("Network.requestWillBeSent", ({ request }) => {
        const action = request.headers["Next-Action"] || request.headers["next-action"];
        if (action) cdp.actions.push({ url: request.url, action, body: request.postData ?? "", type: request.headers["Content-Type"] || request.headers["content-type"] });
      });
      return cdp;
    };
    const shot = async (cdp, name) => {
      const png = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(png.data, "base64"));
    };

    const device = await context();
    const resetCtx = await context();
    const owner = await context();

    // 1. Sign in as A and record one online baseline entry.
    await login(device, "recuser", creds.userPassword, goal.name);
    await waitFor(device, `Boolean(navigator.serviceWorker?.controller)`, "service worker");
    await sleep(800);
    const startHero = await hero(device);
    device.actions.length = 0;
    await addProgress(device, BASELINE);
    const baselineRow = (await q(`select id from progress_entries where user_id=$1 and not (id = any($2::uuid[]))`, [A, entriesBefore]))[0];
    check("aSignedInAndOnlineEntrySaved", baselineRow && (await totals(A)).n === before.n + 1);
    const createAction = device.actions.find((a) => a.body.includes(baselineRow.id));
    check("capturedCreateEntryAction", createAction);
    const jar = await device.send("Network.getCookies", { urls: [BASE] });
    const oldSid = jar.cookies.find((c) => c.name === "tt_sid");
    const oldHash = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(oldSid.value).digest("hex");
    check("originalSessionActive", oldSid.httpOnly && (await q(`select 1 from sessions where token_hash=$1`, [oldHash])).length === 1);

    // 2. Offline progress.
    await setOffline(device, true);
    await addProgress(device, AMOUNT);
    const queued = (await idb(device)).queue;
    check("offlineProgressQueued", queued.length === 1 && queued[0].userId === A && queued[0].amount === AMOUNT && queued[0].trackerId === goal.id);
    const pending = queued[0];
    await waitFor(device, has("Offline · 1 pending"), "offline pending notice");
    check("offlineHeroIncludesPending", (await hero(device)) === startHero + BASELINE + AMOUNT);
    check("pendingNotYetOnServer", (await q(`select 1 from progress_entries where id=$1`, [pending.id])).length === 0);
    await waitFor(device, `!${has("Progress added")}`, "toasts dismissed", 15000).catch(() => {});
    await shot(device, "offline-pending-390.png");

    // 3. Reset from another context through the public and owner workflow.
    await navigate(resetCtx, "/");
    await click(resetCtx, "Forgot password");
    await fill(resetCtx, "#recover-username", "recuser");
    await submit(resetCtx);
    await waitFor(resetCtx, has("recovery request has been submitted"), "request submitted");

    await login(owner, "recowner", creds.ownerPassword);
    await navigate(owner, "/app/profile");
    await fill(owner, "#mfa-enroll-password", creds.ownerPassword);
    await click(owner, "Start enrollment");
    await waitFor(owner, exists("[data-mfa-secret]"), "enrollment secret");
    const secret = await evaluate(owner, `document.querySelector("[data-mfa-secret]").textContent.trim()`);
    await fill(owner, "#mfa-setup-totp", totp(secret));
    await click(owner, "Confirm authenticator");
    await waitFor(owner, exists("[data-emergency-codes] li"), "emergency codes");
    const emergency = await evaluate(owner, `[...document.querySelectorAll("[data-emergency-codes] li")].map(e => e.textContent.trim())`);
    await click(owner, "I saved these codes");
    await click(owner, "Generate code");
    await waitFor(owner, exists('input[id^="owner-pw-"]'), "issue form");
    await evaluate(owner, `(() => { const b = document.querySelector('input[type="checkbox"]'); if (b && !b.checked) b.click(); })()`);
    await fill(owner, 'input[id^="owner-pw-"]', creds.ownerPassword);
    await fill(owner, 'input[id^="owner-mfa-"]', emergency[0]);
    await click(owner, "Issue recovery code");
    await waitFor(owner, exists("[data-recovery-code]"), "recovery code");
    const code = await evaluate(owner, `document.querySelector("[data-recovery-code]").textContent.trim()`);
    await click(owner, "Done");

    await click(resetCtx, "I have a recovery code");
    await fill(resetCtx, "#reset-username", "recuser");
    await fill(resetCtx, "#reset-code", code);
    await fill(resetCtx, "#reset-password", creds.nextPassword);
    await fill(resetCtx, "#reset-confirm", creds.nextPassword);
    await submit(resetCtx);
    await waitFor(resetCtx, has("Password updated"), "password updated");
    check("passwordResetFromSeparateContext", (await q(`select status from account_recovery_requests where user_id=$1`, [A]))[0].status === "completed");

    // 4. Previous session invalid.
    const probe = await context();
    await probe.send("Network.setCookie", { name: "tt_sid", value: oldSid.value, url: BASE, httpOnly: true });
    await navigate(probe, "/app/dashboard");
    await waitFor(probe, `location.pathname === "/" && ${exists("#signin-username")}`, "old session rejected");
    check("previousSessionInvalid", (await q(`select 1 from sessions where user_id=$1`, [A])).length === 0);

    // 5. Reconnect original device.
    device.actions.length = 0;
    await setOffline(device, false);
    await waitFor(device, exists("#signin-username"), "original device signed out after reconnect");
    await sleep(800);
    const afterReconnect = await idb(device);
    check("originalDeviceSignedOut", afterReconnect.sessionUser === null && !(await evaluate(device, has(goal.name))));
    check("pendingRetainedAfterReconnect", afterReconnect.queue.length === 1 && afterReconnect.queue[0].id === pending.id && afterReconnect.queue[0].attempts === 0);
    check("pendingStillUnsynced", (await q(`select 1 from progress_entries where id=$1`, [pending.id])).length === 0);

    // 6. User B on the original device.
    device.actions.length = 0;
    await login(device, "bench_small", SYNTHETIC_PASSWORD, "synthetic goal 1");
    await sleep(1500);
    await evaluate(device, `window.dispatchEvent(new Event("online")); document.dispatchEvent(new Event("visibilitychange")); true`);
    await sleep(1500);
    const bState = await idb(device);
    const bText = await evaluate(device, "document.body.innerText");
    check("bCannotSeeAPending", !bText.toLowerCase().includes(goal.name.toLowerCase()) && !/pending|retry/i.test(bText) && !bText.includes("recuser"));
    check("bSnapshotsIsolated", bState.sessionUser === B && bState.snapshots.includes(B) && !bState.snapshots.includes(A), {
      sessionIsB: bState.sessionUser === B,
      hasB: bState.snapshots.includes(B),
      hasA: bState.snapshots.includes(A),
      aSnapshotAfterReconnect: afterReconnect.snapshots.includes(A),
    });
    check("bDidNotAttemptASync", !device.actions.some((a) => a.body.includes(pending.id)));
    check("aQueueUntouchedDuringB", bState.queue.length === 1 && bState.queue[0].id === pending.id && bState.queue[0].userId === A && bState.queue[0].attempts === 0);

    // Server-side ownership: replay A's create request from B's session.
    const forged = createAction.body.replace(baselineRow.id, pending.id).replace(new RegExp(`"amount":${BASELINE}\\b`), `"amount":${AMOUNT}`);
    const replay = await evaluate(device, `(async () => {
      const res = await fetch(${JSON.stringify(createAction.url)}, {
        method: "POST",
        headers: { "Next-Action": ${JSON.stringify(createAction.action)}, "Content-Type": ${JSON.stringify(createAction.type || "text/plain;charset=UTF-8")} },
        body: ${JSON.stringify(forged)},
      });
      return { status: res.status, body: (await res.text()).slice(0, 400) };
    })()`);
    check("serverRejectsAEntryUnderB", forged.includes(pending.id) && (await q(`select 1 from progress_entries where id=$1`, [pending.id])).length === 0 && !replay.body.includes(pending.id), { status: replay.status });
    await navigate(device, "/app/history");
    await waitFor(device, exists("li.clay-list-row"), "B history");
    check("bHistoryIsolated", !(await evaluate(device, has(goal.name))));
    const afterB = await totals(B);
    check("bTotalsUnchanged", afterB.n === beforeB.n && afterB.total === beforeB.total);
    await logout(device);

    // 7. A returns with the new password.
    await fill(device, "#signin-username", "recuser");
    await fill(device, "#signin-password", creds.userPassword);
    await submit(device);
    await waitFor(device, `Boolean(document.querySelector('[role=alert]'))`, "old password rejected");
    check("oldPasswordRejected", !(await evaluate(device, `location.pathname.startsWith("/app")`)));
    device.actions.length = 0;
    await login(device, "recuser", creds.nextPassword, goal.name);
    const deadline = Date.now() + 20000;
    while ((await idb(device)).queue.length && Date.now() < deadline) await sleep(200);
    check("queueFlushedForA", (await idb(device)).queue.length === 0);
    const synced = await q(`select user_id, tracker_id, amount::int amount, entry_date::text d from progress_entries where id=$1`, [pending.id]);
    check("pendingSyncedOnceUnderA", synced.length === 1 && synced[0].user_id === A && synced[0].tracker_id === goal.id && synced[0].amount === AMOUNT && synced[0].d === pending.entryDate, {
      rows: synced.length,
      user: synced[0]?.user_id === A,
      tracker: synced[0]?.tracker_id === goal.id,
      amount: synced[0]?.amount,
      date: synced[0]?.d,
      queuedDate: pending.entryDate,
    });
    const flushCalls = device.actions.filter((a) => a.action === createAction.action && a.body.includes(pending.id)).length;
    check("singleFlushRequest", flushCalls === 1, { flushCalls });

    // A duplicate replay of the same UUID must remain a no-op.
    const duplicate = await evaluate(device, `fetch(${JSON.stringify(createAction.url)}, { method: "POST", headers: { "Next-Action": ${JSON.stringify(createAction.action)}, "Content-Type": ${JSON.stringify(createAction.type || "text/plain;charset=UTF-8")} }, body: ${JSON.stringify(forged)} }).then(async r => ({ status: r.status, found: (await r.text()).includes(${JSON.stringify(pending.id)}) }))`);
    check("duplicateReplayAcceptedAsNoop", duplicate.status === 200 && duplicate.found);
    await navigate(device, "/app/dashboard");
    await waitFor(device, has(goal.name), "dashboard reload");
    await sleep(1200);
    const finalA = await totals(A);
    check("finalAggregateCounts", finalA.n === before.n + 2 && finalA.total === before.total + BASELINE + AMOUNT, { before, after: finalA });
    check("finalDashboardTotal", (await hero(device)) === startHero + BASELINE + AMOUNT);
    check("bStillUnchanged", (await totals(B)).total === beforeB.total);
    await navigate(device, "/app/history");
    await waitFor(device, exists("li.clay-list-row"), "A history");
    const rows = await evaluate(device, `[...document.querySelectorAll("li.clay-list-row")].map(li => li.innerText)`);
    check("finalHistory", rows.length === finalA.n && rows.filter((r) => r.includes(`+${AMOUNT}`)).length === 1 && rows.filter((r) => r.includes(`+${BASELINE}`)).length === 1, { rows: rows.length });
    await shot(device, "history-after-sync-390.png");

    // 8. Replacement UI on the owner screen.
    await navigate(owner, "/app/profile");
    await click(owner, "Replace authenticator");
    await waitFor(owner, exists("[data-mfa-replace-warning]"), "replacement warning");
    const warning = await evaluate(owner, `document.querySelector("[data-mfa-replace-warning]").innerText`);
    check("replacementWarningShown", /uses one emergency code immediately/.test(warning) && /even if you cancel/.test(warning));
    await owner.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 2, mobile: true });
    await evaluate(owner, `document.querySelector("[data-mfa-replace-warning]").scrollIntoView({ block: "center" }); true`);
    await sleep(300);
    check("replacementFitsNarrowScreen", await evaluate(owner, `document.documentElement.scrollWidth <= window.innerWidth`));
    await shot(owner, "replacement-warning-320.png");
    await owner.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await fill(owner, "#mfa-replace-password", creds.ownerPassword);
    await fill(owner, "#mfa-replace-emergency", emergency[1]);
    await click(owner, "Start replacement");
    await waitFor(owner, exists("[data-mfa-secret]"), "replacement secret");
    const nextSecret = await evaluate(owner, `document.querySelector("[data-mfa-secret]").textContent.trim()`);

    const otherOwner = await context();
    await login(otherOwner, "recowner", creds.ownerPassword);
    await navigate(otherOwner, "/app/profile");
    await waitFor(otherOwner, has("started in another session"), "other session notice");
    check("otherSessionCannotResumeInUi", !(await evaluate(otherOwner, has("Continue replacement"))) && !(await evaluate(otherOwner, exists("[data-mfa-secret]"))));

    await navigate(owner, "/app/profile");
    await waitFor(owner, has("Continue replacement"), "resume on same session");
    await fill(owner, "#mfa-replace-password", creds.ownerPassword);
    await click(owner, "Continue replacement");
    await waitFor(owner, exists("[data-mfa-secret]"), "resumed secret");
    check("sameSessionResumes", (await evaluate(owner, `document.querySelector("[data-mfa-secret]").textContent.trim()`)) === nextSecret);
    await click(owner, "Cancel replacement");
    await waitFor(owner, has("Replace authenticator"), "cancelled");
    check("cancelClearsState", (await q(`select replacement_secret_ciphertext c from owner_mfa where user_id=$1`, [creds.ownerId]))[0].c === null);

    await click(owner, "Replace authenticator");
    await fill(owner, "#mfa-replace-password", creds.ownerPassword);
    await fill(owner, "#mfa-replace-emergency", emergency[2]);
    await click(owner, "Start replacement");
    await waitFor(owner, exists("[data-mfa-secret]"), "second replacement");
    const finalSecret = await evaluate(owner, `document.querySelector("[data-mfa-secret]").textContent.trim()`);
    await fill(owner, "#mfa-setup-totp", totp(finalSecret));
    await click(owner, "Confirm authenticator");
    await waitFor(owner, exists("[data-emergency-codes] li"), "new emergency codes");
    const fresh = await evaluate(owner, `[...document.querySelectorAll("[data-emergency-codes] li")].map(e => e.textContent.trim())`);
    check("replacementConfirmedInUi", fresh.length === 8 && !fresh.some((c) => emergency.includes(c)));
    await click(owner, "I saved these codes");

    report.pass = true;
  } catch (err) {
    report.pass = false;
    report.error = String(err?.message ?? err);
    throw err;
  } finally {
    stopProcessTree(chrome);
    stopProcessTree(server);
    // Remove only the synthetic rows this run created.
    await db.query(`delete from progress_entries where user_id=$1 and not (id = any($2::uuid[]))`, [A, entriesBefore]);
    await db.query(`delete from tracker_events where user_id=$1 and not (id = any($2::uuid[]))`, [A, eventsBefore]);
    await db.query(`update trackers set status=$2, completed_at=$3 where id=$1`, [goal.id, goal.status, goal.completed_at]);
    await db.query(`update users set password_hash=$2 where id=$1`, [A, await bcrypt.hash(creds.userPassword, 12)]);
    await db.query(`delete from sessions where user_id = any($1::uuid[])`, [[A, creds.ownerId]]);
    await db.query(`delete from owner_mfa where user_id=$1`, [creds.ownerId]);
    await db.query(`delete from owner_emergency_codes where user_id=$1`, [creds.ownerId]);
    await db.query(`delete from account_recovery_requests where user_id=$1`, [A]);
    await db.query(`delete from recovery_rate_events`);
    report.fixtureRestored = (await totals(A)).total === before.total;
    await db.end();
    fs.writeFileSync(path.join(OUT, "offline-reset.json"), JSON.stringify(report, null, 2));
    console.log("Phase 4B browser checks", report.pass ? "PASS" : "FAIL");
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
