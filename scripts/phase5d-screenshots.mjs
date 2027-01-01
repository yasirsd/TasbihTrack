#!/usr/bin/env node
// Phase 5D production-build History screenshots. Synthetic accounts only.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { prepareLocal } from "./lib/phase3-local.mjs";
import { connectLocal } from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD } from "./lib/synthetic-data.mjs";

const PORT = 3018;
const DEBUG_PORT = 9230;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.PHASE3_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const SHOTS = path.join(process.cwd(), "docs", "phase5d-screenshots");
const OUT = path.join(process.cwd(), ".local", "phase5d", "after");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stop(child) {
  if (!child?.pid) return;
  spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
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

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "eval failed");
  }
  return result.result?.value;
}

const has = (text) => `Boolean(document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}))`;

async function waitFor(cdp, expression, label, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await evaluate(cdp, expression)) return;
    } catch {}
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}`);
}

async function navigate(cdp, route) {
  await cdp.send("Page.navigate", { url: `${BASE}${route}` });
  await waitFor(cdp, "document.readyState === 'complete'", `navigate ${route}`);
  await sleep(350);
}

async function fill(cdp, selector, value) {
  await waitFor(cdp, `Boolean(document.querySelector(${JSON.stringify(selector)}))`, `field ${selector}`);
  await evaluate(cdp, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select(); return true; })()`);
  await cdp.send("Input.insertText", { text: String(value) });
  await sleep(80);
}

async function click(cdp, text) {
  const find = `[...document.querySelectorAll("button,a,label")].find(n => (n.textContent||"").trim().includes(${JSON.stringify(text)}) && !n.disabled && n.offsetParent !== null)`;
  await waitFor(cdp, `Boolean(${find})`, `click ${text}`);
  await evaluate(cdp, `${find}.click()`);
}

async function login(cdp, username, password) {
  await navigate(cdp, "/");
  await waitFor(cdp, `Boolean(document.querySelector("#signin-username"))`, "sign-in");
  await fill(cdp, "#signin-username", username);
  await fill(cdp, "#signin-password", password);
  await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
  await waitFor(cdp, `location.pathname.startsWith("/app")`, `login ${username}`);
  await waitFor(cdp, `${has("Add Progress")} || ${has("Create First Goal")} || ${has("Start with an intention")}`, `dashboard ${username}`);
}

async function setViewport(cdp, width, height = Math.round(width * 2.05)) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: width >= 768 ? 1024 : height,
    deviceScaleFactor: width >= 768 ? 1 : 2,
    mobile: width < 768,
  });
}

async function shot(cdp, name) {
  await cdp.send("Page.captureScreenshot", { format: "png" }).catch(() => undefined);
  await sleep(250);
  const png = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(png.data, "base64"));
}

async function openHistory(cdp) {
  await navigate(cdp, "/app/history");
  await waitFor(cdp, `${has("History")} && (Boolean(document.querySelector("li.clay-list-row")) || ${has("No progress recorded yet")} || ${has("History needs a connection")} || ${has("History could not load")})`, "history ready");
}

