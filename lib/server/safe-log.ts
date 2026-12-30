import "server-only";

/** Log a server failure without dumping request bodies, hashes, or driver detail. */
export function logServerError(label: string, err?: unknown): void {
  if (err instanceof Error) {
    const code =
      "code" in err && (typeof err.code === "string" || typeof err.code === "number")
        ? err.code
        : undefined;
    console.error(label, code === undefined ? { name: err.name } : { name: err.name, code });
    return;
  }
  console.error(label);
}
