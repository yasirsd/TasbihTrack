#!/usr/bin/env node
// Phase 5E startup reliability. Local production build, synthetic accounts only.
import { prepareLocal } from "./lib/phase3-local.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadDevelopmentEnv } from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD } from "./lib/synthetic-data.mjs";

const port = 3014;
const debugPort = 9226;
const BASE = "http://127.0.0.1:" + port;
const CHROME = process.env.PHASE3_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(".local", "phase5e", "startup-reliability.json");
const CYCLES = Number(process.env.PHASE5E_CYCLES || 100);
const TIMEOUT_MS = 30000;

function stopProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  child.kill();
}

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 307 || res.status === 302) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server not ready: ${url}`);
}

function decodeWsData(data) {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  return String(data);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      let msg;
      try { msg = JSON.parse(decodeWsData(event.data)); } catch { return; }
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
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }
  on(method, fn) {
    this.listeners.set(method, [...(this.listeners.get(method) ?? []), fn]);
  }
}

async function connectPage(debug) {
  const targets = await fetch(`http://127.0.0.1:${debug}/json/list`).then((r) => r.json());
  const page = targets.find((t) => t.type === "page") ?? targets[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const cdp = new Cdp(ws);
  await cdp.send("Network.enable");
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  return { cdp, ws };
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  }
  return result.result?.value;
}

async function navigate(cdp, url) {
  await cdp.send("Page.navigate", { url });
  await evaluate(cdp, `new Promise((resolve) => {
    if (document.readyState === "complete") resolve(true);
    else window.addEventListener("load", () => resolve(true), { once: true });
  })`);
}

async function waitForText(cdp, text, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evaluate(cdp, `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`);
    if (found) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${text}`);
}

const READY = `document.body && /synthetic goal/i.test(document.body.innerText) &&
  [...document.querySelectorAll("button")].some((b) => b.offsetWidth && !b.disabled && b.innerText.includes("Add Progress"))`;

async function snapshot(cdp) {
  return evaluate(cdp, `({
    path: location.pathname,
    readyState: document.readyState,
    preparing: /Preparing your journey/.test(document.body ? document.body.innerText : ""),
    recovery: /Couldn't open your tracker|Couldn.t open your tracker/.test(document.body ? document.body.innerText : ""),
    ready: ${READY},
    text: document.body ? document.body.innerText.slice(0, 240) : "",
    sw: navigator.serviceWorker ? Boolean(navigator.serviceWorker.controller) : false,
    online: navigator.onLine,
  })`);
}

async function waitReady(cdp, name, timeoutMs = TIMEOUT_MS) {
  const start = Date.now();
  const stages = { name, preparingAt: null, readyAt: null, documentCompleteAt: null, last: null };
  while (Date.now() - start < timeoutMs) {
    const state = await snapshot(cdp);
    stages.last = state;
    if (state.readyState === "complete" && stages.documentCompleteAt == null) stages.documentCompleteAt = Date.now() - start;
    if (state.preparing && stages.preparingAt == null) stages.preparingAt = Date.now() - start;
    if (state.ready) {
      stages.readyAt = Date.now() - start;
      stages.ok = true;
      return stages;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  stages.ok = false;
  stages.timeoutMs = timeoutMs;
  return stages;
}

async function login(cdp, username) {
  await navigate(cdp, `${BASE}/`);
  await waitForText(cdp, "Sign in");
  await evaluate(cdp, `document.querySelector("#signin-username").focus()`);
  await cdp.send("Input.insertText", { text: username });
  await evaluate(cdp, `document.querySelector("#signin-password").focus()`);
  await cdp.send("Input.insertText", { text: SYNTHETIC_PASSWORD });
  await new Promise((r) => setTimeout(r, 250));
  await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
  const ready = await waitReady(cdp, `login-${username}`);
  if (!ready.ok) throw new Error(`Login did not reach dashboard for ${username}`);
}

async function main() {
  await prepareLocal(port, debugPort);
  if (!fs.existsSync(".next")) throw new Error("Production build missing");
  if (!fs.existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  loadDevelopmentEnv();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    windowsHide: true,
  });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tasbih-phase5e-rel-"));
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userData}`,
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  const report = {
    generatedAt: new Date().toISOString(),
    cycles: CYCLES,
    timeoutMs: TIMEOUT_MS,
    buildId: fs.readFileSync(".next/BUILD_ID", "utf8").trim(),
    failures: [],
    samples: [],
  };

  try {
    await waitForHttp(`${BASE}/`);
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const { cdp } = await connectPage(debugPort);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    const users = ["bench_small", "bench_large"];
    for (const username of users) {
      await cdp.send("Network.clearBrowserCookies");
      await cdp.send("Network.setBypassServiceWorker", { bypass: true });
      await login(cdp, username);
      await navigate(cdp, BASE + "/app/dashboard");
      const cold = await waitReady(cdp, `${username}-cold`);
      report.samples.push(cold);
      if (!cold.ok) report.failures.push(cold);
      await cdp.send("Network.setBypassServiceWorker", { bypass: false });
      await navigate(cdp, BASE + "/app/dashboard");
      const prime = await waitReady(cdp, `${username}-prime`);
      report.samples.push(prime);
      if (!prime.ok) report.failures.push(prime);
    }

    await cdp.send("Network.clearBrowserCookies");
    await login(cdp, "bench_large");
    for (let i = 1; i <= CYCLES; i++) {
      const sw = i % 2 === 0;
      const throttle = i % 10 === 0;
      await cdp.send("Network.setBypassServiceWorker", { bypass: !sw });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle ? 4 : 1 });
      if (throttle) {
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false, latency: 100, downloadThroughput: 500000, uploadThroughput: 125000,
        });
      } else {
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
        });
      }
      if (i % 7 === 0) {
        await cdp.send("Page.reload");
      } else {
        await navigate(cdp, "about:blank");
        await navigate(cdp, BASE + "/app/dashboard");
      }
      const row = await waitReady(cdp, `cycle-${i}`);
      report.samples.push({ i, sw, throttle, ok: row.ok, readyAt: row.readyAt, preparingAt: row.preparingAt, documentCompleteAt: row.documentCompleteAt, last: row.ok ? undefined : row.last });
      if (!row.ok) {
        report.failures.push(row);
        console.error("FAIL", i, JSON.stringify(row.last));
      } else if (i % 10 === 0) {
        console.error("ok", i, row.readyAt);
      }
    }

    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Page.navigate", { url: BASE + "/app/history" });
      await new Promise((r) => setTimeout(r, 20));
      await cdp.send("Page.navigate", { url: BASE + "/app/dashboard" });
      const row = await waitReady(cdp, `rapid-${i}`);
      report.samples.push({ rapid: i, ok: row.ok, readyAt: row.readyAt, last: row.ok ? undefined : row.last });
      if (!row.ok) report.failures.push(row);
    }

    report.pass = report.failures.length === 0;
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ pass: report.pass, failures: report.failures.length, cycles: CYCLES, samples: report.samples.length, out: OUT }));
    if (!report.pass) process.exit(1);
  } finally {
    stopProcessTree(chrome);
    stopProcessTree(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
