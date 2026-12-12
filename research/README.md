# Research archive (frozen)

Offline studies from the simulator phase: the observation-ranking model
(v1–v3), the preregistered opportunity audit, and the team-combination and
team-policy diagnostics, with their scripts and results.

**Status: frozen.** The product is now built around live incident coordination
(see [product direction](../docs/product-direction.md)). Nothing here runs in
`npm run check`, and no new studies should start until live mode exists.

- The approved AI display gate **failed** (see `reports/ranking-evaluation.v3.json`),
  so the console shows no AI-generated options. That decision stands.
- Registrations record source paths and SHA-256 hashes as they were when each
  study was registered (for example `src/coordination.ts`). The code has since
  moved to `packages/core/src` and changed, so the hashes describe history,
  not the current files.
- Scripts run from the repository root, e.g. `node research/scripts/diagnose-ranking.mjs`.
  They read `packages/core/src` and write to `research/reports/`.

The trained v3 model and the transparent baseline stay in
`packages/core/src` because the simulator's scenario analysis still uses them.
