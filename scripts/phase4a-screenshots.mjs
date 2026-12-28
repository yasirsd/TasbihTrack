#!/usr/bin/env node
// Production-build screenshots for Phase 4A. Synthetic accounts only.
// Secrets are masked before capture and never written to disk or logs.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Client } from "pg";
import {
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  localDatabaseUrl,
} from "./lib/local-db.mjs";

const require = createRequire(import.meta.url);
const { Secret, TOTP } = require("otpauth");

const PORT = 3014;
const DEBUG_PORT = 9226;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME =
  process.env.PHASE3_CHROME ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(process.cwd(), "docs", "phase4a-screenshots");
const CREDS = path.join(process.cwd(), ".local", "phase4-browser.json");

const VIEWPORTS = [
  { name: "320", width: 320, height: 568 },
  { name: "360", width: 360, height: 800 },
  { name: "390", width: 390, height: 844 },
  { name: "430", width: 430, height: 932 },
  { name: "tablet", width: 768, height: 1024 },
];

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

async function waitForHttp(url, timeoutMs = 45000) {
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
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(decodeWsData(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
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
}

async function connectPage() {
  const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json());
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
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        "evaluate failed",
    );
  }
  return result.result?.value;
}

function pageHas(text) {
  return `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`;
}

async function waitFor(cdp, expression, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evaluate(cdp, expression)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  const pathName = await evaluate(cdp, "location.pathname").catch(() => "unknown");
  const flags = await evaluate(
    cdp,
    `({
      hasProfile: /profile/i.test(document.body.innerText),
      hasSignOut: /sign out/i.test(document.body.innerText),
      hasManagement: /account management/i.test(document.body.innerText),
      hasPending: /pending requests/i.test(document.body.innerText),
      hasError: /not authorized|couldn't|failed/i.test(document.body.innerText),
      inputIds: [...document.querySelectorAll("input")].map((el) => el.id || el.type),
      textLen: document.body.innerText.length
    })`,
  ).catch(() => null);
  throw new Error(
    `Timed out waiting for page state at ${pathName} ${JSON.stringify({ expression, ...flags })}.`,
  );
}

async function navigate(cdp, url) {
  await cdp.send("Page.navigate", { url });
  await waitFor(cdp, "document.readyState === 'complete' || document.readyState === 'interactive'");
}

async function setViewport(cdp, viewport) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 2,
    mobile: viewport.width < 768,
  });
}

async function maskSecrets(cdp) {
  await evaluate(
    cdp,
    `(() => {
      const hide = (el) => {
        el.textContent = "•••• ••••";
        if (el.tagName === "A") el.removeAttribute("href");
      };
      document.querySelectorAll("[data-recovery-code],[data-mfa-secret]").forEach(hide);
      document.querySelectorAll("[data-emergency-codes] li").forEach(hide);
      document.querySelectorAll('a[href^="otpauth:"]').forEach((a) => a.removeAttribute("href"));
      const resetCode = document.querySelector("#reset-code");
      if (resetCode && resetCode.value) resetCode.value = "••••••••";
      return true;
    })()`,
  );
}

