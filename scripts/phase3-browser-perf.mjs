#!/usr/bin/env node
// Local production-mode browser measurements against isolated synthetic accounts.
// Timings come from the browser Performance API, not from this script's wall clock
// except as a safety timeout. These are not production numbers.

import { prepareLocal } from "./lib/phase3-local.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadDevelopmentEnv } from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD } from "./lib/synthetic-data.mjs";

const addOnly = process.argv.includes("--add-only");
const port = addOnly ? 3013 : 3011;
const debugPort = addOnly ? 9225 : 9223;
const BASE = "http://127.0.0.1:" + port;
const CHROME =
  process.env.PHASE3_CHROME ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const SAMPLES = Number(process.env.PHASE3_SAMPLES || 3);
const USERS = (process.env.PHASE3_USERS || "bench_small,bench_medium,bench_large")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const VIEWPORT_FILTER = process.env.PHASE3_VIEWPORTS
  ? new Set(process.env.PHASE3_VIEWPORTS.split(",").map((s) => s.trim()))
  : null;
const QUERY_LOG = path.join(process.cwd(), ".local", addOnly ? "cert-add-log.jsonl" : "cert-query-log.jsonl");

function stopProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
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
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server not ready: ${url}`);
}

function decodeWsData(data) {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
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
      try {
        msg = JSON.parse(decodeWsData(event.data));
      } catch {
        return;
      }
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
    const list = this.listeners.get(method) ?? [];
    list.push(fn);
    this.listeners.set(method, list);
  }
}

async function connectPage(port) {
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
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
  await cdp.send("Performance.enable");
  cdp.consoleEvents = [];
  cdp.on("Runtime.consoleAPICalled", (params) => {
    cdp.consoleEvents.push({
      type: params.type,
      text: (params.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" "),
    });
  });
  cdp.on("Runtime.exceptionThrown", (params) => {
    cdp.consoleEvents.push({
      type: "exception",
      text: params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "",
    });
  });
  return { cdp, ws };
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  }
  return result.result?.value;
}

async function setThrottle(cdp, { cpu = 1, network = null } = {}) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  if (network) {
    await cdp.send("Network.emulateNetworkConditions", network);
  } else {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }
}

function collectNetwork(cdp) {
  const requests = new Map();
  cdp.on("Network.requestWillBeSent", (params) => {
    requests.set(params.requestId, {
      id: params.requestId,
      url: params.request.url,
      method: params.request.method,
      type: params.type,
      start: params.timestamp,
      action: params.request.headers?.["Next-Action"] || params.request.headers?.["next-action"] || null,
    });
  });
  cdp.on("Network.dataReceived", params => {
    const row = requests.get(params.requestId);
    if (row) row.decoded = (row.decoded || 0) + params.dataLength;
  });
  cdp.on("Network.loadingFinished", (params) => {
    const row = requests.get(params.requestId);
    if (row) {
      row.encoded = params.encodedDataLength;
      row.done = true;
    }
  });
  cdp.on("Network.responseReceived", (params) => {
    const row = requests.get(params.requestId);
    if (row) {
      row.status = params.response.status;
      row.mime = params.response.mimeType;

    }
  });
  return requests;
}

async function navigate(cdp, url) {
  await cdp.send("Page.navigate", { url });
  await evaluate(
    cdp,
    `new Promise((resolve) => {
      if (document.readyState === "complete") resolve(true);
      else window.addEventListener("load", () => resolve(true), { once: true });
    })`,
  );
}

async function waitForText(cdp, text, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evaluate(
      cdp,
      `document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`,
    );
    if (found) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${text}`);
}

