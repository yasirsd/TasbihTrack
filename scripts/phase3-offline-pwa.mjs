#!/usr/bin/env node
// Local production-mode offline/PWA checks against isolated synthetic accounts.
// Does not touch production.

import { prepareLocal } from "./lib/phase3-local.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { connectLocal, loadDevelopmentEnv } from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD } from "./lib/synthetic-data.mjs";

const BASE = "http://127.0.0.1:3012";
const CHROME =
  process.env.PHASE3_CHROME ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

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
      } catch (err) {
        console.error("CDP parse fail", typeof event.data, err);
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
  on(method, fn) {
    const list = this.listeners.get(method) ?? [];
    list.push(fn);
    this.listeners.set(method, list);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 60000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }
}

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
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`not ready ${url}`);
}

async function evaluate(cdp, expression) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    const detail =
      result.exceptionDetails.exception?.description ||
      result.exceptionDetails.text ||
      "eval failed";
    throw new Error(detail);
  }
  return result.result?.value;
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

async function waitFor(cdp, predicate, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(cdp, predicate)) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  return false;
}

async function login(cdp, username) {
  await navigate(cdp, `${BASE}/`);
  const crashed = await evaluate(
    cdp,
    `document.body && document.body.innerText.toLowerCase().includes("application error")`,
  );
  if (crashed) await navigate(cdp, `${BASE}/`);
  const formReady = await waitFor(
    cdp,
    `Boolean(document.querySelector("#signin-username") && document.querySelector("#signin-password"))`,
  );
  if (!formReady) {
    const state = await pageState(cdp);
    throw new Error(`login form missing for ${username}: ${state.url} ${state.text.slice(0, 300)}`);
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await evaluate(cdp, `document.querySelector("#signin-username").focus()`);
    await cdp.send("Input.insertText", { text: username });
    await evaluate(cdp, `document.querySelector("#signin-password").focus()`);
    await cdp.send("Input.insertText", { text: SYNTHETIC_PASSWORD });
    await new Promise(r=>setTimeout(r,250));
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    const ok = await waitFor(
      cdp,
      `document.body && document.body.innerText.toLowerCase().includes("synthetic goal 1")`,
    );
    if (ok) return;
    const state = await pageState(cdp);
    if (/application error/i.test(state.text)) {
      await navigate(cdp, `${BASE}/`);
    }
  }
  const state = await pageState(cdp);
  throw new Error(`login failed for ${username}: ${state.url} ${state.text.slice(0, 300)}`);
}

async function setOffline(cdp, offline) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline,
    latency: 0,
    downloadThroughput: offline ? 0 : -1,
    uploadThroughput: offline ? 0 : -1,
  });
  await evaluate(cdp, `window.dispatchEvent(new Event(${JSON.stringify(offline ? "offline" : "online")}))`);
}

async function pageState(cdp) {
  return evaluate(
    cdp,
    `({
      url: location.href,
      text: (document.body && document.body.innerText || "").slice(0, 1200),
      online: navigator.onLine,
    })`,
  );
}

async function cacheDump(cdp) {
  return evaluate(
    cdp,
    `(async () => {
      const keys = await caches.keys();
      const out = [];
      for (const key of keys) {
        const cache = await caches.open(key);
        const reqs = await cache.keys();
        const entries = [];
        for (const req of reqs) {
          const res = await cache.match(req);
          const text = res?.headers.get('content-type')?.includes('text/html') ? await res.clone().text() : "";
          entries.push({
            url: req.url,
            bytes: text.length,
            personalized:
              /bench_small|bench_medium|bench_large|Synthetic goal|password_hash|tt_sid/i.test(text),
          });
        }
        out.push({ key, entries });
      }
      const sw = await navigator.serviceWorker.getRegistration();
      return {
        versionHint: keys,
        controller: Boolean(navigator.serviceWorker.controller),
        scriptURL: sw && sw.active && sw.active.scriptURL,
        caches: out,
      };
    })()`,
  );
}

