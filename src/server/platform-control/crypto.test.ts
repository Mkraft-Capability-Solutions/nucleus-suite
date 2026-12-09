import { describe, expect, it } from "vitest";
import { base32Encode, decryptSecret, emailHmac, encryptSecret, hashPassword, otpauthUri, totpAt, totpStep, verifyPassword, verifyTotp } from "./crypto";

const env = { PLATFORM_IDENTITY_PEPPER: "p".repeat(40), PLATFORM_SECRET_ENCRYPTION_KEY: "ab".repeat(32) } as unknown as NodeJS.ProcessEnv;
const fast = { logN: 10, r: 8, p: 1, keyLength: 64, saltLength: 16 } as const;

describe("platform crypto", () => {
  it("email HMAC is normalised, keyed and 32 bytes; it fails without the pepper", () => {
    expect(emailHmac(" Ops@Example.TEST ", env).equals(emailHmac("ops@example.test", env))).toBe(true);
    expect(emailHmac("ops@example.test", env)).toHaveLength(32);
    expect(emailHmac("ops@example.test", { ...env, PLATFORM_IDENTITY_PEPPER: "q".repeat(40) }).equals(emailHmac("ops@example.test", env))).toBe(false);
    expect(() => emailHmac("a@b.c", {} as NodeJS.ProcessEnv)).toThrow(/PLATFORM_IDENTITY_PEPPER/);
  });
  it("scrypt hashes verify and reject wrong passwords", async () => {
    const stored = await hashPassword("correct horse battery staple", fast);
    expect(stored.startsWith("scrypt$10$8$1$")).toBe(true);
    await expect(verifyPassword("correct horse battery staple", stored)).resolves.toBe(true);
    await expect(verifyPassword("wrong", stored)).resolves.toBe(false);
    await expect(verifyPassword("x", "plain")).resolves.toBe(false);
  });
  it("TOTP secret round-trips through AES-GCM and tampering fails", () => {
    const secret = Buffer.from("12345678901234567890");
    const sealed = encryptSecret(secret, env);
    expect(decryptSecret(sealed, env).equals(secret)).toBe(true);
    sealed[sealed.length - 1] ^= 1;
    expect(() => decryptSecret(sealed, env)).toThrow();
  });
  it("matches the RFC 6238 SHA-1 test vector and refuses replays", () => {
    const secret = Buffer.from("12345678901234567890");
    expect(totpAt(secret, totpStep(59_000), 8)).toBe("94287082");
    const now = 1_111_111_109_000;
    const code = totpAt(secret, totpStep(now));
    const step = verifyTotp(secret, code, now, 0);
    expect(step).toBe(totpStep(now));
    expect(verifyTotp(secret, code, now, step ?? 0)).toBeNull();
    expect(verifyTotp(secret, "abc123", now, 0)).toBeNull();
  });
  it("otpauth URI carries the base32 secret and a generic label", () => {
    const secret = Buffer.from("12345678901234567890");
    expect(base32Encode(secret)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(otpauthUri(secret, "Nucleus Platform", "platform-admin")).toContain("secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });
});
