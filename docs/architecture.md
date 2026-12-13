# Architecture: live incident coordination

Status: Phase 1 design (2026-12-12). See [product direction](product-direction.md) for why.

## The incident event log

Every incident is an **append-only, ordered list of events**. Nothing is
edited or deleted; corrections are new events. Everything the operator sees is
a pure **projection** of the events the server had received by the display time.

```
tracker adapters ─┐
simulator feed ───┼─► ingestion API ─► validate ─► append event ─► incident log (PostgreSQL)
field app ────────┤                                   │
console actions ──┘                                   └─► live stream (WebSocket) ─► console / field app
                                                                                   └─► projectIncident(events, displayTime)
```

This one decision gives the product:

- **Audit trail:** who reported or decided what, and when the system knew it.
- **Replay and after-action review** of real incidents: project the same log at
  any earlier display time. The simulator's replay becomes a special case.
- **One place to enforce the honesty rules** (see AGENTS.md).

### Times

| Field                    | Meaning                                 | Set by                |
| ------------------------ | --------------------------------------- | --------------------- |
| `deviceTimestamp`        | When a device produced a report         | The device or adapter |
| `serverReceiptTimestamp` | When our ingestion API received it      | The server only       |
| `recordedAt`             | When the event was appended to the log  | The server only       |
| `observedAt`             | When a person saw something (sightings) | The reporter          |
| display time             | The moment the operator is viewing      | The console           |

A projection at display time T includes only events **received by T**, so a
replay shows exactly what the operator could have known then. Report age is
`T − deviceTimestamp`. One time is never substituted for another.

### Event types (v1)

| Type                                     | Payload (besides common fields)                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `incident.opened`                        | target vehicle description                                                                             |
| `incident.closed`                        | reason                                                                                                 |
| `vehicle.device_report`                  | confirmed device report (position, accuracy, heading, speed, device and receipt times)                 |
| `unit.joined`                            | unit id and name                                                                                       |
| `unit.device_report`                     | the unit's confirmed device report                                                                     |
| `order.issued`                           | order id, unit, objective (named place and coordinates)                                                |
| `order.acknowledged` / `order.cancelled` | order id                                                                                               |
| `sighting.reported`                      | reporter, observed time, approximate place with uncertainty, road corridor; never a vehicle GPS report |
| `note.added`                             | operator note                                                                                          |

Common fields: `eventId`, `incidentId`, `organisationId`, `sequence` (per
incident, assigned by the server), `recordedAt`, `actor` (device, operator,
unit or system) and `source` (which adapter or client produced it).

Estimates are **calculated in projections, never stored as reports**.

### Projection rules

- The vehicle marker is the latest confirmed device report received by T.
- Signal is **lost** when that report is older than the incident's expected
  report interval multiplied by a tolerance. The marker stays put and ages.
- Trail segments join consecutive reports only when the gap between them is
  within that tolerance. A gap starts a new segment; nothing is drawn across it.
- Orders move issued → acknowledged, or → cancelled. A unit has at most one
  active order; a new order replaces it.
- Only the unit an order is addressed to may acknowledge it, or the system feed
  that registered that unit (the simulator acknowledges for its simulated
  crews). The log records which one did. The server rejects acknowledging an
  order that does not exist, was replaced or cancelled, or is already
  acknowledged.
- Sightings appear only once received, with their observed and received times.

## Components

- `packages/core/src/incident/`: event types, validation, projection. Pure,
  shared by server, console and field app.
- `packages/core/src/routing/roadNetwork.ts`: directed road network (one-way
  streets are edges in one direction), placing a report on the road it
  travels, and fastest legal travel times. Pure.
- `packages/core/src/interception/plan.ts`: coordinated interception plan
  from an `IncidentView` (see product direction, section 7). Pure and
  deterministic for the same inputs; its output is an estimate, never a report.
- `apps/server`: Fastify, PostgreSQL + PostGIS, WebSocket stream,
  authentication, one organisation per client with data kept separate.

## Authentication

- **People sign in** with email and password (`POST /v1/session`). Passwords
  are hashed with scrypt (N=2^15, r=8, p=3); a failed sign-in takes the same
  time whether or not the account exists. Ten failures per address or email
  within 15 minutes are refused (429).
- **Sessions** are random 32-byte values in an `HttpOnly`, `SameSite=Strict`
  cookie (`Secure` in production), stored only as SHA-256 hashes, valid for
  one 12-hour shift. Signing out revokes the session on the server.
- A signed-in request that changes something, or opens the stream, must come
  from the console's own page (its `Origin`, when sent, must match the host).
- **Roles**: operator (run incidents, issue orders), supervisor (also close
  incidents), admin (also manage users). Events record the signed-in person
  as the actor, so the log shows who did what.
- **Access tokens are for machines only** (feeds, adapters, field devices),
  sent as `Authorization: Bearer`. Operator tokens issued before sign-in
  existed were revoked by migration 002.
- **Crew** (role `crew`) sign in on the field app only (`POST
/v1/field/session`), which returns a bearer session token (`rcs_…`)
  instead of a cookie; console roles cannot sign in there and crew cannot
  sign in on the console. Until a crew member starts a shift
  (`PUT /v1/field/shift`) they can only list units and manage their session.
  Signing out ends the shift. The field app's browser preview may call the
  API cross-origin with bearer tokens only (`FIELD_APP_ORIGINS`).
- Accounts are created with `npm run user:create`, and units with
  `npm run unit:create`, until an admin screen exists.
  Later: company single sign-on (OIDC/SAML) and a second sign-in factor.
- Adapters: one module per tracker vendor, each converting vendor messages to
  `vehicle.device_report` events. The simulator is the first adapter.
- `apps/web`: live mode subscribes to an incident; training mode keeps the
  current simulator replay.
- `apps/field`: the crew app (React Native, Expo). Crew members have their
  own accounts (role `crew`) and sign in with a bearer session token kept in
  the phone's secure storage. Each shift they choose the unit they are
  working with; the shift is recorded (`unit_shifts`) and can change at any
  time. Their events carry an actor of kind `crew` naming the person and the
  unit. Crew may only report their unit's position, acknowledge their unit's
  orders and report sightings, on incidents their unit has joined; operators
  add registered units (`units`) to incidents. The app stays in this
  repository for now and will move to its own repository later. To keep
  that move simple it uses shared code only through `@recovery-console/core`
  (enforced by lint), and the server only through its API. Splitting means
  publishing core as a versioned package, moving the folder with its
  history, and giving it its own CI.
