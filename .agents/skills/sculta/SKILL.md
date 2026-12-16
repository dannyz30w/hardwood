# Sculta Parametric CAD Skill (`sculta-mcp`)

Use Sculta via the `sculta` MCP server (`eval`, `inspect`, `tx`, `export`) for hard-surface architectural and sports props in HARDWOOD (hoop stanchions, rim brackets, benches, light poles, chain-link fence frames, scoreboard housings, bleachers).

## Workflow
1. Write parametric scripts in `tools/sculta/<prop>.pipe` using `units("m")` (or `units("mm")` when modeling tight mechanical tolerances, remembering to keep real-world dimensions exact).
2. Remember Sculta-Pipe is **Z-up** internally while Three.js / glTF is **Y-up** (`export` converts to glTF Y-up automatically).
3. Test & preview with MCP `eval` (`out: ["tools/sculta/out/<prop>.png", "tools/sculta/out/<prop>.glb"]`, `scene: true`, `view: "iso"`).
4. Inspect bounding boxes and lint with MCP `inspect` (`lint: true`).
5. Validate the exported `.glb` with `node tools/validate-assets.mjs tools/sculta/out`.
6. Clean up UVs/materials in Blender headless scripts (`tools/blender/`) before moving production assets into `public/assets/`.
