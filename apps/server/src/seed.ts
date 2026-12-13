// Create the local demo organisation and print machine access tokens for it:
// the simulator feed and one field unit. Tokens are shown once; only their
// hashes are stored. People sign in instead: npm run user:create.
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
console.log(
  "\nThese tokens are for machines. To sign in to the console, create an account:\n" +
    '  npm run user:create -- --email you@example.com --name "Your Name" --role admin',
);
await db.end();