async function revealOwnerPanel(cdp) {
  await evaluate(
    cdp,
    `(() => {
      const heading = [...document.querySelectorAll("h2,h3,p,button")].find((el) =>
        /account management|pending requests|replace authenticator/i.test(el.textContent || ""),
      );
      heading?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
}

async function shot(cdp, name, fullPage = false) {
  await maskSecrets(cdp);
  const png = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: fullPage,
  });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(png.data, "base64"));
}

async function fill(cdp, selector, value) {
  await evaluate(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error("missing field");
      el.focus();
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
  await cdp.send("Input.insertText", { text: value });
}

async function clickText(cdp, text) {
  const clicked = await evaluate(
    cdp,
    `(() => {
      const needle = ${JSON.stringify(text)};
      const nodes = [...document.querySelectorAll("button,a,label")];
      const el = nodes.find((node) => (node.textContent || "").includes(needle) && !node.disabled);
      if (!el) return false;
      el.click();
      return true;
    })()`,
  );
  if (!clicked) throw new Error(`Could not click ${text}`);
}

async function login(cdp, username, password) {
  await navigate(cdp, `${BASE}/`);
  await waitFor(cdp, `Boolean(document.querySelector("#signin-username"))`);
  await fill(cdp, "#signin-username", username);
  await fill(cdp, "#signin-password", password);
  await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
  await waitFor(cdp, `location.pathname.startsWith("/app")`);
}

async function logout(cdp) {
  await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, `${pageHas("Sign out")} || ${pageHas("Profile")}`);
  await evaluate(
    cdp,
    `(() => {
      const btn = [...document.querySelectorAll("button")].find((el) => /sign out|log out/i.test(el.textContent || ""));
      if (btn) btn.click();
      return true;
    })()`,
  );
  await waitFor(cdp, `location.pathname === "/" || Boolean(document.querySelector("#signin-username"))`, 15000).catch(() => {});
}

function totpNow(secret) {
  return TOTP.generate({
    secret: Secret.fromBase32(secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  });
}

async function resetSyntheticOwner(creds) {
  const client = await connectLocal();
  try {
    await client.query(`delete from owner_mfa where user_id = $1`, [creds.ownerId]);
    await client.query(`delete from owner_emergency_codes where user_id = $1`, [creds.ownerId]);
    await client.query(`delete from account_recovery_requests where user_id = $1`, [creds.userId]);
    await client.query(`delete from recovery_rate_events`);
  } finally {
    await client.end();
  }
}

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "phase4a-screenshots");
  if (!fs.existsSync(CREDS)) throw new Error("Synthetic browser credentials are missing.");
  const creds = JSON.parse(fs.readFileSync(CREDS, "utf8"));
  fs.mkdirSync(OUT, { recursive: true });
  await resetSyntheticOwner(creds);

  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)],
    { stdio: "ignore", windowsHide: true, env: process.env },
  );
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "phase4a-chrome-"));
  let chrome;
  try {
    console.log("Production server is ready");
    await waitForHttp(`${BASE}/`);
    chrome = spawn(
      CHROME,
      [
        `--remote-debugging-port=${DEBUG_PORT}`,
        `--user-data-dir=${userData}`,
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    await waitForHttp(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
    const { cdp } = await connectPage();

    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await navigate(cdp, `${BASE}/`);
      await waitFor(cdp, pageHas("Forgot password"));
      await shot(cdp, `signin-brand-${viewport.name}.png`);
      await evaluate(
        cdp,
        `document.querySelector('a[href="/recover"]')?.scrollIntoView({ block: "center" })`,
      );
      await shot(cdp, `signin-forgot-${viewport.name}.png`);

      await navigate(cdp, `${BASE}/recover`);
      await waitFor(cdp, `Boolean(document.querySelector("#recover-username"))`);
      await shot(cdp, `forgot-password-${viewport.name}.png`);
    }

    await setViewport(cdp, VIEWPORTS[2]);
    await navigate(cdp, `${BASE}/recover`);
    await fill(cdp, "#recover-username", creds.userUsername);
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    await waitFor(cdp, pageHas("recovery request has been submitted"));
    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await shot(cdp, `request-submitted-${viewport.name}.png`);
    }

    console.log("Signing in synthetic owner");
    await login(cdp, creds.ownerUsername, creds.ownerPassword);
    await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, pageHas("Account Management"));
    await waitFor(cdp, pageHas("Pending requests"));
    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await revealOwnerPanel(cdp);
      await shot(cdp, `owner-pending-${viewport.name}.png`);
    }

    await setViewport(cdp, VIEWPORTS[2]);
    await revealOwnerPanel(cdp);
    await fill(cdp, "#mfa-enroll-password", creds.ownerPassword);
    await clickText(cdp, "Start enrollment");
    await waitFor(cdp, `Boolean(document.querySelector("[data-mfa-secret]"))`);
    const secret = await evaluate(cdp, `document.querySelector("[data-mfa-secret]").textContent.trim()`);
    await shot(cdp, "authenticator-setup-masked-390.png");
    await fill(cdp, "#mfa-setup-totp", totpNow(secret));
    await clickText(cdp, "Confirm authenticator");
    await waitFor(cdp, `Boolean(document.querySelector("[data-emergency-codes]"))`);
    const emergency = await evaluate(
      cdp,
      `[...document.querySelectorAll("[data-emergency-codes] li")].map((el) => el.textContent.trim())`,
    );
    await clickText(cdp, "I saved these codes");
    await waitFor(cdp, pageHas("Replace authenticator"));
    await revealOwnerPanel(cdp);
    await waitFor(
      cdp,
      `(() => {
        const btn = [...document.querySelectorAll("button")].find((el) => (el.textContent || "").includes("Generate code"));
        return Boolean(btn && !btn.disabled);
      })()`,
    );
    await clickText(cdp, "Generate code");
    await waitFor(cdp, pageHas("independently verified"));
    await waitFor(cdp, `Boolean(document.querySelector('input[type="password"]'))`);
    await shot(cdp, "owner-identity-390.png");

    await evaluate(
      cdp,
      `(() => {
        const box = document.querySelector('input[type="checkbox"]');
        if (box && !box.checked) box.click();
        return true;
      })()`,
    );
    await fill(cdp, 'input[id^="owner-pw-"]', creds.ownerPassword);
    await fill(cdp, 'input[id^="owner-mfa-"]', emergency[0]);
    await clickText(cdp, "Issue recovery code");
    await waitFor(cdp, `Boolean(document.querySelector("[data-recovery-code]"))`);
    const issued = await evaluate(
      cdp,
      `document.querySelector("[data-recovery-code]").textContent.trim()`,
    );
    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await shot(cdp, `recovery-code-issued-masked-${viewport.name}.png`);
    }

    await clickText(cdp, "Done");
    await revealOwnerPanel(cdp);
    await clickText(cdp, "Replace authenticator");
    await waitFor(cdp, pageHas("Replace a lost authenticator"));
    await shot(cdp, "emergency-replacement-390.png");
    await fill(cdp, "#mfa-replace-password", creds.ownerPassword);
    await fill(cdp, "#mfa-replace-emergency", emergency[1]);
    await clickText(cdp, "Start replacement");
    await waitFor(cdp, `Boolean(document.querySelector("[data-mfa-secret]"))`);
    await shot(cdp, "emergency-replacement-setup-masked-390.png");
    await clickText(cdp, "Cancel replacement");

    await evaluate(
      cdp,
      `(() => {
        localStorage.setItem("theme", "dark");
        document.cookie = "tt_appearance=original|clay|dark; path=/";
        document.documentElement.classList.add("dark");
        document.documentElement.style.colorScheme = "dark";
        return true;
      })()`,
    );
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    await navigate(cdp, `${BASE}/recover`);
    await setViewport(cdp, VIEWPORTS[2]);
    await shot(cdp, "recover-dark-390.png");
    await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, pageHas("Account Management"));
    await revealOwnerPanel(cdp);
    await shot(cdp, "owner-dashboard-dark-390.png");
    await evaluate(
      cdp,
      `(() => {
        localStorage.setItem("theme", "light");
        document.cookie = "tt_appearance=original|clay|light; path=/";
        document.documentElement.classList.remove("dark");
        document.documentElement.style.colorScheme = "light";
        return true;
      })()`,
    );
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "light" }],
    });

    await logout(cdp);
    await setViewport(cdp, VIEWPORTS[0]);
    await navigate(cdp, `${BASE}/recover/reset`);
    await waitFor(cdp, `Boolean(document.querySelector("#reset-username"))`);
    await fill(cdp, "#reset-username", creds.userUsername);
    await fill(cdp, "#reset-code", "00000000");
    await fill(cdp, "#reset-password", creds.nextPassword);
    await fill(cdp, "#reset-confirm", creds.nextPassword);
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    await waitFor(cdp, `${pageHas("Recovery failed")} || Boolean(document.querySelector("[role=alert]"))`);
    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await shot(cdp, `invalid-code-${viewport.name}.png`);
    }

    const db = new Client({ connectionString: url, ssl: false });
    await db.connect();
    try {
      await db.query(
        `update account_recovery_codes
            set created_at = now() - interval '20 minutes',
                expires_at = now() - interval '1 minute'
          where user_id = $1 and consumed_at is null and revoked_at is null`,
        [creds.userId],
      );
    } finally {
      await db.end();
    }
    await fill(cdp, "#reset-code", issued);
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    await waitFor(cdp, `Boolean(document.querySelector("[role=alert]"))`);
    await shot(cdp, "expired-code-390.png");

    await navigate(cdp, `${BASE}/recover`);
    await waitFor(cdp, `Boolean(document.querySelector("#recover-username"))`);
    await fill(cdp, "#recover-username", creds.userUsername);
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    await waitFor(cdp, pageHas("recovery request has been submitted"));

    await login(cdp, creds.ownerUsername, creds.ownerPassword);
    await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, pageHas("Generate code"));
    await clickText(cdp, "Generate code");
    await evaluate(
      cdp,
      `(() => {
        const box = document.querySelector('input[type="checkbox"]');
        if (box && !box.checked) box.click();
        return true;
      })()`,
    );
    await waitFor(cdp, `Boolean(document.querySelector('input[id^="owner-pw-"]'))`);
    await fill(cdp, 'input[id^="owner-pw-"]', creds.ownerPassword);
    await fill(cdp, 'input[id^="owner-mfa-"]', emergency[2]);
    await clickText(cdp, "Issue recovery code");
    await waitFor(cdp, `Boolean(document.querySelector("[data-recovery-code]"))`);
    const fresh = await evaluate(
      cdp,
      `document.querySelector("[data-recovery-code]").textContent.trim()`,
    );
    await logout(cdp);

    await setViewport(cdp, VIEWPORTS[2]);
    await navigate(cdp, `${BASE}/recover/reset`);
    await fill(cdp, "#reset-username", creds.userUsername);
    await fill(cdp, "#reset-code", fresh);
    await fill(cdp, "#reset-password", creds.nextPassword);
    await fill(cdp, "#reset-confirm", creds.nextPassword);
    await evaluate(cdp, `document.querySelector("form").requestSubmit()`);
    await waitFor(cdp, pageHas("Password updated"));
    for (const viewport of VIEWPORTS) {
      await setViewport(cdp, viewport);
      await shot(cdp, `reset-success-${viewport.name}.png`);
    }

    await login(cdp, creds.ownerUsername, creds.ownerPassword);
    await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, pageHas("Completed requests"));
    await revealOwnerPanel(cdp);
    await shot(cdp, "owner-completed-390.png");

    const emptyClient = await connectLocal();
    try {
      await emptyClient.query(`delete from account_recovery_requests where user_id = $1`, [creds.userId]);
    } finally {
      await emptyClient.end();
    }
    await navigate(cdp, `${BASE}/app/profile`);
    await waitFor(cdp, pageHas("No pending requests"));
    await revealOwnerPanel(cdp);
    await shot(cdp, "owner-empty-390.png");

    console.log(`Wrote synthetic screenshots to docs/phase4a-screenshots`);
  } finally {
    stopProcessTree(chrome);
    stopProcessTree(server);
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
