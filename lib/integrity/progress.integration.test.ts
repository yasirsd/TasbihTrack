import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function loadDevelopmentEnv() {
  const file = path.join(process.cwd(), ".env.development.local");
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!rawLine || rawLine.trim().startsWith("#")) continue;
    const idx = rawLine.indexOf("=");
    if (idx < 1) continue;
    const key = rawLine.slice(0, idx);
    if (!process.env[key]) process.env[key] = rawLine.slice(idx + 1);
  }
}

loadDevelopmentEnv();

async function connect(): Promise<Client> {
  const url = process.env.POSTGRES_URL ?? "";
  if (!url.includes("127.0.0.1:55432") || !url.includes("tasbihtrack_dev")) {
    throw new Error("Integrity tests refuse a non-isolated database.");
  }
  if (process.env.TASBIHTRACK_LOCAL_DB !== "1") {
    throw new Error("Integrity tests require TASBIHTRACK_LOCAL_DB=1.");
  }
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  return client;
}

describe("progress integrity integration", () => {
  let client: Client;
  const created: string[] = [];
  let userA = "";
  let userB = "";
  let trackerA = "";
  let trackerB = "";

  beforeAll(async () => {
    client = await connect();
    const insertUser = async (username: string) => {
      const row = await client.query(
        `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
         values ($1,$1,'phase5c-hash','{}'::jsonb,$1,'prefer_not_to_say') returning id`,
        [username],
      );
      created.push(row.rows[0].id);
      return String(row.rows[0].id);
    };
    const suffix = crypto.randomBytes(3).toString("hex");
    userA = await insertUser(`p5cia${suffix}`);
    userB = await insertUser(`p5cib${suffix}`);
    trackerA = String((await client.query(
      `insert into trackers (user_id, name, target_count) values ($1,'Integrity A',100) returning id`,
      [userA],
    )).rows[0].id);
    trackerB = String((await client.query(
      `insert into trackers (user_id, name, target_count) values ($1,'Integrity B',100) returning id`,
      [userB],
    )).rows[0].id);
  });

  afterAll(async () => {
    if (client) {
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
  });

  async function insertIdempotent(id: string, userId: string, trackerId: string, amount: number, entryDate: string) {
    await client.query("begin");
    try {
      const tracker = await client.query(
        `select id from trackers where id=$1 and user_id=$2 and deleted_at is null for update`,
        [trackerId, userId],
      );
      if (tracker.rowCount === 0) throw new Error("Tracker not found");
      const insert = await client.query(
        `insert into progress_entries (id, user_id, tracker_id, amount, entry_date)
         values ($1,$2,$3,$4,$5) on conflict (id) do nothing returning id`,
        [id, userId, trackerId, amount, entryDate],
      );
      if (insert.rowCount === 0) {
        const existing = await client.query(
          `select id, amount from progress_entries where id=$1 and user_id=$2 and deleted_at is null`,
          [id, userId],
        );
        if (existing.rowCount === 0) throw new Error("Entry not found");
        await client.query("commit");
        return { replay: true, amount: Number(existing.rows[0].amount) };
      }
      await client.query("commit");
      return { replay: false, amount };
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
  }

  it("replays the same UUID without changing the original amount", async () => {
    const id = crypto.randomUUID();
    const first = await insertIdempotent(id, userA, trackerA, 10, "2026-12-30");
    const replay = await insertIdempotent(id, userA, trackerA, 99, "2026-12-29");
    const row = await client.query(`select amount::int as amount from progress_entries where id=$1`, [id]);
    expect(first.replay).toBe(false);
    expect(replay.replay).toBe(true);
    expect(row.rows[0].amount).toBe(10);
  });

  it("keeps two identical contributions as separate rows", async () => {
    await insertIdempotent(crypto.randomUUID(), userA, trackerA, 7, "2026-12-30");
    await insertIdempotent(crypto.randomUUID(), userA, trackerA, 7, "2026-12-30");
    const rows = await client.query(
      `select count(*)::int as n from progress_entries where tracker_id=$1 and amount=7`,
      [trackerA],
    );
    expect(rows.rows[0].n).toBe(2);
  });

  it("does not assign another account's UUID to the signed-in user", async () => {
    const id = crypto.randomUUID();
    await insertIdempotent(id, userA, trackerA, 4, "2026-12-30");
    await expect(insertIdempotent(id, userB, trackerB, 4, "2026-12-30")).rejects.toThrow("Entry not found");
    const row = await client.query(`select user_id from progress_entries where id=$1`, [id]);
    expect(row.rows[0].user_id).toBe(userA);
  });

  it("stores leap-day and year-boundary dates exactly", async () => {
    for (const key of ["2024-02-29", "2025-12-31", "2026-01-01"]) {
      await insertIdempotent(crypto.randomUUID(), userA, trackerA, 1, key);
    }
    const rows = await client.query(
      `select entry_date::text as d from progress_entries where tracker_id=$1 and amount=1 order by entry_date`,
      [trackerA],
    );
    expect(rows.rows.map((row) => row.d)).toEqual(["2024-02-29", "2025-12-31", "2026-01-01"]);
  });
});
