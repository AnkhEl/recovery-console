-- Incident event log: one append-only, ordered list of events per incident.
-- See docs/architecture.md.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE organisations (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Bearer tokens for operators, units and adapters. Only a SHA-256 hash is
-- stored. Phase 1 stand-in until operator sign-in (OIDC) is added.
CREATE TABLE access_tokens (
  token_hash       text PRIMARY KEY,
  organisation_id  text NOT NULL REFERENCES organisations (id),
  -- {"kind": "operator" | "unit" | "device" | "system", "id": ..., "name"?: ...}
  actor            jsonb NOT NULL,
  source           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz
);

CREATE TABLE incidents (
  id               text PRIMARY KEY,
  organisation_id  text NOT NULL REFERENCES organisations (id),
  title            text NOT NULL,
  opened_at        timestamptz NOT NULL,
  closed_at        timestamptz,
  -- Highest sequence appended so far; locked while appending.
  last_sequence    integer NOT NULL DEFAULT 0
);
CREATE INDEX incidents_organisation ON incidents (organisation_id, opened_at DESC);

CREATE TABLE incident_events (
  incident_id      text NOT NULL REFERENCES incidents (id),
  sequence         integer NOT NULL,
  event_id         text NOT NULL UNIQUE,
  organisation_id  text NOT NULL REFERENCES organisations (id),
  type             text NOT NULL,
  recorded_at      timestamptz NOT NULL,
  -- When the system knew the event: server receipt for device reports,
  -- otherwise recorded_at. Projections at a display time filter on this.
  known_at         timestamptz NOT NULL,
  actor            jsonb NOT NULL,
  source           text NOT NULL,
  payload          jsonb NOT NULL,
  -- Point for device reports and sightings, for spatial queries.
  location         geography (Point, 4326),
  PRIMARY KEY (incident_id, sequence)
);
CREATE INDEX incident_events_known_at ON incident_events (incident_id, known_at);
CREATE INDEX incident_events_location ON incident_events USING gist (location);

-- The log is append-only: corrections are new events.
CREATE FUNCTION reject_incident_event_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'incident_events is append-only (% rejected)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER incident_events_append_only
  BEFORE UPDATE OR DELETE ON incident_events
  FOR EACH ROW EXECUTE FUNCTION reject_incident_event_change();
