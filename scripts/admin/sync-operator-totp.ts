/**
 * One-off after migration 0057 on a database whose break-glass account was created before it: copies the operator's
 * authenticator secret (decrypted with PLATFORM_SECRET_ENCRYPTION_KEY) into platform.operator_totp, the definer-only
 * table the database verifies codes against. Idempotent; never prints the secret.
 *
 *   npx tsx scripts/admin/sync-operator-totp.ts        (needs MIGRATION_DATABASE_URL, owner role)
 */
import { decryptSecret } from "../../src/server/platform-control/crypto";
import { confirmTarget, migrationUrl, openPool } from "../setup/shared";

async function main(): Promise<void> {
  const url = migrationUrl();
  await confirmTarget(url, "Copy the break-glass authenticator secret into platform.operator_totp");
  const pool = openPool(url, false, 1);
  try {
    const rows = (await pool.query<{ id: string; enc: Buffer; step: string }>("select id, totp_secret_enc enc, totp_last_step step from platform.operators")).rows;
    let copied = 0;
    for (const row of rows) {
      const secret = decryptSecret(row.enc);
      const result = await pool.query(
        "insert into platform.operator_totp (operator_id, secret, last_step) values ($1, $2, $3) on conflict (operator_id) do nothing",
        [row.id, secret, Number(row.step)],
      );
      copied += result.rowCount ?? 0;
    }
    console.info(JSON.stringify({ operators: rows.length, copied }));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The command failed.";
  console.error(message);
  process.exit(1);
});
