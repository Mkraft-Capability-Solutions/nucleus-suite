import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

/**
 * Control-plane credential primitives (ADR NEW_0015). Standard algorithms only: HMAC-SHA256 for the email
 * identifier, scrypt for the password, AES-256-GCM for the TOTP secret, RFC 6238 TOTP. Security comes from the
 * two server secrets and the hashes, not from hidden code. Shared by the server and the CLI, so no "server-only".
 *
 * Secrets (env var names; values live only in the deployment's secret store):
 *   PLATFORM_IDENTITY_PEPPER       at least 32 characters, keys the email HMAC
 *   PLATFORM_SECRET_ENCRYPTION_KEY 64 hex characters, encrypts the TOTP secret
 */

export class PlatformSecretsMissing extends Error {
  constructor(name: string) {
    super(`${name} is not configured.`);
    this.name = "PlatformSecretsMissing";
  }
}

export type ScryptParams = { logN: number; r: number; p: number; keyLength: number; saltLength: number };
export const SCRYPT_PARAMS: Readonly<ScryptParams> = { logN: 17, r: 8, p: 1, keyLength: 64, saltLength: 16 };
export const TOTP_PARAMS = { digits: 6, periodSeconds: 30, window: 1, secretBytes: 20 } as const;
export const PASSWORD_MIN_LENGTH = 12;
const TOTP_CONTEXT = "platform.operators.totp_secret.v1";

function pepper(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.PLATFORM_IDENTITY_PEPPER;
  if (!value || value.length < 32) throw new PlatformSecretsMissing("PLATFORM_IDENTITY_PEPPER");
  return Buffer.from(value, "utf8");
}

function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.PLATFORM_SECRET_ENCRYPTION_KEY;
  if (!value || !/^[a-f\d]{64}$/i.test(value)) throw new PlatformSecretsMissing("PLATFORM_SECRET_ENCRYPTION_KEY");
  return Buffer.from(value, "hex");
}

/** Lower-cased, trimmed, NFKC email: the only form ever hashed. */
export const normaliseEmail = (email: string) => email.normalize("NFKC").trim().toLowerCase();

export function emailHmac(email: string, env?: NodeJS.ProcessEnv): Buffer {
  return createHmac("sha256", pepper(env)).update(normaliseEmail(email), "utf8").digest();
}

/** Opaque per-client key for rate limiting (no raw IP stored). */
export function clientHash(clientId: string, env?: NodeJS.ProcessEnv): Buffer {
  return createHmac("sha256", pepper(env)).update(`client:${clientId}`, "utf8").digest();
}

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest();

function scrypt(password: string, salt: Buffer, logN: number, r: number, p: number, keyLength: number): Promise<Buffer> {
  const N = 2 ** logN;
  return new Promise((resolve, reject) => {
    scryptCallback(password.normalize("NFKC"), salt, keyLength, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** `scrypt$logN$r$p$salt(b64)$hash(b64)` */
export async function hashPassword(password: string, params: Readonly<ScryptParams> = SCRYPT_PARAMS): Promise<string> {
  const salt = randomBytes(params.saltLength);
  const key = await scrypt(password, salt, params.logN, params.r, params.p, params.keyLength);
  return ["scrypt", params.logN, params.r, params.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), Number(logN), Number(r), Number(p), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** A precomputed hash verified when no account matches, so a miss costs the same time as a hit. */
let decoyHash: Promise<string> | null = null;
export const decoyPasswordHash = () => (decoyHash ??= hashPassword(randomBytes(24).toString("base64")));

export function encryptSecret(plain: Buffer, env?: NodeJS.ProcessEnv): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  cipher.setAAD(Buffer.from(TOTP_CONTEXT));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptSecret(payload: Uint8Array, env?: NodeJS.ProcessEnv): Buffer {
  const bytes = Buffer.from(payload);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(env), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(TOTP_CONTEXT));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

export const newTotpSecret = () => randomBytes(TOTP_PARAMS.secretBytes);

/** RFC 4226 HOTP over a 30-second RFC 6238 step. */
export function totpAt(secret: Buffer, step: number, digits: number = TOTP_PARAMS.digits): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return code.toString().padStart(digits, "0");
}

export const totpStep = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_PARAMS.periodSeconds);

/**
 * The matched step, or null. A step at or before `lastStep` is refused (no code is accepted twice).
 */
export function verifyTotp(secret: Buffer, code: string, nowMs: number, lastStep: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(nowMs);
  for (let delta = -TOTP_PARAMS.window; delta <= TOTP_PARAMS.window; delta += 1) {
    const step = current + delta;
    if (step <= lastStep) continue;
    const expected = Buffer.from(totpAt(secret, step));
    if (timingSafeEqual(expected, Buffer.from(code))) return step;
  }
  return null;
}

export function otpauthUri(secret: Buffer, issuer: string, account: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret: base32Encode(secret), issuer, algorithm: "SHA1", digits: String(TOTP_PARAMS.digits), period: String(TOTP_PARAMS.periodSeconds) });
  return `otpauth://totp/${label}?${params.toString()}`;
}
