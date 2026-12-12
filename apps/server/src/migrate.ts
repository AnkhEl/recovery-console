// Apply migrations/*.sql in name order, each once, each in a transaction.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "./config";
import { createDatabase, transaction, type Database } from "./db";

const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

export async function migrate(db: Database): Promise<string[]> {
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const applied = new Set(
    (
      await db.query<{ name: string }>("SELECT name FROM schema_migrations")
    ).rows.map((row) => row.name),
  );
  const pending = readdirSync(directory)
    .filter((name) => name.endsWith(".sql") && !applied.has(name))
    .sort();
  for (const name of pending)
    await transaction(db, async (client) => {
      await client.query(readFileSync(directory + name, "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
        name,
      ]);
    });
  return pending;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = createDatabase(config.databaseUrl);
  const applied = await migrate(db);
  console.log(
    applied.length ? `Applied ${applied.join(", ")}` : "Database is up to date",
  );
  await db.end();
}
