// People and their console sessions. Passwords are hashed with scrypt; session
// cookies are random and only their SHA-256 hash is stored.
import { randomBytes, randomUUID } from "node:crypto";
import type {
  Role,
  SessionUser,
} from "@recovery-console/core/incident/schemas";
import type { Database } from "./db";
import { hashToken } from "./auth";
import {
  DUMMY_HASH,
  hashPassword,
  MIN_PASSWORD_LENGTH,
  verifyPassword,
} from "./passwords";

/** A session lasts one shift; sign in again after it. */
export const SESSION_HOURS = 12;

export class WeakPasswordError extends Error {}

export async function createUser(
  db: Database,
  user: {
    organisationId: string;
    email: string;
    name: string;
    role: Role;
    password: string;
  },
): Promise<string> {
  if (user.password.length < MIN_PASSWORD_LENGTH)
    throw new WeakPasswordError(
      `Passwords need at least ${MIN_PASSWORD_LENGTH} characters`,
    );
  const id = `usr_${randomUUID()}`;
  await db.query(
    `INSERT INTO users (id, organisation_id, email, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      user.organisationId,
      user.email.trim().toLowerCase(),
      user.name.trim(),
      user.role,
      await hashPassword(user.password),
    ],
  );
  return id;
}

type UserRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  organisation_id: string;
  organisation_name: string;
};
const toSessionUser = (row: UserRow): SessionUser => ({
  userId: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  organisationId: row.organisation_id,
  organisationName: row.organisation_name,
});

/** Check an email and password; returns the user, or null. Always hashes, so
 * an unknown email takes as long as a wrong password. */
export async function checkCredentials(
  db: Database,
  email: string,
  password: string,
): Promise<SessionUser | null> {
  const { rows } = await db.query<UserRow & { password_hash: string }>(
    `SELECT u.id, u.name, u.email, u.role, u.organisation_id, u.password_hash,
            o.name AS organisation_name
       FROM users u JOIN organisations o ON o.id = u.organisation_id
      WHERE u.email = $1 AND u.disabled_at IS NULL`,
    [email],
  );
  const row = rows[0];
  const valid = await verifyPassword(
    password,
    row?.password_hash ?? DUMMY_HASH,
  );
  return row && valid ? toSessionUser(row) : null;
}

export async function startSession(db: Database, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(hours => $3))`,
    [hashToken(token), userId, SESSION_HOURS],
  );
  return token;
}

export async function sessionUser(
  db: Database,
  token: string,
): Promise<SessionUser | null> {
  const { rows } = await db.query<UserRow>(
    `SELECT u.id, u.name, u.email, u.role, u.organisation_id,
            o.name AS organisation_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN organisations o ON o.id = u.organisation_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL
        AND s.expires_at > now() AND u.disabled_at IS NULL`,
    [hashToken(token)],
  );
  return rows[0] ? toSessionUser(rows[0]) : null;
}

export async function endSession(db: Database, token: string) {
  await db.query(
    "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
    [hashToken(token)],
  );
}
