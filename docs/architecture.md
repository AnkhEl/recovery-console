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
- `apps/server` (next): Fastify, PostgreSQL + PostGIS, WebSocket stream,
  authentication, one organisation per client with data kept separate.
- Adapters: one module per tracker vendor, each converting vendor messages to
  `vehicle.device_report` events. The simulator is the first adapter.
- `apps/web`: live mode subscribes to an incident; training mode keeps the
  current simulator replay.
- `apps/field` (Phase 2): unit app for orders, acknowledgements and sightings.
