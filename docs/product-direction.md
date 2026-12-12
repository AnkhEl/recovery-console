# Recovery Console — product direction

## Context

Recovery Console is meant to be a **product**: a live incident-coordination platform that
helps anyone responding to a fleeing vehicle locate it and apprehend it. That includes
tracking companies, recovery and security firms, insurers, fleets, and police and public
safety. Cartrack is one prospective client, not the product's owner. The repo is a strong
single-scenario simulator (Sandton, 3 units, 3 minutes, synthetic data). It has no backend,
sign-in, live feeds, field app or audit trail. This document sets the product direction
and the build phases.

Decided 2026-12-12: the launch job is **live incident coordination**. A **field app is
required**. The developer works solo and the stack is open. Deployment, data sources,
market strategy and the simulator's role were left to my recommendation, given below.

## Recommendations

### 1. Data sources (each one tagged with source, device and receipt times, and confidence)

Generalise today's rule (confirmed report ≠ estimate ≠ sighting ≠ operator action) into
one **evidence model** that every source feeds:

- **Launch:**
  - Tracker GPS through per-vendor adapters, so no product depends on one vendor.
  - The field app: unit positions, status, acknowledgements and sightings.
  - Operator-entered reports: calls from the victim, the public or police.
- **Next:**
  - ANPR/LPR number-plate camera hits. South Africa has city camera networks with plate
    recognition; access requires partnerships and must be verified.
  - Live traffic and routing from a provider.
- **Later:**
  - Air support (helicopter or drone) positions.
  - Stolen-vehicle circulation databases. Access is restricted; this needs a partnership.
- **Excluded:** social-media or crowd tips as automated inputs. They are unreliable and
  carry legal risk; an operator can enter them manually.

### 2. Market: build for South Africa first, designed so other countries are easy to add

Don't build multi-country features before there is a customer abroad. Avoid anything that
blocks them later:

- Regions, map, routing and tile providers as per-tenant configuration (no hard-coded
  Sandton).
- Times stored in UTC with time-zone-aware display.
- Text ready for translation.
- Data hosted in the region where it must stay. That's South Africa for POPIA (the South
  African data-protection law).

### 3. Demo and pilot don't compete

The single decision that allows both is to **make the simulator just another data feed**
behind the same ingestion interface a real tracker uses.

- The **demo** is the real product running on the simulated feed.
- The **pilot** is the same product with a client's tracker adapter plugged in.

The pilot then adds costs the demo doesn't have:

- Sign-in and roles.
- Audit trail.
- Separate data per client.
- POPIA compliance and data-processing agreements.
- Uptime.
- A contracted map provider.

### 4. Stack: TypeScript end to end

Working solo, one language matters more than anything else. Choosing Laravel would mean
rewriting the pure TypeScript domain logic in PHP or keeping two copies. The same logic
includes coordination, coverage, the proposal and the time rules.

- **Shared domain package:** the evidence types, time rules, coverage and the proposal,
  used by the server, web and mobile.
- **Server:** Node (Fastify) with PostgreSQL/PostGIS, WebSockets for live updates, and a
  job queue.
- **Web console:** the current React and Cesium app, connected to the server.
- **Field app:** React Native (Expo), with background location, orders with
  acknowledgement, sighting reports and offline tolerance.
- **Routing:** self-hosted OSRM or Valhalla on OSM data, replacing the frozen graph for
  live use.
- **Hosting:** an AWS or Azure region in South Africa. Design for multiple clients, with
  the option of a dedicated install for police later.

### 5. Simulator role: keep both uses, and pause its research

- **Product:** a feed adapter for demo, training and sandbox clients.
- **Research:** an offline harness that tests decision support before any of it ships.

Pause new simulator versions and preregistered studies until live mode exists. Most recent
effort went there.

### 6. Responsibilities that come with this domain

Operators make the decisions, and the product can't encourage dangerous pursuit. It needs:

- An unalterable audit log, kept as an evidence chain.
- Role-based access.
- POPIA compliance.
- Security-industry (PSiRA) and police partnership rules where relevant.

## Phased roadmap

- **Phase 0, reframe and restructure:**
  - Update `AGENTS.md` and the README to the product framing. Lift the ban on dispatch
    messaging; keep the honesty rules.
  - Convert to a monorepo with `packages/domain`, `packages/simulator`, `apps/web`,
    `apps/server` and `apps/field`.
  - Move the pure modules into `domain` and `simulator`: `src/coordination.ts`,
    `model.ts`, `operatorPlan.ts`, `coordinatedProposal.ts`, `teamCoverage.ts`,
    `sightLines.ts` and `ranking.ts`.
  - Do the earlier refactors (split `App.tsx` and `CesiumMap.tsx`, union types for
    estimates).
- **Phase 1, live mode on the simulated feed (demo-ready):**
  - Ingestion API and evidence store.
  - Incident lifecycle.
  - WebSocket push to the console.
  - Sign-in and roles.
  - Audit log.
  - Orders saved on the server.
- **Phase 2, field app MVP:**
  - Unit location.
  - Receive and acknowledge orders.
  - Report status and sightings.
  - Simulator units and real app units mixed in one incident.
- **Phase 3, pilot readiness:**
  - First client's tracker adapter.
  - Multi-client separation.
  - South Africa hosting and POPIA.
  - Contracted map and routing.
  - Monitoring.
- **Phase 4:**
  - ANPR integration.
  - Richer decision support, evaluated in the simulator harness before shipping.

## Verification

- Phase 0: `npm run check` and the existing 47 tests pass after the move into packages, and
  the web app behaves the same in the browser.
- Phase 1 onwards: an end-to-end test where the simulator feed goes through the server, the
  console updates live, and an operator order is written to the audit log.
