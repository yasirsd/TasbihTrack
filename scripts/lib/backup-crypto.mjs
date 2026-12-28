import crypto from "node:crypto";
import fs from "node:fs";

const MAGIC = Buffer.from("1011BK1");
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

/**
 * Derive an AES-256-GCM key with scrypt.
 *
 * @param {string} passphrase
 * @param {Buffer} salt
 */
export function deriveBackupKey(passphrase, salt) {
  if (!passphrase || passphrase.length < 12) {
    throw new Error("Backup passphrase must be at least 12 characters.");
  }
  return crypto.scryptSync(passphrase, salt, KEY_LEN, { N: 16384, r: 8, p: 1 });
}

/**
 * Encrypt a file. Archive layout:
 * MAGIC(7) | salt(16) | iv(12) | tag(16) | ciphertext
 *
 * @param {string} plaintextPath
 * @param {string} encryptedPath
 * @param {string} passphrase
 */
export function encryptFile(plaintextPath, encryptedPath, passphrase) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveBackupKey(passphrase, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const input = fs.readFileSync(plaintextPath);
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(
    encryptedPath,
    Buffer.concat([MAGIC, salt, iv, tag, ciphertext]),
  );
}

/**
 * Decrypt and authenticate an archive. Throws if the passphrase is wrong or
 * the file was truncated / tampered with.
 *
 * @param {string} encryptedPath
 * @param {string} passphrase
 * @returns {Buffer}
 */
export function decryptFile(encryptedPath, passphrase) {
  const blob = fs.readFileSync(encryptedPath);
  if (blob.length < MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN + 1) {
    throw new Error("Encrypted backup is truncated.");
  }
  const magic = blob.subarray(0, MAGIC.length);
  if (!magic.equals(MAGIC)) {
    throw new Error("Encrypted backup header is not a 1011 Tracker archive.");
  }
  let offset = MAGIC.length;
  const salt = blob.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = blob.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = blob.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = blob.subarray(offset);
  const key = deriveBackupKey(passphrase, salt);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    const message = err?.message ?? String(err);
    if (/unsupported state|unable to authenticate data|bad decrypt/i.test(message)) {
      throw new Error(
        "Archive authentication failed. The passphrase did not unlock this archive, or the archive is damaged.",
      );
    }
    throw err;
  }
}

/**
 * Integrity check: decrypt and confirm the archive authenticates.
 *
 * @param {string} encryptedPath
 * @param {string} passphrase
 */
export function verifyEncryptedArchive(encryptedPath, passphrase) {
  const plaintext = decryptFile(encryptedPath, passphrase);
  if (plaintext.length === 0) {
    throw new Error("Decrypted backup is empty.");
  }
  return { bytes: plaintext.length };
}
