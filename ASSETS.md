# HARDWOOD Asset Provenance & License Ledger (`ASSETS.md`)

Every visual, 3D, animation, and audio asset shipped or referenced by HARDWOOD must be logged here with its exact source, generator/author, and license before entering the game.

| Asset / Path | Type | Source / Tool | License / IP Status | Notes |
| --- | --- | --- | --- | --- |
| `docs/moodboard/01_courts_environments.jpg` | 2×2 Concept Sheet | Generated for HARDWOOD (Nano Banana / `image-generator`) | Original IP (Project-owned) | Night Park, Rooftop Sunset, Indoor Gym, Hardwood & Rim detail |
| `docs/moodboard/02_character_silhouettes.png` | 2×2 Concept Sheet | Generated for HARDWOOD (Nano Banana / `image-generator`) | Original IP (Project-owned) | Guard, Wing, Big turnarounds + lineup |
| `docs/moodboard/03_lighting_and_vfx.jpg` | 2×2 Concept Sheet | Generated for HARDWOOD (Nano Banana / `image-generator`) | Original IP (Project-owned) | Key+rim lighting, drive dust, green meter, Fire VFX |
| `docs/moodboard/04_cosmetics_and_ui.jpg` | 2×2 Concept Sheet | Generated for HARDWOOD (Nano Banana / `image-generator`) | Original IP (Project-owned) | Original jerseys, sneakers/balls, HUD, menu UI |
| `src/render/createCourtTextures.ts` | Procedural PBR Textures | Self-authored HTML5 Canvas generator | Original / MIT (Project-owned) | Maple planks, regulation court lines, roughness map, basketball leather/seams |
| `tools/sculta/hoop_stanchion_ref.pipe` | Parametric CAD Prop | Self-authored Sculta-Pipe (`sculta-mcp`) | Original / Project-owned | M0 calibration stanchion/backboard/rim geometry |
| `tools/blender/smoke_export.py` | Blender Calibration Asset | Self-authored Blender 5.3 Python script | Original / Project-owned | M0 headless GLB pipeline calibration basketball (`prop_calibration_ball.glb`) |
| `tools/blender/build_hero_clay.py` | Quad-Topology Hero Mesh | Self-authored Blender 5.3 `bmesh` + Subsurf script | Original / Project-owned | `22,426` tris (`HeroBody`, `HeroUniform`, `HeroShoes`) + 13 orthographic clay renders |
| `tools/blender/out/painted_renders/*` | Multi-Angle Painted Views | Generated via Nano Banana (`image-generator`) from clay renders | Original IP / Project-owned | 8 matching views + symmetric mirrors projected into 2K atlas |
| `public/assets/hero_base.glb` | Master Rigged & Animated Hero | Self-authored Blender 5.3 projection bake + 35-bone rig + 18 NLA clips | Original IP / Project-owned | Single 2K projected albedo (`hero_albedo_2k.png`), `<25k` tris, `<70` bones |
| `tools/sculta/hoop_stanchion_pro.pipe` | Parametric Pro Stanchion | Self-authored Sculta-Pipe (`sculta-mcp`) | Original / Project-owned | M5 hydraulic stanchion, backboard steel frame & shot clock reference |
| `public/assets/court_night_park.glb` | Night Park Arena Environment | Self-authored Blender 5.3 arena builder (`build_court_night_park.py`) | Original IP / Project-owned | Floodlights, chain-link alpha fence, bleachers, benches, brownstones, water tower, 4,664 tris |
| `public/assets/court_rooftop_sunset.glb` | Rooftop Sunset Arena | Self-authored Blender 5.3 arena builder (`build_court_rooftop_sunset.py`) | Original IP / Project-owned | Concrete parapet, mural trim, safety fence, bulkhead, water tower, Art Deco skyline, 2,128 tris |
| `public/assets/court_indoor_gym.glb` | Indoor Gym Arena | Self-authored Blender 5.3 arena builder (`build_court_indoor_gym.py`) | Original IP / Project-owned | Brick/slate walls, crimson padding, scoreboard, banners, steel trusses, high-bay lights, 1,768 tris |
| `src/audio/AudioEngine.ts` | Procedural Audio Engine | Self-authored Web Audio synthesizer | Original / CC0 equivalent | Dribble, squeak, swish, dunk, rim clang, crowd cheer & 92 BPM beat groove |
