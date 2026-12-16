# HARDWOOD Architectural & Design Decisions

Log every meaningful change or locked architectural choice with a date and one-line reason.

| Date | Milestone | Decision | Reason |
| --- | --- | --- | --- |
| 2026-12-16 | M0 | Project root placed at `scratch/hardwood` with `git init -b main`. | Standard active workspace location per environment setup. |
| 2026-12-16 | M0 | Canonical world axes: right-handed Y-up, `1 unit = 1 meter`, origin `(0, 0, 0)` on floor directly under rim center, `-Z` toward baseline, `+Z` toward half-court. | Keeps half-court screen-relative movement (`W`/`Up` -> `-Z`, `D`/`Right` -> `+X`) unambiguous for two players on one keyboard and aligns with glTF Y-up. |
| 2026-12-16 | M0 | Chosen renderer path: `Three.js` `WebGPURenderer` (`three/webgpu`) with automatic WebGL 2 fallback and `AgXToneMapping`. | Single modern PBR/TSL path per Blueprint Section 6, avoiding `ShaderMaterial`/`EffectComposer` lock-in while remaining compatible with all browsers. |
| 2026-12-16 | M0 | Physics backend: `@dimforge/rapier3d-compat` isolated inside `src/physics/BallPhysicsWorld.ts` behind `IBallPhysics`. | Single-file WASM initializes identically in Vite browser bundles and Node/Vitest without custom bundler WASM plugins, while keeping `src/sim` pure TS. |
| 2026-12-16 | M0 | Data configs placed under `src/data/*.json` (instead of root `/data`) so Vite bundles and TypeScript `resolveJsonModule` type-check them cleanly. | Simplifies static deployment (`base: './'`) and ensures live tuning and unit tests share exact JSON schemas. |
| 2026-12-16 | M0 | Court dimensions use FIBA 6.75 m 3-point arc (`15.2 m` wide × `14.3 m` half-court) as default with `7.24 m` NBA arc configurable in `courts.json`. | Matches Blueprint Section 6 real dimensions while leaving arc radius data-driven. |
| 2026-12-16 | M0 | Local production preview served at `http://127.0.0.1:4173` via `vite preview`, paired with `.github/workflows/deploy.yml` for GitHub Pages static deployment. | Provides an immediate working local preview URL for testing and a zero-server static deploy path when user connects a remote repo. |
| 2026-12-16 | M0 | Sculta MCP exports `.glb` in Y-up meters by default when units are `"m"` (verified via `eval`/`export` on `hoop_stanchion_ref`). | Documented exact scale/axis behavior in `ASSET_SPEC.md` so hard-surface props stay aligned with world meters. |
| 2026-12-16 | M0 | `BallPhysicsWorld` runs 4 physics substeps (`240 Hz`) with `setSoftCcdPrediction(0.12)` and `maxCcdSubsteps = 4`. | Prevents high-speed basketball floor penetration (>3 cm) on 60 Hz sim ticks while keeping `src/sim` at fixed `60 Hz`. |
| 2026-12-16 | M0 | `HardwoodRenderer.create()` pre-compiles & warms up shaders (`compileAsync` + `renderAsync`) before marking `ready`. | Eliminates cold WGSL pipeline compile hitch (~3.3 s) from live gameplay frame-time telemetry. |
| 2026-12-16 | M0 | Verified M0 bundle & preview: entry `index.js` `64.55 kB` (`19.16 kB` gzip) + `index.css` `1.63 kB`, `three` `811.86 kB`, `rapier` `2,234.62 kB`; Playwright Chrome rendered `WEBGPU` at `p95 = 21.1 ms` with 0 console errors. | Meets `< 1 MB` menu shell and `< 35 MB` first-match payload budgets with clean headless verification. |
| 2026-12-16 | M1 | Public GitHub repository `dannyz30w/hardwood` deployed via GitHub Actions Pages at `https://dannyz30w.github.io/hardwood/`. | Gives user an always-current live public preview URL across milestones. |
