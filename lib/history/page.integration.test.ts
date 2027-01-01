import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HISTORY_DAY_TOTALS_SQL,
  HISTORY_PAGE_SQL,
  HISTORY_SUMMARY_SQL,
  historyTimestamp,
} from "./page";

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
    throw new Error("History tests refuse a non-isolated database.");
  }
  if (process.env.TASBIHTRACK_LOCAL_DB !== "1") {
    throw new Error("History tests require TASBIHTRACK_LOCAL_DB=1.");
  }
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  return client;
}

function dateKey(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

describe("history pagination integration", () => {
  let client: Client;
  const created: string[] = [];
  let userA = "";
  let userB = "";
  let trackerA = "";
  let trackerA2 = "";
  let trackerB = "";

  beforeAll(async () => {
    client = await connect();
    const suffix = crypto.randomBytes(3).toString("hex");
    const insertUser = async (username: string) => {
      const row = await client.query(
        `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
         values ($1,$1,'phase5d-hash','{}'::jsonb,$1,'prefer_not_to_say') returning id`,
        [username],
      );
      created.push(row.rows[0].id);
      return String(row.rows[0].id);
    };
    userA = await insertUser(`p5dha${suffix}`);
    userB = await insertUser(`p5dhb${suffix}`);
    trackerA = String((await client.query(
      `insert into trackers (user_id, name, target_count, status) values ($1,'History A',1000,'active') returning id`,
      [userA],
    )).rows[0].id);
    trackerA2 = String((await client.query(
      `insert into trackers (user_id, name, target_count, status) values ($1,'History A2',1000,'paused') returning id`,
      [userA],
    )).rows[0].id);
    trackerB = String((await client.query(
      `insert into trackers (user_id, name, target_count) values ($1,'History B',1000) returning id`,
      [userB],
    )).rows[0].id);

    const rows: Array<[string, string, number, string, string]> = [
      [userA, trackerA, 10, "2024-02-29", "2024-02-29T10:00:00.000Z"],
      [userA, trackerA, 20, "2024-02-29", "2024-02-29T10:00:00.000Z"],
      [userA, trackerA2, 7, "2025-12-31", "2025-12-31T18:30:00.000Z"],
      [userA, trackerA, 8, "2026-01-01", "2026-01-01T00:15:00.000Z"],
      [userA, trackerA, 9, "2026-03-31", "2026-03-31T12:00:00.000Z"],
      [userA, trackerA, 11, "2026-04-01", "2026-04-01T12:00:00.000Z"],
      [userA, trackerA, 110, "2026-12-31", "2026-12-31T09:00:00.000Z"],
      [userB, trackerB, 99, "2026-12-31", "2026-12-31T09:00:00.000Z"],
    ];
    for (const [userId, trackerId, amount, entryDate, createdAt] of rows) {
      await client.query(
        `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$6)`,
        [crypto.randomUUID(), userId, trackerId, amount, entryDate, createdAt],
      );
    }
  });

  afterAll(async () => {
    if (client) {
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
  });

  async function page(userId: string, cursor: { entryDate: string; createdAt: string; id: string } | null, limit: number, trackerId: string | null = null) {
    const result = await client.query(HISTORY_PAGE_SQL, [
      userId,
      trackerId,
      null,
      null,
      cursor?.entryDate ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      limit,
    ]);
    return result.rows;
  }

  it("paginates without duplicates or skipped rows", async () => {
    const all = await page(userA, null, 100);
    const seen: string[] = [];
    let cursor = null as { entryDate: string; createdAt: string; id: string } | null;
    for (let i = 0; i < 10; i++) {
      const rows = await page(userA, cursor, 3);
      if (!rows.length) break;
      for (const row of rows) seen.push(row.id);
      const last = rows.at(-1);
      cursor = {
        entryDate: dateKey(last.entry_date),
        createdAt: historyTimestamp(String(last.created_at)),
        id: last.id,
      };
      if (rows.length < 3) break;
    }
    expect(seen).toEqual(all.map((row) => row.id));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("keeps identical timestamps ordered by id and isolates accounts", async () => {
    const rows = await page(userA, null, 20);
    const leap = rows.filter((row) => dateKey(row.entry_date) === "2024-02-29");
    expect(leap).toHaveLength(2);
    expect(leap[0].id > leap[1].id).toBe(true);
    const other = await page(userB, null, 20);
    expect(other).toHaveLength(1);
    expect(Number(other[0].amount)).toBe(99);
  });

  it("filters by tracker and keeps authoritative totals independent of pages", async () => {
    const filtered = await page(userA, null, 20, trackerA2);
    expect(filtered).toHaveLength(1);
    expect(Number(filtered[0].amount)).toBe(7);
    const summary = await client.query(HISTORY_SUMMARY_SQL, [userA, null, "2026-12-31", "2026-01-01", "2026-12-31"]);
    expect(Number(summary.rows[0].all_time)).toBe(175);
    expect(Number(summary.rows[0].today)).toBe(110);
    expect(Number(summary.rows[0].range_total)).toBe(138);
    const first = await page(userA, null, 2);
    const dates = [...new Set(first.map((row) => dateKey(row.entry_date)))];
    const totals = await client.query(HISTORY_DAY_TOTALS_SQL, [userA, null, null, null, dates]);
    const today = totals.rows.find((row) => dateKey(row.entry_date) === "2026-12-31");
    expect(Number(today.total)).toBe(110);
  });

  it("does not skip rows whose timestamps differ only by microseconds", async () => {
    const stamp = "2026-06-15T10:00:00.123456Z";
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const id of ids) {
      await client.query(
        `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, created_at, updated_at)
         values ($1,$2,$3,1,'2026-06-15',$4,$4)`,
        [id, userA, trackerA, stamp],
      );
    }
    const seen: string[] = [];
    let cursor = null as { entryDate: string; createdAt: string; id: string } | null;
    for (let i = 0; i < 20; i++) {
      const rows = await page(userA, cursor, 1);
      if (!rows.length) break;
      seen.push(rows[0].id);
      cursor = {
        entryDate: dateKey(rows[0].entry_date),
        createdAt: historyTimestamp(String(rows[0].created_at)),
        id: rows[0].id,
      };
    }
    for (const id of ids) expect(seen).toContain(id);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("honours inclusive date filters across month and year boundaries", async () => {
    const year = await client.query(HISTORY_PAGE_SQL, [userA, null, "2025-12-31", "2026-01-01", null, null, null, 20]);
    expect(year.rows.map((row) => dateKey(row.entry_date))).toEqual(["2026-01-01", "2025-12-31"]);
    const month = await client.query(HISTORY_PAGE_SQL, [userA, null, "2026-03-31", "2026-04-01", null, null, null, 20]);
    expect(month.rows.map((row) => dateKey(row.entry_date))).toEqual(["2026-04-01", "2026-03-31"]);
  });
});
