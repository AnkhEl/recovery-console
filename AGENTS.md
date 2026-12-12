# Recovery Console guidance

Goal: a live incident-coordination product that helps authorised responders to a fleeing vehicle locate and apprehend it: tracking and telematics companies, recovery and security firms, insurers and fleets, and police and public-safety control rooms. It is vendor-neutral and multi-client; no single client (Cartrack included) owns or shapes it. South Africa first, designed so other countries can be added. The product direction and roadmap are in `docs/product-direction.md`.

Current stage: the repo holds the web console and a pure simulator. The simulator is becoming one data feed among others (demo, training and sandbox) and an offline harness for evaluating decision support. Do not start new simulator versions or research studies until live mode exists.

Commands: `npm ci`, `npm run dev`, `npm run check`, `npm test`, `npm run build`, `npm run preview`. The original static prototype was removed after migration; the active production output is `apps/web/build/`. Layout: `packages/core` (pure logic and data, no React or Cesium) and `apps/web` (console); keep core free of browser-only and framework imports so the server and field app can share it.

Use React function components, TypeScript strict mode, and a dedicated Cesium viewer component. Format authored code with Prettier (`npm run format`) and keep `npm run format:check` passing. Keep scenario calculations pure. Keep all incident and replay state outside the Cesium component. Use semantic controls and accessible names. Planned stack: TypeScript end to end, with a shared domain package, a Node server with PostgreSQL/PostGIS and WebSockets, this React console, and a React Native field app. Orders and messages to field units are in scope once that server and field app exist; until then the console sends no instructions. Client tracker integrations go through per-vendor adapters behind one ingestion interface, never directly into the console. Operators make every operational decision; nothing may encourage dangerous pursuit.

Synthetic data (the simulator feed) must always be labelled as simulated in the UI; live data must carry its real source. A geographic map or real road geometry does not make simulated reports real. Distinguish confirmed device reports from estimates and operator actions visually and in types. Do not display an estimated position as a GPS report.

Device timestamp means the time the device produced a report; server receipt timestamp means when the server received it; display time means the operator's current replay view. Never substitute one for another. During signal loss retain the last confirmed position and age it against display time. Never interpolate the observed marker through missing reports. Never join observed trail segments across missing reports. New segments begin only with resumed confirmed reports. Preserve source attribution, map-provider credits, and Cesium notices.

- N.B Try to reference Gods Eye View to see if the functionalty that we trying to build is not already built there whenever possibe https://github.com/bilawalsidhu/gods-eye-view

- After making code changes, ask me if you should commit them or not, I have initialized git on our project 