async function idbDump(cdp) {
  return evaluate(
    cdp,
    `(async () => {
      const timed = (promise, label) =>
        Promise.race([
          promise,
          new Promise((_, reject) => setTimeout(() => reject(new Error(label + " timeout")), 8000)),
        ]);
      const db = await timed(
        new Promise((resolve, reject) => {
          const req = indexedDB.open("tasbihtrack-cache");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          req.onblocked = () => reject(new Error("indexedDB.open blocked"));
        }),
        "indexedDB.open",
      );
      try {
        const cacheEntries = await timed(
          new Promise((resolve, reject) => {
            const tx = db.transaction("cache", "readonly");
            const store = tx.objectStore("cache");
            const req = store.getAll();
            const keysReq = store.getAllKeys();
            tx.oncomplete = () => resolve({ values: req.result, keys: keysReq.result });
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error("cache tx abort"));
          }),
          "cache getAll",
        );
        const cache = cacheEntries.values.filter((_, i) => String(cacheEntries.keys[i] || "").startsWith("snapshot:"));
        const queue = db.objectStoreNames.contains("write_queue")
          ? await timed(
              new Promise((resolve, reject) => {
                const tx = db.transaction("write_queue", "readonly");
                const req = tx.objectStore("write_queue").getAll();
                tx.oncomplete = () => resolve(req.result);
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error("queue tx abort"));
              }),
              "queue getAll",
            )
          : [];
        return {
          snapshots: cache.map((row) => ({
            userId: row && row.userId,
            trackerCount: row && row.trackers ? row.trackers.length : 0,
            entriesReady: row && row.entriesReady,
          })),
          queueCount: queue.length,
          queueIds: queue.map(row=>row.id),
          queueUsers: [...new Set(queue.map((row) => row.userId))],
        };
      } finally {
        db.close();
      }
    })()`,
  );
}

async function addProgress(cdp, amount) {
  await waitFor(
    cdp,
    `document.body && document.body.innerText.toLowerCase().includes("synthetic goal 1")`,
  );
  const clicked = await evaluate(
    cdp,
    `(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("Add Progress") && b.offsetParent !== null);
      if (!btn) return false;
      btn.click();
      return true;
    })()`,
  );
  if (!clicked) throw new Error("Add Progress missing");
  await new Promise((r) => setTimeout(r, 400));
  const opened = await waitFor(
    cdp,
    `document.body && document.body.innerText.toLowerCase().includes("how much did you complete")`,
  );
  if (!opened) throw new Error("add sheet did not open");
  await evaluate(cdp, `document.querySelector('input[aria-label="Amount"]').focus()`);
  await cdp.send("Input.insertText", { text: String(amount) });
  const enabled = await waitFor(
    cdp,
    `(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Add ${amount}");
      return Boolean(btn && !btn.disabled);
    })()`,
  );
  if (!enabled) throw new Error("submit stayed disabled");
  await evaluate(
    cdp,
    `(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Add ${amount}");
      btn.click();
      btn.click();
    })()`,
  );
  const closed = await waitFor(
    cdp,
    `document.body && !document.body.innerText.toLowerCase().includes("how much did you complete")`,
  );
  if (!closed) throw new Error("add sheet stayed open");
}