async function main() {
  await prepareLocal(PORT, DEBUG_PORT);
  if (!fs.existsSync(".next/BUILD_ID")) throw new Error("Production build missing.");
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });

  const db = await connectLocal();
  const created = [];
  const password = "phase5d-shot";
  const hash = await bcrypt.hash(password, 12);
  const suffix = crypto.randomBytes(3).toString("hex");

  const insertUser = async (username) => {
    const row = await db.query(
      `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
       values ($1,$1,$2,'{}'::jsonb,$1,'prefer_not_to_say') returning id`,
      [username, hash],
    );
    created.push(row.rows[0].id);
    return row.rows[0].id;
  };

  const emptyId = await insertUser(`p5dshotempty${suffix}`);
  const workId = await insertUser(`p5dshotwork${suffix}`);
  const trackerId = (await db.query(
    `insert into trackers (user_id, name, target_count, status) values ($1,'Screenshot goal',1000,'active') returning id`,
    [workId],
  )).rows[0].id;
  await db.query(
    `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, note)
     values ($1,$2,$3,21,CURRENT_DATE,'phase5d shot')`,
    [crypto.randomUUID(), workId, trackerId],
  );

  const report = {
    generatedAt: new Date().toISOString(),
    buildId: fs.readFileSync(".next/BUILD_ID", "utf8").trim(),
    shots: [],
    pass: false,
  };

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    windowsHide: true,
  });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "phase5d-shots-"));
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${userData}`,
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  try {
    const start = Date.now();
    while (Date.now() - start < 30000) {
      try {
        if ((await fetch(BASE)).status < 500) break;
      } catch {}
      await sleep(250);
    }
    const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === "page") ?? targets[0];
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    const cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "Asia/Kolkata" });
    await setViewport(cdp, 390, 844);

    await login(cdp, "bench_large", SYNTHETIC_PASSWORD);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 400, downloadThroughput: 50000, uploadThroughput: 20000,
    });
    await cdp.send("Page.navigate", { url: `${BASE}/app/history` });
    await waitFor(cdp, `${has("History")} && Boolean(document.querySelector(".clay-skeleton"))`, "history skeleton");
    await shot(cdp, "history-loading-390.png");
    report.shots.push("history-loading-390.png");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    await waitFor(cdp, `Boolean(document.querySelector("li.clay-list-row"))`, "large history rows");
    await shot(cdp, "history-initial-390.png");
    await shot(cdp, "history-large-390.png");
    report.shots.push("history-initial-390.png", "history-large-390.png");

    const beforeRows = await evaluate(cdp, `document.querySelectorAll("li.clay-list-row").length`);
    await evaluate(cdp, `([...document.querySelectorAll("button")].find(b => (b.textContent||"").includes("Load more"))||{}).scrollIntoView?.({ block: "center" })`);
    await sleep(200);
    await shot(cdp, "history-loading-older-390.png");
    report.shots.push("history-loading-older-390.png");
    await click(cdp, "Load more");
    await waitFor(cdp, `document.querySelectorAll("li.clay-list-row").length > ${beforeRows}`, "older rows");
    await evaluate(cdp, `window.scrollTo(0, document.body.scrollHeight)`);
    await sleep(250);
    await shot(cdp, "history-older-390.png");
    report.shots.push("history-older-390.png");

    await click(cdp, "Synthetic goal 1");
    await waitFor(cdp, `Boolean(document.querySelector("li.clay-list-row"))`, "filtered history");
    await shot(cdp, "history-filtered-390.png");
    report.shots.push("history-filtered-390.png");

    await click(cdp, "All goals");
    await waitFor(cdp, `Boolean(document.querySelector("li.clay-list-row"))`, "all goals again");

    for (const width of [320, 360, 430]) {
      await setViewport(cdp, width);
      await sleep(400);
      await shot(cdp, `history-${width}.png`);
      report.shots.push(`history-${width}.png`);
    }
    await setViewport(cdp, 768, 1024);
    await sleep(400);
    await shot(cdp, "history-tablet-768.png");
    report.shots.push("history-tablet-768.png");
    await setViewport(cdp, 390, 844);

    await navigate(cdp, "/app/profile");
    await click(cdp, "Dark");
    await sleep(400);
    await openHistory(cdp);
    await shot(cdp, "history-dark-390.png");
    report.shots.push("history-dark-390.png");
    await navigate(cdp, "/app/profile");
    await click(cdp, "Light");

    await openHistory(cdp);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
    });
    await navigate(cdp, "/app/history");
    await waitFor(cdp, `${has("cached on this device")} || ${has("History needs a connection")} || Boolean(document.querySelector("li.clay-list-row"))`, "offline history");
    await shot(cdp, "history-offline-390.png");
    report.shots.push("history-offline-390.png");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });

    await navigate(cdp, "/app/profile");
    await click(cdp, "Sign out");
    await waitFor(cdp, `Boolean(document.querySelector("#signin-username"))`, "signed out");

    await login(cdp, `p5dshotempty${suffix}`, password);
    await openHistory(cdp);
    await waitFor(cdp, has("No progress recorded yet"), "empty history");
    await shot(cdp, "history-empty-390.png");
    report.shots.push("history-empty-390.png");
    await navigate(cdp, "/app/profile");
    await click(cdp, "Sign out");
    await waitFor(cdp, `Boolean(document.querySelector("#signin-username"))`, "signed out empty");

    await login(cdp, `p5dshotwork${suffix}`, password);
    await openHistory(cdp);
    await waitFor(cdp, has("phase5d shot") + " || " + has("+21"), "seeded history");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
    });
    await navigate(cdp, "/app/dashboard");
    await waitFor(cdp, has("Add Progress"), "offline dashboard");
    await click(cdp, "Add Progress");
    await waitFor(cdp, has("how much did you complete"), "add sheet");
    await fill(cdp, 'input[aria-label="Amount"]', "9");
    await click(cdp, "Add 9");
    await sleep(800);
    await openHistory(cdp);
    await waitFor(cdp, has("+9") + " || " + has("pending"), "pending history");
    await shot(cdp, "history-pending-390.png");
    report.shots.push("history-pending-390.png");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    await evaluate(cdp, `window.dispatchEvent(new Event("online"))`);
    await sleep(2000);
    await openHistory(cdp);
    await waitFor(cdp, `Boolean(document.querySelector("li.clay-list-row"))`, "synced history");
    await evaluate(cdp, `document.querySelector("li.clay-list-row button")?.click()`);
    await waitFor(cdp, has("Edit entry"), "edit sheet");
    await fill(cdp, "#ea", "18");
    await click(cdp, "Save");
    await waitFor(cdp, `!${has("Edit entry")}`, "edit closed");
    await sleep(800);
    await openHistory(cdp);
    await waitFor(cdp, has("+18") + " || " + has("18"), "corrected history");
    await shot(cdp, "history-corrected-390.png");
    report.shots.push("history-corrected-390.png");

    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    cdp.on("Fetch.requestPaused", async (params) => {
      const action = params.request.headers["Next-Action"] || params.request.headers["next-action"];
      if (action && params.request.url.includes("/app/history")) {
        await cdp.send("Fetch.failRequest", { requestId: params.requestId, errorReason: "Failed" }).catch(() => undefined);
        return;
      }
      await cdp.send("Fetch.continueRequest", { requestId: params.requestId }).catch(() => undefined);
    });
    await evaluate(cdp, `indexedDB.deleteDatabase("tasbihtrack-cache")`);
    await sleep(300);
    await navigate(cdp, "/app/history");
    await waitFor(cdp, has("History could not load") + " || " + has("Try again"), "retry history");
    await shot(cdp, "history-retry-390.png");
    report.shots.push("history-retry-390.png");
    await cdp.send("Fetch.disable").catch(() => undefined);

    report.pass = report.shots.length >= 16;
    fs.writeFileSync(path.join(OUT, "screenshots.json"), JSON.stringify(report, null, 2));
    console.log(report.pass ? "phase5d-screenshots PASS" : "phase5d-screenshots FAIL", report.shots.length);
    ws.close();
    if (!report.pass) process.exit(1);
  } finally {
    stop(chrome);
    stop(server);
    if (created.length) await db.query(`delete from users where id = any($1::uuid[])`, [created]);
    await db.end();
  }
}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
