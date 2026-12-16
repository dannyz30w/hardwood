# HARDWOOD Asset Specification (`ASSET_SPEC.md`)

All 3D assets, textures, rigs, and exported `.glb` files in HARDWOOD MUST conform to this specification. `tools/validate-assets.mjs` enforces structural and budget limits at build time.

---

## 1. World Coordinate System & Units
- **Scale**: `1.0 unit = 1.0 meter`.
- **Axes**: Right-handed **Y-up** (`+Y` up, `+X` court right when facing the hoop, `-Z` toward baseline / behind backboard, `+Z` toward half-court).
- **Court Origin `(0, 0, 0)`**: Floor surface (`y = 0`) directly beneath the **center of the rim**.
- **Character Origin `(0, 0, 0)`**: Between the feet on the floor plane (`y = 0`), facing `+Z`.
- **Prop Origin**: Centered horizontally (`X = 0, Z = 0`) with lowest contact surface resting on `y = 0` (except rim/backboard assemblies which may anchor at floor stanchion base).

---

## 2. Regulation Basketball Geometry (Meters)
| Feature | Dimension (m) | Canonical Coordinate / Placement |
| --- | --- | --- |
| Rim height | `3.05` | Center at `(0, 3.05, 0)` |
| Rim inner diameter | `0.457` (`r = 0.2285`) | Ring radius `0.2285`, tube radius `0.010` |
| Rim offset from backboard | `0.15` | Backboard front face at `z = -0.2285 - 0.15 = -0.3785` |
| Backboard width × height | `1.83 × 1.07` | `x ∈ [-0.915, +0.915]`, `y ∈ [2.90, 3.97]`, thickness `0.05` (`z ∈ [-0.4285, -0.3785]`) |
| Shooter's square | `0.59 × 0.45` | Centered on backboard front plane directly behind rim |
| Basketball diameter | `0.24` (`r = 0.12`) | Mass `0.62 kg` |
| Baseline Z | `-1.60` | `1.2215 m` behind backboard plane (`4 ft`) |
| Free-throw line | `4.57` from backboard plane | `z = -0.3785 + 4.57 = +4.1915` |
| Key / Paint width | `4.88` (or `4.90`) | `x ∈ [-2.44, +2.44]` |
| Three-point arc (FIBA default) | `6.75` radius from rim center | Centered on `(0, 0, 0)` with straight corner lines at `x = ±6.60` (`6.75` arc cutoff) |
| Three-point arc (NBA option) | `7.24` radius from rim center | Configurable via `courts.json` |
| Half-court standard | `15.20` wide × `14.30` long | `x ∈ [-7.60, +7.60]`, `z ∈ [-1.60, +12.70]` |
| Half-court 3x3 preset | `11.00` wide × `15.00` long | `x ∈ [-5.50, +5.50]`, `z ∈ [-1.60, +13.40]` |

---

## 3. Master Character Skeleton (M3 Contract)
All body types (`guard`, `wing`, `big`) share one master armature so every animation clip works across every character and cosmetic loadout.
- **Max bones**: `70`
- **Root bone**: `root` at `(0, 0, 0)` -> `hips` (`pelvis`)
- **Spine & Head**: `spine`, `spine1`, `chest`, `neck`, `head`, `head_look` (aim target), `jaw` (optional)
- **Arms (L/R)**: `clavicle_l/r`, `upperarm_l/r`, `forearm_l/r`, `hand_l/r`, plus grip finger chains (`thumb_01..02_l/r`, `index_01..02_l/r`, `middle_01..02_l/r`, `ring_01..02_l/r`, `pinky_01..02_l/r`) and procedural socket `ball_grip_r` / `ball_grip_l`
- **Legs (L/R)**: `thigh_l/r`, `calf_l/r`, `foot_l/r`, `toe_l/r` (foot IK targets driven at runtime)
- **Cloth sway bones (optional)**: `jersey_hem_f/b/l/r`, `shorts_hem_l/r`
- **Bind pose**: Clean A-pose (`30°–45°` arm relax), meters, transforms applied (`Scale = 1, 1, 1`, `Rotation = 0, 0, 0`).

---

## 4. Materials, Shaders & Color-ID Masks
- **Renderer compatibility**: Standard `MeshStandardMaterial` / `MeshPhysicalMaterial` or TSL node materials compatible with Three.js `WebGPURenderer` (no raw WebGL `ShaderMaterial`).
- **Color-ID Mask Convention** (for customizable jerseys, shorts, shoes, accessories):
  - `R` channel: Primary team color
  - `G` channel: Secondary team color
  - `B` channel: Accent / piping trim
  - `A` channel: Jersey number / pattern mask
- **Textures**: Power-of-two dimensions (`1024` or `2048` max for characters, up to `4096` for baked court lightmaps). KTX2/Basis Universal compression for shipped builds via `@gltf-transform/cli`.

---

## 5. Export & Tooling Conventions
1. **Sculta (`tools/sculta/*.pipe`)**:
   - Declare `units("m")` at top of script or convert millimeters (`0.001`) explicitly before export.
   - Sculta-Pipe scripts are Z-up internally; Sculta `.glb` exports automatically map to glTF Y-up, and `tools/blender/` cleanup scripts always verify bounding box extents in meters before final packaging.
2. **Blender 5.3 Headless (`tools/blender/*.py`)**:
   - Always locate Principled BSDF by `next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")`.
   - Export with `export_format='GLB'`, `export_yup=True`, `export_apply=True`.
3. **glTF Transform**:
   - Final production pipeline runs `dedupe`, `prune`, `meshopt`, and `ktx2` texture compression.

---

## 6. Hard Budgets & Asset Naming Rules
Filename prefixes determine which budget tier `tools/validate-assets.mjs` enforces:

| Prefix | Category | Max Triangles | Max Materials | Max Bones | Max File Size |
| --- | --- | --- | --- | --- | --- |
| `hero_` | Character rigs & skins | `25,000` | `4` | `70` | `8 MB` |
| `court_` | Full court environments | `300,000` | `64` | `0` (or prop rigs) | `18 MB` |
| `prop_` | Hard-surface props / hoops | `15,000` | `8` | `16` | `4 MB` |
| `skin_` | Cosmetic swap meshes | `8,000` | `2` | `70` | `3 MB` |

Global download budgets:
- Initial menu shell: `< 1 MB`
- First match total payload: `< 35 MB`
- Court draw calls at runtime: `< 150`