async function login(cdp, username) {
  await navigate(cdp, `${BASE}/`);
  await waitForText(cdp, "Sign in");
  const formReadyStart = Date.now();
  while (Date.now() - formReadyStart < 15000) {
    const ready = await evaluate(
      cdp,
      `Boolean(document.querySelector("#signin-username") && document.querySelector("#signin-password"))`,
    );
    if (ready) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  await evaluate(cdp, `document.querySelector("#signin-username").focus()`);
  await cdp.send("Input.insertText", { text: username });
  await evaluate(cdp, `document.querySelector("#signin-password").focus()`);
  await cdp.send("Input.insertText", { text: SYNTHETIC_PASSWORD });
  await new Promise(r=>setTimeout(r,250));
  const submittedAt = await evaluate(cdp, `(()=>{const t=performance.timeOrigin+performance.now();document.querySelector("form").requestSubmit();return t})()`);
  return submittedAt;
}

async function decodedPostBodies(cdp, requests) {
  const posts = [...requests.values()].filter((r) => r.done && r.method === "POST");
  const bodies = [];
  for (const post of posts) {
    try {
      const body = await cdp.send("Network.getResponseBody", { requestId: post.id });
      const text = body.base64Encoded
        ? Buffer.from(body.body, "base64").toString("utf8")
        : body.body;
      bodies.push({
        url: post.url.replace(BASE, ""),
        encoded: post.encoded || 0,
        decoded: Buffer.byteLength(text, "utf8"),
        looksLikeHistoryPage:
          post.url.includes("/app/history") &&
          (text.match(/"entryDate"/g) || []).length > 0 &&
          (text.match(/"entryDate"/g) || []).length <= 80,
        looksLikeFullHistory:
          post.url.includes("/app/history") && (text.match(/"entryDate"/g) || []).length > 80,
        looksLikeDashboard: text.includes("dailyTotals") || text.includes("recentAmounts"),
      });
    } catch {
      bodies.push({
        url: post.url.replace(BASE, ""),
        encoded: post.encoded || 0,
        decoded: null,
      });
    }
  }
  return bodies;
}

function readQueryLog() {
  if (!fs.existsSync(QUERY_LOG)) return [];
  return fs
    .readFileSync(QUERY_LOG, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function classifyQueries(rows) {
  const sql = rows.map((r) => r.sql.toLowerCase());
  return {
    queryCount: rows.length,
    sessionReads: sql.filter((s) => s.includes("from sessions") && s.includes("select")).length,
    sessionWrites: sql.filter((s) => s.includes("update sessions") || s.includes("insert into sessions")).length,
    dashboardQueries: sql.filter((s) => s.includes("from trackers") || s.includes("from progress_entries")).length,
    fullEntrySelects: sql.filter((s) => s.includes("select * from progress_entries") && !s.includes("tracker_id = $2")).length,
  };
}

function networkSummary(requests) {
  const rows = [...requests.values()].filter((r) => r.done);
  return {
    requestCount: rows.length,
    decodedBytes: rows.reduce((a,b)=>a+(b.decoded||0),0),
    encodedBytes: rows.reduce((a, b) => a + (b.encoded || 0), 0),
    actionPosts: rows.filter((r) => r.method === "POST").length,
    urls: rows.map((r) => `${r.method} ${r.url.replace(BASE, "")}`),
  };
}

async function measureScenario(cdp, requests, fn) {
  requests.clear();
  const queryStart = readQueryLog().length;

  const result = await fn();
  await new Promise((r) => setTimeout(r, 160));
  const queries = classifyQueries(readQueryLog().slice(queryStart));
  const posts = await decodedPostBodies(cdp, requests);
  return {
    ...result,

    network: networkSummary(requests),
    posts,
    queries,
    fullHistoryFetched: posts.some((p) => p.looksLikeFullHistory) || queries.fullEntrySelects > 0,
    historyPageDecoded: posts
      .filter((p) => p.looksLikeHistoryPage)
      .reduce((sum, p) => sum + (p.decoded || 0), 0),
    historyRoutePostDecoded: posts
      .filter((p) => String(p.url || "").includes("/app/history"))
      .reduce((sum, p) => sum + (p.decoded || 0), 0),
  };
}

async function main() {
  await prepareLocal(port, debugPort);
  if (USERS.some(u=>!["bench_small","bench_medium","bench_large"].includes(u))) throw Error("Synthetic users only");
  if (!fs.existsSync(".next")) throw new Error("Production build missing. Run npm run build first.");
  if (!fs.existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  loadDevelopmentEnv();
  fs.mkdirSync(path.dirname(QUERY_LOG), { recursive: true });
  fs.writeFileSync(QUERY_LOG, "");
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      TASBIH_LOCAL_QUERY_LOG: QUERY_LOG,
    },
    stdio: "ignore",
    shell: false,
    windowsHide: true,
  });

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tasbih-phase3-"));

  const chrome = spawn(
    CHROME,
    [
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userData}`,
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--disable-extensions",
      "--disable-background-networking",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );

  const report = {
    generatedAt: new Date().toISOString(),
    samples: SAMPLES,
    viewports: {},
    notes: [
      "Original Phase 2C browser baseline timings were not recorded.",
      "These measurements are local production-mode, isolated synthetic accounts.",
      "Browser ScriptDuration in ms. Transfer and decoded bytes from completed CDP requests. Wait 160ms after the readiness mark.",
      "Dashboard requires synthetic data and enabled Add Progress. Cold bypasses SW and HTTP cache; IndexedDB retained.",
    ],
  };

  try {
    await waitForHttp(`${BASE}/`);
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const { cdp, ws } = await connectPage(debugPort);
    const requests = collectNetwork(cdp);

    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {source: `
      window.tasks = [];
      window.lcp = null;
      new PerformanceObserver(l => tasks.push(...l.getEntries().map(e=>e.duration))).observe({type:"longtask",buffered:true});
      new PerformanceObserver(l => window.lcp = l.getEntries().at(-1).startTime).observe({type:"largest-contentful-paint",buffered:true});
    `});
    const metrics = async () => (await cdp.send("Performance.getMetrics")).metrics.find(m=>m.name==="ScriptDuration").value;
    const ready = `document.body.innerText.toLowerCase().includes("synthetic goal 1") &&
      [...document.querySelectorAll("button")].some(b=>b.offsetWidth && !b.disabled && b.innerText.includes("Add Progress"))`;
    const waitFrame = (condition, name) => evaluate(cdp, `new Promise((resolve,reject)=>{
      const start = performance.now();
      function tick(){
        if (document.body && (${condition})) {
          performance.mark("${name}");
          resolve(performance.now());
        } else if (performance.now()-start>30000) reject(new Error("timeout ${name}"));
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })`);
    const out = path.join(".local",addOnly ? "cert-add.json" : VIEWPORT_FILTER ? "cert-subset.json" : "cert-perf.json");
    const profiles = [
      ["mobile",390,844],["small",320,568],["desktop",1440,900],["limited",390,844],
    ];
    for (const [profile,width,height] of profiles) {
      if (VIEWPORT_FILTER && !VIEWPORT_FILTER.has(profile)) continue;
      report.viewports[profile] = {};
      await cdp.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:width>1000?1:2,mobile:width<1000});
      await setThrottle(cdp, profile==="limited" ? {cpu:4,network:{
        offline:false,latency:100,downloadThroughput:500000,uploadThroughput:125000,
      }} : {});
      for (const username of USERS) {
        const samples = report.viewports[profile][username] = [];
        for(let i=0;i<SAMPLES;i++){
          const sample = {};
          const step = async (name, action) => {
            console.error(profile,username,i+1,name);
            const before = await metrics();
            if (name==="dashboard" || name==="add") await evaluate(cdp,"tasks=[];lcp=null");
            const row = await measureScenario(cdp, requests, action).catch(async error => {
              const state = await evaluate(cdp, '({path:location.pathname,crash:/application error/i.test(document.body.innerText),dashboard:/synthetic goal/i.test(document.body.innerText),alert:!!document.querySelector("[role=alert]")})');
              console.error(state, cdp.consoleEvents.map(e=>e.text.match(/Minified React error #\d+/)?.[0]).filter(Boolean));
              throw error;
            });
            const after = await metrics();
            const { network, queries, posts, ...values } = row;
            const vitals = await evaluate(cdp, `({lcp, longCount:tasks.length, longMs:tasks.reduce((a,b)=>a+b,0)})`);
            sample[name] = { ...values, ...vitals, scriptMs:1000*(after>=before?after-before:after),
              requests:network.requestCount, transfer:network.encodedBytes, decoded:network.decodedBytes,
              ...queries, posts };
          };
          await navigate(cdp,"about:blank");
          await cdp.send("Network.clearBrowserCache");
          await cdp.send("Network.clearBrowserCookies");
          await cdp.send("Network.setBypassServiceWorker",{bypass:true});
          await cdp.send("Network.setCacheDisabled",{cacheDisabled:true});
          await step("login",async()=>{
            const start = await login(cdp,username);
            const end = await waitFrame(ready,"usable").catch(error=>{
              if(!/context.*destroyed|navigated/i.test(error.message)) throw error;
              return waitFrame(ready,"usable");
            });
            return {ms:await evaluate(cdp,"performance.timeOrigin") + end-start, coldMs:end};
          });
          if (!addOnly) {
            const page = async (name,url,condition=ready) => step(name,async()=>{
              await navigate(cdp,BASE+url);
              return {ms:await waitFrame(condition,name)};
            });
            await cdp.send("Network.clearBrowserCache");
            await page("cold","/app/dashboard");
            await cdp.send("Network.setBypassServiceWorker",{bypass:false});
            await cdp.send("Network.setCacheDisabled",{cacheDisabled:false});
            await navigate(cdp,BASE+"/app/dashboard");
            await waitFrame(ready,"prime").catch(async (error) => {
              const state = await evaluate(cdp, `({
                path:location.pathname,
                readyState:document.readyState,
                preparing:/Preparing your journey/.test(document.body?document.body.innerText:""),
                recovery:/Couldn.t open your tracker/.test(document.body?document.body.innerText:""),
                skeleton:!!document.querySelector(".clay-skeleton"),
                goal1:(document.body?document.body.innerText:"").toLowerCase().includes("synthetic goal 1"),
                addProgress:[...document.querySelectorAll("button")].some(b=>b.offsetWidth && !b.disabled && b.innerText.includes("Add Progress")),
                text:(document.body?document.body.innerText:"").slice(0,280),
                sw:!!(navigator.serviceWorker && navigator.serviceWorker.controller)
              })`).catch((dumpError) => ({ dumpError: String(dumpError.message || dumpError) }));
              console.error("prime-timeout", state);
              throw error;
            });
            await page("warm","/app/dashboard");
            if(i===0 && profile==="mobile" && username==="bench_large"){
              const shot = await cdp.send("Page.captureScreenshot",{format:"png"});
              fs.writeFileSync(".local/dashboard.png",Buffer.from(shot.data,"base64"));
            }
            const href = await evaluate(cdp,`document.querySelector('a[href*="/app/tracker/"]')?.getAttribute("href")`);
            if(!href) throw Error("missing tracker");
            await page("tracker",href,`document.body.innerText.toLowerCase().includes("today's target")`);
            await page("history","/app/history",`document.querySelector("li.clay-list-row")`);
            await page("insights","/app/insights",`document.body.innerText.toLowerCase().includes("synthetic goal")`);
            await step("dashboard",async()=>{
              const start = await evaluate(cdp,`(()=>{
                const a=[...document.querySelectorAll('a[href="/app/dashboard"]')].find(a=>a.offsetWidth);
                const t=performance.timeOrigin+performance.now();a.click();return t;
              })()`);
              const end = await waitFrame(ready,"back");
              return {ms:await evaluate(cdp,"performance.timeOrigin") + end-start};
            });
          }
          await step("add",async()=>{
            const open = await evaluate(cdp,`(()=>{
              const t=performance.now();
              [...document.querySelectorAll("button")].find(b=>b.offsetWidth && b.innerText.includes("Add Progress")).click();
              return t;
            })()`);
            const shown = await waitFrame(`document.querySelector('input[aria-label="Amount"]')?.offsetWidth`,"opened");
            await evaluate(cdp,`document.querySelector('input[aria-label="Amount"]').focus()`);
            await cdp.send("Input.insertText",{text:"1"});
            const button = `[...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="Add 1" && !b.disabled)`;
            await waitFrame(button,"enabled");
            const start = await evaluate(cdp,`(()=>{const t=performance.now();window.sub=${button};sub.click();return t})()`);
            const response = await waitFrame(`sub.disabled || !sub.isConnected ||
              !!sub.closest('[data-state="closed"]') || /progress added|alhamdulillah|you completed your intention/i.test(document.body.innerText)`,"feedback");
            const end = await evaluate(cdp, `/progress added|alhamdulillah|you completed your intention/i.test(document.body.innerText) ? performance.now() : null`) ??
              await waitFrame(`/progress added|alhamdulillah|you completed your intention/i.test(document.body.innerText)`,"saved");
            return {ms:end-start, visual:response-start, sheet:shown-open};
          });
          if (["login","cold","warm"].some(k=>sample[k]?.fullEntrySelects)) throw Error("unexpected startup history fetch");
          if (!sample.add.posts.length || sample.add.sessionReads < 1) throw Error("save not confirmed");
          samples.push(sample);
          fs.writeFileSync(out,JSON.stringify(report,null,2));
        }
      }
    }
    ws.close();
  } finally {
    stopProcessTree(chrome);
    stopProcessTree(server);
  }

}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
