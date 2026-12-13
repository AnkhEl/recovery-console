// Create a person who can sign in: operators, supervisors and admins on the
// console; crew on the field app.
//
//   npm run user:create -- --email you@example.com --name "Your Name" --role admin
//
// Asks for the password twice without showing it (it is never passed on the
// command line, so it stays out of shell history).
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { ROLES, type Role } from "@recovery-console/core/incident/schemas";
import { config } from "../config";
import { createDatabase } from "../db";
import { migrate } from "../migrate";
import { MIN_PASSWORD_LENGTH } from "../passwords";
import { createUser, WeakPasswordError } from "../users";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "operator" },
    org: { type: "string", default: "demo" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!values.email || !values.name)
  fail(
    'Usage: npm run user:create -- --email you@example.com --name "Your Name" [--role operator|supervisor|admin|crew] [--org demo]',
  );
if (!ROLES.includes(values.role as Role))
  fail(`--role must be one of: ${ROLES.join(", ")}`);

/** Piped input (not a terminal): read all lines once, answer in order. */
async function readPiped() {
  let text = "";
  for await (const chunk of process.stdin) text += String(chunk);
  return text.split(/\r?\n/);
}
const pipedLines = process.stdin.isTTY ? null : await readPiped();

/** Read a line without echoing it on a terminal. */
function askHidden(question: string): Promise<string> {
  if (pipedLines) return Promise.resolve(pipedLines.shift() ?? "");
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    // Show the question, hide what is typed.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput =
      (text) => {
        if (text.includes(question)) process.stdout.write(question);
      };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const password = await askHidden(
  MIN_PASSWORD_LENGTH > 1
    ? `Password for ${values.email} (at least ${MIN_PASSWORD_LENGTH} characters): `
    : `Password for ${values.email}: `,
);
if ((await askHidden("Type it again: ")) !== password)
  fail("The passwords did not match. Nothing was created.");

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
  await createUser(db, {
    organisationId: values.org,
    email: values.email,
    name: values.name,
    role: values.role as Role,
    password,
  });
  console.log(
    `Created ${values.role} ${values.name} <${values.email.toLowerCase()}> in ${org.rows[0].name}. ${
      values.role === "crew"
        ? "Sign in on the field app."
        : "Sign in at http://localhost:5173/live"
    }`,
  );
} catch (error) {
  if (error instanceof WeakPasswordError) fail(error.message);
  if ((error as { code?: string }).code === "23505")
    fail(`An account for ${values.email} already exists.`);
  throw error;
} finally {
  await db.end();
}
