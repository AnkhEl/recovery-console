# Plan: guided response, and proving it works

Written 13 December 2026. Covers the next phase of the field app (installable
app, in-app map, live guidance) and how we prove to clients that they recover
more vehicles with the product than without it.

## 1. The selling point

> **Recover more vehicles, faster, with fewer risks, and see the proof in
> your own numbers.**

Clients are trained, licensed responders. They already know how to pursue.
What no single crew has is the whole picture: where the vehicle is likely to
go, where every other unit is, and who should cut off which exit. The product
gives them that picture in real time and turns it into guidance on each
crew's phone. Then it measures the result.

The claim is only as strong as its evidence, so **measurement is built first**,
not bolted on at the end (section 3, phase 0).

## 2. Real time is the product

Guidance is only as good as the age of the data behind it. A recommendation
based on a vehicle position 40 seconds old can send a unit to the wrong exit.
Real time therefore becomes a measured requirement with targets, not a
general aim.

| Link in the chain               | Target (95% of reports)      | How we get there                                                                                                                           |
| ------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Crew phone → server             | under 2 s                    | Report every 2 s while on an active incident (5 s otherwise); send immediately, queue only when offline                                    |
| Vehicle tracker → server        | as fast as the vendor allows | Per-vendor adapters push rather than poll where possible; ask vendors for their "theft / high-frequency" reporting mode during an incident |
| Server → console and crews      | under 0.5 s                  | WebSocket push (exists); push notification only to wake a phone that is not open                                                           |
| Order issued → crew sees it     | under 2 s                    | WebSocket while open; push notification otherwise                                                                                          |
| Plan refresh after a new report | under 1 s                    | Plan computed on the server, not per screen                                                                                                |

Rules that do not change:

- Device time, server receipt time and display time stay separate. An offline
  phone that sends its queued reports later keeps each report's device time,
  and late reports are shown as late, never as fresh.
- Every position shows its age. Signal loss keeps the last confirmed
  position, and trails are never joined across gaps.
- The product measures its own delays and shows them: a slow tracker or a
  phone on a weak network is visible to the operator.

## 3. Phases

Each phase ends with something a client can see working.

### Phase 0: measurement foundation (built, December 2026)

Built: outcomes recorded when closing (required for people closing an
incident), key moments, real-time delays and unit freshness, the Outcomes
page with live and simulated incidents apart, and the CSV export. The
measures are computed in `packages/core/src/metrics/incidentMetrics.ts`.
Not built yet: **containment** (every likely escape route covered), which
needs the interception plan replayed over the incident's history; it follows
with phase 3.

Every incident from now on should count towards the proof.

- **A structured outcome when an incident closes**, instead of free text
  only:
  - the result: recovered, recovered and suspects apprehended, lost, called
    off, false alarm, or other;
  - when and where the vehicle was recovered;
  - a note.
- **Key moments, derived from the event log:**
  - incident opened;
  - first confirmed vehicle report;
  - first unit added, and first order issued;
  - first unit within 500 m of the vehicle;
  - containment, meaning every likely escape route was covered;
  - recovery or close.
- **Real-time health per incident:**
  - delay from device to server, for trackers and for phones;
  - order-to-acknowledgement time;
  - the share of time each unit's position was fresh.
- **An outcomes page in the console**, per organisation: recovery rate, time
  to recovery and time to containment, by month, area and time of day.
  Simulated incidents are **never mixed in**: they are counted and labelled
  separately as training data.
- **An export** (CSV), so a client's analysts can check our numbers
  themselves.

Done when: closing an incident asks for the outcome, and the outcomes page
shows correct figures for a set of test incidents.

### Phase 1: installable field app (about 2 to 3 weeks)

Expo Go cannot do the rest, so the app becomes a real installable app.

- **Builds:** EAS Build in the cloud (no Mac needed).
  - iPhone: TestFlight for testers.
  - Android: an installable APK, then Google Play internal testing.
- **Background location:**
  - keeps sharing with the screen off while the crew is on an active
    incident;
  - on iPhone, "Always" permission; on Android, a foreground service with a
    visible notification.
  - It stops when the shift ends or the incident closes.
- **Adaptive reporting:** every 2 s on an active incident, 5 s otherwise,
  and slower when the battery is low. The rate shows on the console.
- **Offline queue:** reports taken without signal are sent when the signal
  returns, with their original device time.
- **Push notifications:** new incident for your unit, new or changed order,
  call-off.
- **Screen kept awake** while an incident is open.
- **Battery test:** two hours on an active incident on an iPhone 12 and a
  mid-range Android, with the result recorded.

Done when: a crew phone in a pocket with the screen locked keeps the unit's
position under 5 s old on the console, and an order wakes the phone.

### Phase 2: in-app map (about 2 to 3 weeks)

- **MapLibre**, open-source and styleable to match the console, with offline
  map areas later.
- **Map data:**
  - OpenFreeMap vector tiles to start: free, no key, and already used by God's
    Eye View;
  - a contracted tile provider before a pilot, so uptime is guaranteed.
