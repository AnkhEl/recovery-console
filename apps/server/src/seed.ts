// Create the local demo organisation and print access tokens for it.
// Tokens are shown once; only their hashes are stored.
import { config } from "./config";
import { createDatabase } from "./db";
import { issueToken } from "./auth";
import { migrate } from "./migrate";

const db = createDatabase(config.databaseUrl);
await migrate(db);
await db.query(
  `INSERT INTO organisations (id, name) VALUES ('demo', 'Demo organisation (simulated data)')
   ON CONFLICT (id) DO NOTHING`,
);
const tokens = {
  operator: await issueToken(
    db,
    "demo",
    { kind: "operator", id: "op-demo", name: "Demo operator" },
    "console",
  ),
  simulator: await issueToken(
    db,
    "demo",
    { kind: "system", id: "simulator" },
    "simulator",
  ),
  unit01: await issueToken(
    db,
    "demo",
    { kind: "unit", id: "unit-1" },
    "field-app",
  ),
};
console.log(JSON.stringify(tokens, null, 2));
await db.end();
