#!/usr/bin/env node
// Create isolated synthetic recovery accounts for local browser validation.
// Writes credentials only to gitignored .local storage. Does not print secrets.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import {
  LOCAL_DB,
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  loadLocalSecrets,
  localDatabaseUrl,
  writeDevelopmentEnv,
} from "./lib/local-db.mjs";

const OUT = path.join(process.cwd(), ".local", "phase4-browser.json");

async function upsertUser(client, username, password, firstName) {
  const existing = await client.query(
    `select id from users where username_normalized = $1 limit 1`,
    [username],
  );
  const hash = await bcrypt.hash(password, 12);
  if (existing.rowCount) {
    await client.query(`update users set password_hash = $2, first_name = $3 where id = $1`, [
      existing.rows[0].id,
      hash,
      firstName,
    ]);
    return String(existing.rows[0].id);
  }
  const inserted = await client.query(
    `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
     values ($1, $1, $2, '{"theme":"system"}'::jsonb, $3, 'prefer_not_to_say')
     returning id`,
    [username, hash, firstName],
  );
  return String(inserted.rows[0].id);
}

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "setup-phase4-browser-accounts");
  const ownerPassword = crypto.randomBytes(9).toString("base64url");
  const userPassword = crypto.randomBytes(9).toString("base64url");
  const nextPassword = crypto.randomBytes(9).toString("base64url");
  const client = await connectLocal();
  try {
    const ownerId = await upsertUser(client, "recowner", ownerPassword, "Owner");
    const userId = await upsertUser(client, "recuser", userPassword, "Member");
    await client.query(`delete from owner_mfa where user_id = $1`, [ownerId]);
    await client.query(`delete from owner_emergency_codes where user_id = $1`, [ownerId]);
    await client.query(`delete from account_recovery_requests where user_id = $1`, [userId]);
    const secrets = loadLocalSecrets();
    secrets.ownerUserId = ownerId;
    fs.writeFileSync(LOCAL_DB.secretsFile, JSON.stringify(secrets, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    writeDevelopmentEnv(secrets);
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(
      OUT,
      JSON.stringify(
        {
          ownerUsername: "recowner",
          userUsername: "recuser",
          ownerPassword,
          userPassword,
          nextPassword,
          ownerId,
          userId,
        },
        null,
        2,
      ),
      { encoding: "utf8", mode: 0o600 },
    );
    console.log("Synthetic recovery accounts are ready for local browser validation.");
    console.log("Credentials were written to gitignored local storage.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