- **What the map shows:**
  - the crew's own unit;
  - every other unit on the incident, with the age of its position and its
    assigned point;
  - the vehicle's confirmed reports, with their age and a trail that breaks
    at gaps;
  - sightings, shown as approximate circles;
  - the crew's objective.
    Estimates are always drawn differently from confirmed reports.
- **Driving view:** the map follows the crew, rotates to their heading, uses
  large type and a night style.
- **Attribution:** map credits stay visible.

Done when: a crew can run a whole incident from the app without leaving it.

### Phase 3: live guidance (about 3 weeks)

- **A route with every order.** The server works out each unit's route to its
  objective:
  - first on our road network, which includes one-way streets;
  - before a pilot, on self-hosted routing (OSRM or Valhalla) built from
    OpenStreetMap data for South Africa.
    The public OSRM servers are not for production use.
- **Turn-by-turn steps**, adapted from God's Eye View's `routeSteps`. It's
  MIT-licensed; we keep its notice.
- **Voice:** "New position assigned: Oxford Road and 7th Avenue. Turn left
  in 200 metres."
- **Orders that change safely:**
  - a new order appears as a banner;
  - the crew taps **Accept**, which is also the acknowledgement the control
    room sees;
  - only then does the route switch.
    Nothing changes silently under a driver.
- **Off-route detection:** a new route is calculated when a crew leaves the
  planned one, and the console sees the update.
- **On the console:** each unit's route and its estimated arrival time
  (ETA), live, next to the interception plan.

Done when: in a simulated incident with two real phones, a plan change
reaches both crews by voice and the console shows both new ETAs, within the
targets in section 2.

### Phase 4: pursuit roles and call-off (outline)

- **Roles from the plan:** one or two units follow the vehicle and the rest
  close off exits. Roles update as the vehicle moves, and the operator
  approves every change.
- **A Call off order** for one unit or all of them. It's acknowledged and
  logged like any other order.
- **A pursuit policy per client:** who may authorise a pursuit, when to call
  one off automatically or with a prompt, and areas to avoid.
- **Risk shown live:** speed, school zones and busy junctions from
  OpenStreetMap, and congestion from live traffic.

### Phase 5: live traffic and better prediction (outline)

- **TomTom traffic flow through a server proxy with a daily budget**, the
  pattern God's Eye View uses. The key stays on the server.
- **Routing with live traffic** (Valhalla), for both the vehicle's likely
  routes and the units' arrival times.
- **Prediction that learns from recorded incidents**, checked in the simulator
  against past incidents before it reaches crews.

## 4. How we prove it

Clients will believe numbers they can check, compared like with like.

1. **Simulator evidence, before any pilot.** We run thousands of simulated
   pursuits, each played out with and without the guidance, and report
   escapes prevented and time to containment. It's labelled as simulated
   evidence. It shows the method works, not that a client's recovery rate
   will rise.
2. **A baseline from the client's own history.** We collect 12 months of
   their past incidents: outcome, times, area and vehicle type. That needs a
   data-sharing agreement that complies with POPIA.
3. **A fair pilot comparison.** We roll out branch by branch or region by
   region (a "stepped" rollout), so at any time some teams use the product
   and some don't, in the same months. Comparing them on the same days
   removes seasonal and crime-trend effects. We **write down the measures and
   the analysis before the pilot starts**, so nobody can be accused of
   picking the flattering numbers afterwards.
4. **Ongoing proof.** The outcomes page and a monthly report per client:
   recovery rate, time to recovery and time to containment, against their
   baseline.

**How many incidents it takes.** To show a rise from, say, 60% to 75%
recovered with reasonable confidence, we need roughly 150 incidents with the
product and 150 without. A client with 50 relevant incidents a month gets
there in about six months. Smaller effects need more incidents. We'll check
each client's volume early and set expectations honestly.

**Safety is part of the proof.** We also measure collisions, injuries and
pursuits that were called off. "More recoveries and no more incidents on the
road" is a stronger pitch than recoveries alone, and insurers will ask for it.

## 5. Decisions needed

| Decision                                                                      | My recommendation                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Apple Developer account (USD 99 a year) and Google Play account (USD 25 once) | Buy both at the start of phase 1; TestFlight needs the Apple one               |
| Test on iPhone, Android or both                                               | Both from phase 1: many crews will have Android phones                         |
| Map tiles                                                                     | OpenFreeMap for development; choose a contracted provider before a pilot       |
| A first pilot client, and access to their past incident records               | Start the conversation now: getting historical data approved takes the longest |
| Measures and analysis written down before the pilot                           | Yes; we draft them in phase 0                                                  |

## 6. Risks

- **Phone limits:** iOS and Android restrict background location and kill
  apps that use too much battery. Phase 1's battery test exists to find this
  early.
- **Tracker reporting rates** depend on each vendor. Some report only every
  30 to 60 seconds, which limits any guidance. We record each source's real
  rate so clients see where the gap is.
- **Small numbers:** a client with few incidents will take a long time to
  show a significant difference. The simulator evidence and a multi-client
  pilot help.
- **Data protection:** positions of crews and suspects are personal
  information under POPIA. Retention periods, access by role and agreements
  with each client are needed before a pilot.
