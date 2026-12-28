import readline from "node:readline";

let swallowLeadingLf = false;

/**
 * Apply one hidden-input chunk. Bracketed-paste markers and other CSI
 * sequences are ignored so a pasted password is preserved exactly.
 *
 * @param {string} value
 * @param {string} chunk
 * @param {{ swallowLeadingLf?: boolean }} [options]
 * @returns {{ value: string, done: boolean, cancelled: boolean, sawCr: boolean }}
 */
export function applyHiddenChunk(value, chunk, options = {}) {
  let next = value;
  let sawCr = false;
  let text = String(chunk)
    .replace(/\u001b\[200~/g, "")
    .replace(/\u001b\[201~/g, "")
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");

  if (options.swallowLeadingLf && text.startsWith("\n")) {
    text = text.slice(1);
  }

  for (const ch of text) {
    if (ch === "\r") {
      sawCr = true;
      return { value: next, done: true, cancelled: false, sawCr };
    }
    if (ch === "\n" || ch === "\u0004") {
      return { value: next, done: true, cancelled: false, sawCr };
    }
    if (ch === "\u0003") {
      return { value: next, done: true, cancelled: true, sawCr };
    }
    if (ch === "\u007f" || ch === "\b") {
      next = next.slice(0, -1);
      continue;
    }
    next += ch;
  }
  return { value: next, done: false, cancelled: false, sawCr };
}

/**
 * Read a non-secret value from the terminal.
 * Refuses pipes so backup targets cannot be injected through redirected input.
 *
 * @param {string} prompt
 * @returns {Promise<string>}
 */
export async function readVisible(prompt) {
  if (!process.stdin.isTTY) {
    throw new Error(
      "Interactive credential entry requires a terminal. Refusing to read a value from a pipe or argument.",
    );
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = await new Promise((resolve) => rl.question(prompt, resolve));
    return String(answer ?? "").trim();
  } finally {
    rl.close();
  }
}

/**
 * Read a secret from the terminal without echoing it.
 * Refuses non-interactive stdin so passwords never land in argv or transcripts
 * as command-line arguments. Does not trim the secret.
 *
 * @param {string} prompt
 * @returns {Promise<string>}
 */
export function restoreTerminal() {
  if (!process.stdin.isTTY) return;
  try {
    process.stdin.setRawMode(false);
  } catch {
    /* restore best-effort */
  }
  process.stdin.pause();
}

export async function readHidden(prompt) {
  if (!process.stdin.isTTY) {
    throw new Error(
      "Interactive credential entry requires a terminal. Refusing to read a password from a pipe or argument.",
    );
  }
  process.stdout.write(prompt);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  try {
    return await new Promise((resolve, reject) => {
      let value = "";
      const finish = () => {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
      };
      const onData = (chunk) => {
        const result = applyHiddenChunk(value, chunk, { swallowLeadingLf });
        swallowLeadingLf = result.sawCr;
        value = result.value;
        if (!result.done) return;
        finish();
        if (result.cancelled) {
          reject(new Error("Cancelled."));
          return;
        }
        resolve(value);
      };
      stdin.on("data", onData);
    });
  } finally {
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
  }
}

/**
 * Read a backup passphrase twice and require an exact match.
 * Does not trim either entry.
 *
 * @param {string} prompt
 * @param {string} confirmPrompt
 * @returns {Promise<string>}
 */
export async function readConfirmedHidden(prompt, confirmPrompt) {
  const first = await readHidden(prompt);
  const second = await readHidden(confirmPrompt);
  if (first !== second) {
    throw new Error("The two passphrase entries did not match.");
  }
  return first;
}
