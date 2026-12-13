// Register a unit (a response vehicle or team) for an organisation, so
// operators can add it to incidents and crews can start shifts on it.
//
//   npm run unit:create -- --name "Unit 04" [--org demo]
import { parseArgs } from "node:util";
import { config } from "../config";
import { createDatabase } from "../db";
import { migrate } from "../migrate";
import { createUnit } from "../units";

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    org: { type: "string", default: "demo" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const name = values.name?.trim();
if (!name || name.length > 100)
  fail('Usage: npm run unit:create -- --name "Unit 04" [--org demo]');

const db = createDatabase(config.databaseUrl);
try {
  await migrate(db);
  const org = await db.query("SELECT name FROM organisations WHERE id = $1", [
    values.org,
  ]);
  if (!org.rowCount)
    fail(
      `Organisation "${values.org}" does not exist. Run the seed command first (npm run seed).`,
    );
  await createUnit(db, values.org, name);
  console.log(`Registered ${name} in ${org.rows[0].name}.`);
} catch (error) {
  if ((error as { code?: string }).code === "23505")
    fail(`${values.org} already has a unit called ${name}.`);
  throw error;
} finally {
  await db.end();
}