async function main() {
  await prepareLocal(3012, 9224);
  if (!fs.existsSync(".next")) throw new Error("Production build missing. Run npm run build first.");
  loadDevelopmentEnv();
  try {
    await fetch(`${BASE}/`);
    throw new Error("Port 3012 is already in use. Stop the existing local server before measuring.");
  } catch (err) {
    if (String(err?.message || err).includes("already in use")) throw err;
  }

  const startServer = () => spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3012"], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    shell: false,
    windowsHide: true,
  });
  let server = startServer();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tasbih-phase3-offline-"));
  const chrome = spawn(
    CHROME,
    [
      "--remote-debugging-port=9224",
      `--user-data-dir=${userData}`,
      "--headless=new",
      "--disable-gpu",
      "--disable-background-networking",
      "--no-first-run",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );

  const report = { generatedAt: new Date().toISOString(), checks: {} };
  const pageErrors = [];

  try {
    await waitForHttp(`${BASE}/`);
    await waitForHttp("http://127.0.0.1:9224/json/version");
    const targets = await fetch("http://127.0.0.1:9224/json/list").then((r) => r.json());
    const page = targets.find((t) => t.type === "page") ?? targets[0];
    const attach = async (page) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    const cdp = new Cdp(ws);
    cdp.on("Runtime.exceptionThrown", (params) => {
      pageErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text);
    });
    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        pageErrors.push((params.args || []).map((arg) => arg.value ?? arg.description).join(" "));
      }
    });
    await cdp.send("Network.enable");
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });

    return {ws,cdp};
    };
    let {ws,cdp}=await attach(page);
    console.error("offline: logging in");
    await login(cdp, "bench_small");
    console.error("offline: waiting for service worker");
    await waitFor(cdp, `Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)`);
    await navigate(cdp, `${BASE}/app/dashboard`);
    await waitFor(
      cdp,
      `document.body && document.body.innerText.toLowerCase().includes("synthetic goal 1")`,
    );
    await new Promise((r) => setTimeout(r, 800));
    console.error("offline: dumping caches");
    const onlineCaches = await cacheDump(cdp);
    console.error("offline: caches dumped");
    const dashboardHtml = await evaluate(cdp, `document.documentElement.outerHTML`);
    report.checks.installedPwaOnline = {
      dashboardVisible: /synthetic goal/i.test(dashboardHtml),
      sw: onlineCaches,
      personalizedHtml: /Synthetic goal|bench_small/i.test(dashboardHtml),
    };

    const appCached = onlineCaches.caches.some((cache) =>
      cache.entries.some((entry) => {
        const pathname = new URL(entry.url).pathname;
        return pathname === "/app" || pathname.startsWith("/app/");
      }),
    );
    const personalizedCached = onlineCaches.caches.some((cache) =>
      cache.entries.some((entry) => entry.personalized),
    );
    report.checks.noPersonalizedHtmlInSharedCaches = {
      appDocumentsCached: appCached,
      personalizedCached,
      pass: !appCached && !personalizedCached,
    };

    const readToday = async () => evaluate(cdp, `Number(document.querySelector(".hero-number")?.textContent.replace(/[^0-9]/g,""))`);
    const initialToday = await readToday();
    const install = await cdp.send("Page.getInstallabilityErrors").catch(()=>null);
    report.installability = install?.installabilityErrors?.map(e=>e.errorId) ?? null;
    stopProcessTree(server);
    server = null;
    await setOffline(cdp, true);
    report.checks.offlineDashboardWhileOpen = await pageState(cdp);
    console.error("offline: adding progress");
    await addProgress(cdp, 2);
    await new Promise((r) => setTimeout(r, 800));
    const afterOfflineAdd = await pageState(cdp);
    const queueAfterAdd = await idbDump(cdp);
    report.checks.offlineProgressRecording = {
      textHasQueuedOrAdded:
        /saved offline|progress added|pending|offline/i.test(afterOfflineAdd.text) ||
        queueAfterAdd.queueCount > 0,
      queue: queueAfterAdd,
      snippet: afterOfflineAdd.text.slice(0, 400),
    };

    const {targetId}=await cdp.send("Target.createTarget",{url:"about:blank"});
    const pages=await fetch("http://127.0.0.1:9224/json/list").then(r=>r.json());
    const reopened=await attach(pages.find(t=>t.id===targetId));
    await reopened.cdp.send("Target.closeTarget",{targetId:page.id});
    ({ws,cdp}=reopened);
    await setOffline(cdp,true);
    await navigate(cdp, BASE+"/app/dashboard");
    await new Promise((r) => setTimeout(r, 1500));
    const afterReload = await pageState(cdp);
    report.checks.singleOfflineNotice = /offline · 1 pending/i.test(afterReload.text) &&
      !/changes are saved on this device/i.test(afterReload.text);
    const queueAfterReload = await idbDump(cdp);
    report.checks.offlineDelta = (await readToday()) - initialToday;
    const shot=await cdp.send("Page.captureScreenshot",{format:"png"});
    fs.writeFileSync(".local/offline.png",Buffer.from(shot.data,"base64"));
    report.checks.offlineReload = {
      url: afterReload.url,
      dashboardVisible: /synthetic goal 1/i.test(afterReload.text),
      loginVisible: /sign in/i.test(afterReload.text),
      queuePreserved: queueAfterReload.queueCount >= queueAfterAdd.queueCount && queueAfterReload.queueCount > 0,
      queue: queueAfterReload,
      snippet: afterReload.text.slice(0, 400),
    };

    server = startServer();
    await waitForHttp(BASE);
    await setOffline(cdp, false);
    if (!/synthetic goal 1/i.test((await pageState(cdp)).text)) {
      await login(cdp, "bench_small");
    }
    await new Promise((r) => setTimeout(r, 2500));
    const afterReconnect = await idbDump(cdp);
    report.checks.reconnectSync = {
      queueAfter: afterReconnect.queueCount,
      pass: afterReconnect.queueCount === 0,
    };

    const beforeDup = await evaluate(cdp, `document.body.innerText`);
    report.checks.reconnectDelta = (await readToday()) - initialToday;
    const todayBefore = Number((beforeDup.match(/TODAY\s+(\d+)/i) || [])[1] || 0);
    await addProgress(cdp, 2);
    await new Promise((r) => setTimeout(r, 800));
    const afterDup = await evaluate(cdp, `document.body.innerText`);
    const todayAfter = Number((afterDup.match(/TODAY\s+(\d+)/i) || [])[1] || 0);
    report.checks.duplicateSubmissionPrevention = {
      todayBefore,
      todayAfter,
      delta: todayAfter - todayBefore,
      pass: todayAfter - todayBefore === 2,
      note: "Submit handler clicks twice; pending state must record a single +2.",
    };

    await navigate(cdp,BASE+"/app/dashboard");
    await new Promise(r=>setTimeout(r,1400));
    report.checks.reloadDelta = (await readToday()) - initialToday;

    // Force a real failed submission after four previous attempts. Seed only
    // this browser's new synthetic queue record, preserving its UUID.
    const queuePatch = async patch => evaluate(cdp, `new Promise((resolve,reject)=>{
      const open=indexedDB.open("tasbihtrack-cache");
      open.onsuccess=()=>{
        const db=open.result;
        const tx=db.transaction("write_queue","readwrite");
        const store=tx.objectStore("write_queue");
        const req=store.getAll();
        req.onsuccess=()=>{
          if(req.result.length!==1){tx.abort();return;}
          store.put({...req.result[0], ...${JSON.stringify(patch)}});
        };
        tx.oncomplete=()=>{db.close();resolve(true)};
        tx.onabort=()=>reject(new Error("expected exactly one queued entry"));
      };
    })`);
    await setOffline(cdp,true);
    await addProgress(cdp,3);
    await queuePatch({attempts:4,amount:0});
    const pending = await idbDump(cdp);
    await setOffline(cdp,false);
    const failed = await waitFor(cdp,'/retry 1 failed/i.test(document.body.innerText)');
    report.checks.failureRetained = failed && (await idbDump(cdp)).queueCount===1;
    await queuePatch({amount:3});
    const upgraded = await evaluate(cdp,`(async()=>{
      const old=await caches.open("1011-v5");
      await old.put("/app/dashboard",new Response("legacy-fixture"));
      const reg=await navigator.serviceWorker.register("/sw.js?phase3-update");
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error("worker update timeout")),12000);
        const check=()=>{
          if(navigator.serviceWorker.controller?.scriptURL.includes("phase3-update")){
            clearTimeout(timer); resolve();
          }
        };
        navigator.serviceWorker.addEventListener("controllerchange",check);
        check();
      });
      for(let i=0;i<50;i++){
        if(!(await caches.keys()).includes("1011-v5")) return true;
        await new Promise(r=>setTimeout(r,100));
      }
      return false;
    })()`);
    const afterUpdate = await idbDump(cdp);
    console.error("offline: update",upgraded,afterUpdate.queueCount);
    report.checks.workerUpdate = upgraded && afterUpdate.queueCount===1 && afterUpdate.queueIds[0]===pending.queueIds[0];
    await navigate(cdp, BASE+"/app/profile");
    if (!await waitFor(cdp, `[...document.querySelectorAll("button")].some(b=>/sign out/i.test(b.innerText))`)) {
      throw Error("Sign out button missing");
    }
    report.checks.profileBeforeLogout = await pageState(cdp);
    await evaluate(
      cdp,
      `(() => {
        const btn = [...document.querySelectorAll("button")].find((b) => /sign out|log out/i.test(b.textContent || ""));
        if (btn) btn.click();
        return Boolean(btn);
      })()`,
    );
    await waitFor(cdp, `!!document.querySelector("#signin-username")`, 5000);
    let afterLogout = await pageState(cdp);
    let recoveredFromClientError = false;
    if (/application error/i.test(afterLogout.text)) {
      recoveredFromClientError = true;
      await navigate(cdp, `${BASE}/`);
      await new Promise((r) => setTimeout(r, 800));
      afterLogout = await pageState(cdp);
    }
    report.checks.logout = {
      loginVisible: /sign in/i.test(afterLogout.text),
      dashboardGone: !/synthetic goal 1/i.test(afterLogout.text),
      recoveredFromClientError,
      snippet: afterLogout.text.slice(0, 300),
    };

    await login(cdp, "bench_medium");
    const mediumState = await pageState(cdp);
    await new Promise(r=>setTimeout(r,400));
    const mediumIdb = await idbDump(cdp);
    report.checks.accountSwitch = {
      mediumDashboard: /synthetic goal 1/i.test(mediumState.text),
      smallNameAbsent: !/bench_small/i.test(mediumState.text),
      snapshots: mediumIdb.snapshots,
      queueUsers: mediumIdb.queueUsers,
      pass:
        /synthetic goal 1/i.test(mediumState.text) &&
        !/bench_small|retry 1 failed/i.test(mediumState.text) &&
        mediumIdb.queueCount===1 && mediumIdb.queueIds[0]===pending.queueIds[0] &&
        mediumIdb.snapshots.some(row=>row.trackerCount===10 && row.userId!==pending.queueUsers[0]) &&
        mediumIdb.snapshots.every(row=>row.userId!==pending.queueUsers[0]),
    };

    // Expire and revoke only the exact synthetic session created here.
    const changeSession = async expire => {
      const jar = await cdp.send("Network.getCookies",{urls:[BASE]});
      const sid = jar.cookies.find(c=>c.name==="tt_sid");
      if (!sid?.httpOnly) throw Error("Missing HttpOnly session");
      const hash = createHmac("sha256",process.env.SESSION_SECRET).update(sid.value).digest("hex");
      const db = await connectLocal();
      try {
        const sql = expire ?
          "update sessions set created_at=now()-interval '2 days', expires_at=now()-interval '1 day' where token_hash=$1" :
          "delete from sessions where token_hash=$1";
        if ((await db.query(sql,[hash])).rowCount!==1) throw Error("Synthetic session missing");
      } finally {await db.end();}
      await navigate(cdp,BASE+"/app/dashboard");
      return waitFor(cdp,'location.pathname === "/" && !!document.querySelector("#signin-username") && !/synthetic goal/i.test(document.body.innerText)');
    };
    report.checks.expiredSession = await changeSession(true);
    await login(cdp,"bench_small");
    await waitFor(cdp, '/retry 1 failed/i.test(document.body.innerText)');
    await evaluate(cdp,`[...document.querySelectorAll("button")].find(b=>/retry 1 failed/i.test(b.innerText)).click()`);
    await new Promise(r=>setTimeout(r,1500));
    const db = await connectLocal();
    try {
      const saved = await db.query("select count(*)::int n from progress_entries where id=$1 and user_id=$2 and amount=3",[pending.queueIds[0],pending.queueUsers[0]]);
      report.checks.retry = saved.rows[0].n===1 && (await idbDump(cdp)).queueCount===0;
    } finally {await db.end();}
    report.checks.revokedSession = await changeSession(false);
    const checks = report.checks;
    report.reactExceptions = pageErrors.filter(e=>/Minified React|Uncaught/.test(e)).length;
    report.pass = [
      checks.singleOfflineNotice, !report.reactExceptions, checks.offlineDelta===2, checks.reconnectDelta===2, checks.reloadDelta===4,
      checks.installedPwaOnline.dashboardVisible, onlineCaches.controller,
      checks.noPersonalizedHtmlInSharedCaches.pass, checks.offlineReload.queuePreserved,
      checks.offlineReload.dashboardVisible, checks.reconnectSync.pass, checks.duplicateSubmissionPrevention.pass,
      checks.failureRetained, checks.workerUpdate, checks.logout.loginVisible, checks.logout.dashboardGone,
      !checks.logout.recoveredFromClientError, checks.accountSwitch.pass, checks.expiredSession,
      checks.retry, checks.revokedSession,
    ].every(Boolean);
    if(!report.pass) throw Error("PWA assertion failed");
    ws.close();
  } catch (err) {
    report.error = err?.stack ?? String(err);
    report.pageErrors = pageErrors;
    throw err;
  } finally {
    stopProcessTree(chrome);
    if (server && server.exitCode === null) stopProcessTree(server);
    const out = path.join(process.cwd(), ".local", "cert-pwa.json");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    console.log("PWA checks",report.pass?"PASS":"FAIL");
  }
}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
