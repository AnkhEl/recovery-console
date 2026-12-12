import pg from "pg";

export type Database = pg.Pool;

export const createDatabase = (connectionString: string): Database =>
  new pg.Pool({ connectionString, max: 10 });

/** Run `work` in one transaction, rolling back if it throws. */
export async function transaction<T>(
  db: Database,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
