// Registered units and crew shifts. A crew member's shift says which unit they
// act for; it is kept after it ends, for the audit trail.
import { randomUUID } from "node:crypto";
import type {
  RegisteredUnit,
  Shift,
} from "@recovery-console/core/incident/schemas";
import type { Database } from "./db";
import { hashToken } from "./auth";

export class UnknownUnitError extends Error {}

export async function createUnit(
  db: Database,
  organisationId: string,
  name: string,
): Promise<string> {
  const id = `unt_${randomUUID()}`;
  await db.query(
    "INSERT INTO units (id, organisation_id, name) VALUES ($1, $2, $3)",
    [id, organisationId, name.trim()],
  );
  return id;
}

export async function listUnits(
  db: Database,
  organisationId: string,
): Promise<RegisteredUnit[]> {
  const { rows } = await db.query<{ id: string; name: string }>(
    `SELECT id, name FROM units
      WHERE organisation_id = $1 AND disabled_at IS NULL ORDER BY name`,
    [organisationId],
  );
  return rows.map((row) => ({ unitId: row.id, name: row.name }));
}

/** An active unit of this organisation, or null. */
export async function findUnit(
  db: Database,
  organisationId: string,
  unitId: string,
): Promise<RegisteredUnit | null> {
  const { rows } = await db.query<{ id: string; name: string }>(
    `SELECT id, name FROM units
      WHERE id = $1 AND organisation_id = $2 AND disabled_at IS NULL`,
    [unitId, organisationId],
  );
  return rows[0] ? { unitId: rows[0].id, name: rows[0].name } : null;
}

/**
 * Start a shift on a unit for the person signed in with this session. Any
 * shift the session was already on ends first.
 */
export async function startShift(
  db: Database,
  session: string,
  user: { userId: string; organisationId: string },
  unitId: string,
): Promise<Shift> {
  const unit = await findUnit(db, user.organisationId, unitId);
  if (!unit) throw new UnknownUnitError("No such unit in your organisation");
  await endShift(db, session);
  const shiftId = `shf_${randomUUID()}`;
  const { rows } = await db.query<{ started_at: Date }>(
    `INSERT INTO unit_shifts (id, user_id, unit_id) VALUES ($1, $2, $3)
     RETURNING started_at`,
    [shiftId, user.userId, unit.unitId],
  );
  await db.query("UPDATE sessions SET shift_id = $1 WHERE token_hash = $2", [
    shiftId,
    hashToken(session),
  ]);
  return {
    shiftId,
    unitId: unit.unitId,
    unitName: unit.name,
    startedAt: rows[0].started_at.toISOString(),
  };
}

/** End the session's shift, if it has one. */
export async function endShift(db: Database, session: string) {
  await db.query(
    `UPDATE unit_shifts SET ended_at = now()
      WHERE ended_at IS NULL AND id =
        (SELECT shift_id FROM sessions WHERE token_hash = $1)`,
    [hashToken(session)],
  );
  await db.query("UPDATE sessions SET shift_id = NULL WHERE token_hash = $1", [
    hashToken(session),
  ]);
}
