/**
 * Read a secret from the terminal without echoing it.
 * Refuses non-interactive stdin so passwords never land in argv or transcripts
 * as command-line arguments.
 *
 * @param {string} prompt
 * @returns {Promise<string>}
 */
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
  return await new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk) => {
      const text = String(chunk);
      for (const ch of text) {
        if (ch === "\n" || ch === "\r" || ch === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          reject(new Error("Cancelled."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}
