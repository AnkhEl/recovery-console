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

Pursuit is part of the work: trained, authorised responders pursue under their own organisation's pursuit policy, and the product supports them. Operators and crews make the decisions, and the product reduces risk where it can instead of adding to it. It needs:

- An unalterable audit log, kept as an evidence chain.
- Role-based access.
- POPIA compliance.
- Security-industry (PSiRA) and police partnership rules where relevant.

### 7. Headline capability: coordinated interception

Seeing every unit on a map is not enough to sell the product. Its main value is
**helping all units work together to stop the vehicle**, the way the ghosts in
Pac-Man each take a different role to trap Pac-Man. One unit follows at a safe
distance or keeps watch, and the others get ahead of it and cover the routes it
can escape by, so the vehicle runs out of ways out.

For every unit the console recommends where to go and the best route to get
there. It takes into account:

- the vehicle's likely routes from its last confirmed report, with how likely
  each is;
- road rules: one-way streets, lanes, turn restrictions, road speeds;
- live traffic and each unit's estimated time of arrival;
- which escape routes are already covered, so units are spread out rather than
  all following the vehicle.

The recommendations update as new reports, sightings and acknowledgements
arrive.

How we build it, and how it stays safe:

- **Interception and containment alongside pursuit.** Units get ahead of the
  vehicle and close off its escape routes, so fewer units need to chase it
  directly. Pursuit is supported for trained crews under their organisation's
  pursuit policy, with awareness of other units and a clear way to call units
  off.
- **The system recommends, the operator decides.** An operator approves each
  recommendation before it becomes an order, and crews decide how to drive
  safely.
- **No AI needed for the first version.** It is route-finding on the road
  network, an estimate of the vehicle's likely routes, and choosing the best
  assignment of units to cut-off points. Machine learning can later improve
  the estimate of where vehicles go, once there is real incident data. The
  earlier AI ranking research did not pass its quality bar, so any AI part must
  prove itself in the simulator before it ships.
- **Start from existing work.** The training simulator's coordinated proposal
  and team-coverage code are a first version of this. It moves to the live
  console using a real routing engine (OSRM or Valhalla on OpenStreetMap data)
  and, later, a traffic provider.
- **Measure it.** The simulator harness tests every version of the
  recommendations against many simulated chases before it ships.

#### Version 1 (built)

The live console shows an **Interception plan · recommended** section and draws
the plan on the map as an estimate:

- From the vehicle's last confirmed report it samples 400 plausible escape
  routes on the road network over the next 3 minutes. The sampling follows
  one-way streets, prefers going straight and faster roads, and assumes the
  vehicle drives 25% faster than typical road speed. Faint purple dashed lines
  on the map show the likely escape roads.
- For each unit with a fresh position (30 s or newer) it finds the fastest
  legal route to every junction. A unit can cut off a route at a junction only
  if it gets there at least 10 s before the vehicle could.
- It assigns units one at a time. Each next unit takes the junction that closes
  off the most escape routes not yet covered, so units spread across different
  routes instead of all going the same way. It shows each unit's cut-off
  junction, its legal route (cyan dashed lines), both arrival times, and the
  share of escape routes the plan closes off.
- The operator issues each recommendation as an order, or all at once.
  Simulated crews acknowledge the order and drive to the junction.
- It gives no plan when the report is older than 150 s or outside the mapped
  network, and says why. During signal loss it offers no junction the vehicle
  may already have passed.

Limits of version 1:

- It uses typical road speeds, with no live traffic.
- The road network is a frozen OpenStreetMap extract of Sandton, with no turn
  restrictions.
- It knows nothing of the driver's intent.
- The safety margin is fixed.

Next: real routing (OSRM or Valhalla) and a traffic feed (TomTom traffic flow
through a server-side proxy, as God's Eye View does), then the simulator
harness that measures how often the plan would have contained the vehicle.

## Phased roadmap

The next phase, and how we prove clients recover more vehicles with the
product, is planned in detail in [plan-guided-response.md](plan-guided-response.md).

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
- **Coordinated interception (headline capability, section 7):** version 1 is
  built in the live console on the simulated feed. Next come real routing,
  traffic and field-app crews.
- **Phase 4:**
  - ANPR integration.
  - Richer decision support, evaluated in the simulator harness before shipping.

## Verification

- Phase 0: `npm run check` and the existing 47 tests pass after the move into packages, and
  the web app behaves the same in the browser.
- Phase 1 onwards: an end-to-end test where the simulator feed goes through the server, the
  console updates live, and an operator order is written to the audit log.
