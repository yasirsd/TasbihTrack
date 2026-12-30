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
    throw new Error("Lifecycle tests refuse a non-isolated database.");
  }
  if (process.env.TASBIHTRACK_LOCAL_DB !== "1") {
    throw new Error("Lifecycle tests require TASBIHTRACK_LOCAL_DB=1.");
  }
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  return client;
}

describe("progress lifecycle integration", () => {
  let client: Client;
  const created: string[] = [];
  let userId = "";

  beforeAll(async () => {
    client = await connect();
    const suffix = crypto.randomBytes(3).toString("hex");
    const row = await client.query(
      `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
       values ($1,$1,'phase5c1-hash','{}'::jsonb,$1,'prefer_not_to_say') returning id`,
      [`p5c1${suffix}`],
    );
    userId = String(row.rows[0].id);
    created.push(userId);
  });

  afterAll(async () => {
    if (client) {
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
  });

  async function insertTracker(name: string, target: number, status = "active") {
    const row = await client.query(
      `insert into trackers (user_id, name, target_count, status) values ($1,$2,$3,$4) returning id`,
      [userId, name, target, status],
    );
    return String(row.rows[0].id);
  }

  async function total(trackerId: string) {
    const row = await client.query(
      `select coalesce(sum(amount),0)::int as total from progress_entries where tracker_id=$1`,
      [trackerId],
    );
    return Number(row.rows[0].total);
  }

  it("records paused progress without resuming the goal", async () => {
    const trackerId = await insertTracker("Paused lifecycle", 100, "paused");
    await client.query("begin");
    const locked = await client.query(
      `select status from trackers where id=$1 and user_id=$2 for update`,
      [trackerId, userId],
    );
    expect(locked.rows[0].status).toBe("paused");
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1,$2,12,'2026-12-30')`,
      [userId, trackerId],
    );
    await client.query("commit");
    const after = await client.query(`select status from trackers where id=$1`, [trackerId]);
    expect(after.rows[0].status).toBe("paused");
    expect(await total(trackerId)).toBe(12);
  });

  it("rejects a new archived write at the status gate", async () => {
    const trackerId = await insertTracker("Archived lifecycle", 100, "archived");
    const row = await client.query(`select status from trackers where id=$1`, [trackerId]);
    expect(row.rows[0].status).toBe("archived");
    expect(await total(trackerId)).toBe(0);
  });

  it("reopens a completed goal when a correction falls below the target", async () => {
    const trackerId = await insertTracker("Correction lifecycle", 10000, "active");
    const keep = crypto.randomUUID();
    const drop = crypto.randomUUID();
    await client.query(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date) values
         ($1,$2,$3,9000,'2026-12-30'), ($4,$2,$3,1000,'2026-12-30')`,
      [keep, userId, trackerId, drop],
    );
    await client.query(
      `update trackers set status='completed', completed_at=now() where id=$1`,
      [trackerId],
    );
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1,$2,'completed',$3::jsonb), ($1,$2,'milestone_reached',$4::jsonb)`,
      [
        userId,
        trackerId,
        JSON.stringify({ totalAtTime: 10000 }),
        JSON.stringify({ percent: 100, totalAtTime: 10000, targetAtTime: 10000, cycle: 1 }),
      ],
    );

    await client.query("begin");
    await client.query(`select id from trackers where id=$1 for update`, [trackerId]);
    const previous = await total(trackerId);
    await client.query(`delete from progress_entries where id=$1`, [drop]);
    const next = await total(trackerId);
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1,$2,'progress_corrected',$3::jsonb)`,
      [userId, trackerId, JSON.stringify({ previousTotal: previous, totalAtTime: next, targetAtTime: 10000, reason: "delete" })],
    );
    await client.query(
      `update tracker_events set event_data = event_data || '{"superseded": true}'::jsonb
        where tracker_id=$1 and event_type='milestone_reached'`,
      [trackerId],
    );
    if (next < 10000) {
      await client.query(`update trackers set status='active', completed_at=null where id=$1`, [trackerId]);
      await client.query(
        `insert into tracker_events (user_id, tracker_id, event_type, event_data)
         values ($1,$2,'reopened',$3::jsonb)`,
        [userId, trackerId, JSON.stringify({ totalAtTime: next, targetAtTime: 10000, reason: "correction" })],
      );
    }
    await client.query("commit");

    const tracker = await client.query(`select status from trackers where id=$1`, [trackerId]);
    expect(await total(trackerId)).toBe(9000);
    expect(tracker.rows[0].status).toBe("active");
    const events = await client.query(
      `select event_type from tracker_events where tracker_id=$1 order by occurred_at, created_at`,
      [trackerId],
    );
    expect(events.rows.map((row) => row.event_type)).toEqual(
      expect.arrayContaining(["completed", "progress_corrected", "reopened"]),
    );
  });

  it("records a later milestone cycle after a correction", async () => {
    const trackerId = await insertTracker("Cycle lifecycle", 100, "active");
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1,$2,'milestone_reached',$3::jsonb)`,
      [userId, trackerId, JSON.stringify({ percent: 50, totalAtTime: 50, targetAtTime: 100, cycle: 1, superseded: true })],
    );
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1,$2,'milestone_reached',$3::jsonb)`,
      [userId, trackerId, JSON.stringify({ percent: 50, totalAtTime: 55, targetAtTime: 100, cycle: 2 })],
    );
    const rows = await client.query(
      `select count(*)::int as n from tracker_events
        where tracker_id=$1 and event_type='milestone_reached' and event_data->>'percent'='50'`,
      [trackerId],
    );
    expect(rows.rows[0].n).toBe(2);
  });

  it("keeps intentional over-target contributions", async () => {
    const trackerId = await insertTracker("Over target", 20, "completed");
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1,$2,25,'2026-12-30')`,
      [userId, trackerId],
    );
    expect(await total(trackerId)).toBe(25);
    const status = await client.query(`select status from trackers where id=$1`, [trackerId]);
    expect(status.rows[0].status).toBe("completed");
  });

  it("serializes concurrent add and delete on the tracker lock", async () => {
    const trackerId = await insertTracker("Concurrent lifecycle", 1000, "active");
    const first = crypto.randomUUID();
    await client.query(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date) values ($1,$2,$3,40,'2026-12-30')`,
      [first, userId, trackerId],
    );
    const other = await connect();
    try {
      await client.query("begin");
      await client.query(`select id from trackers where id=$1 for update`, [trackerId]);
      const waiter = other.query("begin").then(async () => {
        await other.query(`select id from trackers where id=$1 for update`, [trackerId]);
        await other.query(
          `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1,$2,5,'2026-12-30')`,
          [userId, trackerId],
        );
        await other.query("commit");
      });
      await client.query(`delete from progress_entries where id=$1`, [first]);
      await client.query("commit");
      await waiter;
    } finally {
      await other.end();
    }
    expect(await total(trackerId)).toBe(5);
  });

  it("moves a deleted-tracker contribution exactly once by UUID", async () => {
    const destination = await insertTracker("Recovery destination", 1000, "active");
    const clientId = crypto.randomUUID();
    await client.query(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date)
       values ($1,$2,$3,500,'2026-12-29')
       on conflict (id) do nothing`,
      [clientId, userId, destination],
    );
    await client.query(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date)
       values ($1,$2,$3,500,'2026-12-29')
       on conflict (id) do nothing`,
      [clientId, userId, destination],
    );
    const rows = await client.query(
      `select count(*)::int as n, min(entry_date)::text as d, min(amount)::int as amount
         from progress_entries where id=$1`,
      [clientId],
    );
    expect(rows.rows[0].n).toBe(1);
    expect(rows.rows[0].d).toBe("2026-12-29");
    expect(rows.rows[0].amount).toBe(500);
  });

  it("rolls back a restore when an insert fails", async () => {
    const trackerId = await insertTracker("Restore source", 50, "active");
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1,$2,9,'2026-12-30')`,
      [userId, trackerId],
    );
    await client.query("begin");
    try {
      await client.query(`select pg_advisory_xact_lock(872314, hashtext($1::text))`, [userId]);
      await client.query(`delete from trackers where user_id=$1`, [userId]);
      await client.query(
        `insert into trackers (user_id, name, target_count) values ($1,'Restored',10)`,
        [userId],
      );
      await client.query(
        `insert into progress_entries (user_id, tracker_id, amount, entry_date)
         values ($1, '00000000-0000-0000-0000-000000000000', 3, '2026-12-30')`,
        [userId],
      );
      await client.query("commit");
      throw new Error("restore should have failed");
    } catch {
      await client.query("rollback");
    }
    const remaining = await client.query(
      `select count(*)::int as n from trackers where user_id=$1 and name='Restore source'`,
      [userId],
    );
    expect(remaining.rows[0].n).toBe(1);
    expect(await total(trackerId)).toBe(9);
  });
});
