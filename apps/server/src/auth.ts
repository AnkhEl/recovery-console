import { createHash, randomBytes } from "node:crypto";
import type { Actor } from "@recovery-console/core/incident/events";
import type { Role } from "@recovery-console/core/incident/schemas";
import type { Database } from "./db";

/**
 * Who is calling: their organisation, identity, and which client they use.
 * People (signed in with a session) have a role; machines (tokens) do not.
 */
export type Caller = {
  organisationId: string;
  actor: Actor;
  source: string;
  role?: Role;
};

/** Kinds of actor that may hold an access token. People sign in instead. */
export const MACHINE_ACTORS: readonly Actor["kind"][] = [
  "system",
  "unit",
  "device",
];

export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const newToken = () => `rc_${randomBytes(24).toString("base64url")}`;

/** Resolve a machine access token to its caller, or null if unknown or revoked. */
export async function authenticate(
  db: Database,
  token: string | undefined,
): Promise<Caller | null> {
  if (!token) return null;
  const { rows } = await db.query<{
    organisation_id: string;
    actor: Actor;
    source: string;
  }>(
    `SELECT organisation_id, actor, source FROM access_tokens
      WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(token)],
  );
  const row = rows[0];
  return row && MACHINE_ACTORS.includes(row.actor.kind)
    ? {
        organisationId: row.organisation_id,
        actor: row.actor,
        source: row.source,
      }
    : null;
}

/** Create a token for a machine actor in an organisation; returns the plain token once. */
export async function issueToken(
  db: Database,
  organisationId: string,
  actor: Actor,
  source: string,
): Promise<string> {
  if (!MACHINE_ACTORS.includes(actor.kind))
    throw new Error("Access tokens are for machines; people sign in");
  const token = newToken();
  await db.query(
    `INSERT INTO access_tokens (token_hash, organisation_id, actor, source)
     VALUES ($1, $2, $3, $4)`,
    [hashToken(token), organisationId, actor, source],
  );
  return token;
}
