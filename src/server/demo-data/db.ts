/** The minimal SQL surface the engine needs; satisfied by a `pg` PoolClient. */
export type DbResult<T> = { rows: T[]; rowCount: number | null };
export interface Db {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<DbResult<T>>;
}

export const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Runs a statement; with DEMO_DATA_DEBUG set, a failing statement's SQL text (never its values) is logged. */
async function run<T>(db: Db, text: string, values: unknown[]): Promise<DbResult<T>> {
  try {
    return await db.query<T>(text, values);
  } catch (error) {
    if (process.env.DEMO_DATA_DEBUG) console.error(`[demo-data] failing SQL: ${text.replace(/\s+/g, " ").trim().slice(0, 600)}`);
    throw error;
  }
}

export async function rows<T>(db: Db, text: string, values: unknown[] = []): Promise<T[]> {
  return (await run<T>(db, text, values)).rows;
}
export async function one<T>(db: Db, text: string, values: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, text, values))[0];
}
export async function exec(db: Db, text: string, values: unknown[] = []): Promise<number> {
  return (await run(db, text, values)).rowCount ?? 0;
}

/** Runs `work` under a savepoint; a failure rolls back only that work and is returned. */
export async function savepoint<T>(db: Db, name: string, work: () => Promise<T>): Promise<{ value?: T; error?: Error }> {
  await db.query(`savepoint ${name}`);
  try {
    const value = await work();
    await db.query(`release savepoint ${name}`);
    return { value };
  } catch (error) {
    await db.query(`rollback to savepoint ${name}`);
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
}
