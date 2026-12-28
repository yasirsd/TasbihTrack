import { loadDevelopmentEnv, localDatabaseUrl, connectLocal } from "./local-db.mjs";
import { createServer } from "node:net";

export async function prepareLocal(...ports) {
  loadDevelopmentEnv();
  if (process.env.TASBIHTRACK_LOCAL_DB !== "1" || process.env.POSTGRES_URL !== localDatabaseUrl()) {
    throw new Error("Expected the project-local synthetic database");
  }
  const db = await connectLocal();
  try {
    const result = await db.query(`
      select
        count(*) filter (where username_normalized in ('bench_small','bench_medium','bench_large')) = 3
        and bool_and(username_normalized in (
          'bench_small','bench_medium','bench_large','recowner','recuser'
        )) as ok
      from users
    `);
    if (!result.rows[0].ok) throw new Error("Unexpected synthetic dataset");
  } finally {
    await db.end();
  }
  for (const port of ports) {
    await new Promise((resolve, reject) => {
      const probe = createServer().once("error", reject);
      probe.listen(port, "127.0.0.1", () => probe.close(resolve));
    });
  }
}
