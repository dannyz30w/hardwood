# HARDWOOD: Browser Basketball Game Blueprint

Working title, rename it anytime. Version 1.

## 0. Read this first (for the AI builders)
This blueprint is a starting point. The builders may change any part of it whenever they believe the game gets better. Log every meaningful change in `DECISIONS.md` with a one-line reason and keep this file current so it always matches what exists.
The owner requirements below are the finish line. Everything else is a suggestion.

### Owner requirements
- A browser basketball game inspired by the Iso 3D game on databallr.com and by Basketball Legends.
- Models and visuals far better than a typical browser game.
- Skins and character customization.
- Two humans playing on one computer.
- 1v1, 2v2 and 3v3 modes with real passing and full games that end with a winner.
- A website that is very easy to navigate. Most of the effort goes into game quality.

### Tags used below
- `DEFAULT` marks a good starting choice. Change it freely.
- `TUNE` marks a value that will change during playtesting.
- `OPEN` marks something undecided. The builders pick one and log it.

## 1. Vision and pillars
A player lands on the site, hits one button and has the ball in hand within ten seconds. From there the game looks and feels like a premium title.
- **Feel first.** The game must be fun with gray capsules before any art goes in.
- **Few buttons, deep timing.** Skill comes from spacing, timing and reads.
- **Premium look.** Strong silhouettes, glossy hardwood, cinematic lighting and polished animation.
- **Two clicks to play.** Menus stay small and fast.
- **Original IP.** Invented players, teams and logos only. Real names, likenesses and logos invite takedowns.

## 2. What the references do
- **databallr Iso 3D**: half-court 1v1 in 3D with crossovers, step backs and rise-up shots released on a green timing window. It offers a CPU ladder and live play. This summary comes from the page description only.
- **Basketball Legends and Basketball Stars (MadPuffers)**: modes are 1v1, 2v2 and co-op 2v2 against CPU opponents. Two players can share one keyboard. Moves include a double-tap dash, steal, pump fake and a charged super shot. Character differences are mostly cosmetic.
- **Roblox Basketball Legends**: offense has a shoot button with pump fake plus crossover, step back, drive and spin moves. Team games add a pass button and an ability key. Defense has steal, block and slide.
- Borrow the move vocabulary and keep the button count low.

## 3. Modes and match flow
- **Quick Match [DEFAULT]**: pick 1v1, 2v2 or 3v3 and assign each slot to a human or a CPU.
- **Versus**: Player 1 against Player 2 on the same computer.
- **Co-op**: two humans on one team against CPU opponents.
- **Ladder**: ten CPU tiers with unique opponents and a boss on tiers 5 and 10 [TUNE].
- **Practice (Shot Lab)**: shoot alone with a live readout of timing grade and make chance.
- **Later [OPEN]**: online play, a local tournament bracket and full-court mode.

### Slot rules
- Each human controls exactly one player for the whole match. No player switching.
- CPU players fill every other slot.
- Two humans share one keyboard. Extra humans join with gamepads.
- Half-court is the default [DEFAULT]. With a single hoop, screen-relative movement never flips between teams. That keeps shared-screen play clear for both humans. Full court can come later.

### Rulesets live in `src/data/rulesets.json` [TUNE]
- **Street**: 1s and 2s, first to 11, win by 2 up to a cap of 15.
- **Classic**: 2s and 3s with two halves of 3 minutes.
- **Sudden Death**: first basket wins.
- After a made basket the team that conceded checks the ball at the top of the arc.
- After a steal or defensive rebound the new offense must take the ball past the arc before shooting.
- The shot clock is off by default and offers a 12 second option.
- No fouls. Contact uses soft collisions and steals.

## 4. Controls
Use five action buttons at most plus move and sprint. Each button changes meaning between offense and defense.
- **Action A**: Offense: tap for a pump fake, hold to rise and release on the green to shoot. Defense: jump to block.
- **Action B**: Offense: pass toward the stick direction. Defense: steal swipe.
- **Action C**: Offense: dribble move chosen by a stick flick (sideways is a crossover, backward is a step back and forward is a spin). Defense: slide to cut off the driver.
- **Sprint**: Hold to drive on offense or chase on defense.
- **Ability**: Fires the archetype ability when the Heat meter is full.

### Keyboard defaults [TUNE]
- Player 1: WASD to move, F for A, G for B, H for C, Left Shift to sprint and T for ability.
- Player 2: arrow keys to move, K for A, L for B, O for C, Right Shift to sprint and P for ability.
- Many keyboards drop some key combinations when several keys are held. The builders must test both layouts on a laptop keyboard and rework the keys until moving diagonally while sprinting and pressing A works for both players at once.
- Gamepads use the Gamepad API with the standard mapping. A button press on an idle controller joins the next open slot. Add vibration where the browser allows it. A rebinding screen is required and saves locally.

## 5. Simulation (the heart of the game)
### Foundations
- The simulation runs at a fixed 60 Hz step. Rendering interpolates between steps.
- Every player slot, human or CPU, produces the same command object each step.
- All randomness uses a seeded generator. The same seed and inputs replay the same match.
- Units are meters and gravity is 9.81.
- **Movement [TUNE]**: Acceleration-based with momentum, quick pivots and a sprint burst. Soft body collisions push players apart without sticky blocking. A screen works through body width and slows the player who runs into it.
- **Ball states**: Held, Dribble, Pass, Shot, Free and Dead. The dribble is a procedural bounce synced to the hand and stride. Pass and Shot use solved arcs. Free uses Rapier rigid body physics against the floor, rim and backboard. The rim is a ring of small colliders so rattles and bounces look real.

### Shooting: decide first, then animate
- On release compute make chance from distance, shot type, shooter rating, timing grade, contest and balance.
- Roll once with the seeded generator.
- Solve a launch velocity that aims at the rim center for a make or at an offset point for a miss.
- Hand the ball to physics at the rim.
- Timing grades are Perfect (green), Good, Early and Late. Window width depends on shooter rating and contest [TUNE]. The meter is a thin arc at the shooter's feet with an optional classic bar. Contest comes from defender distance, hand-up angle, closing speed and jump timing. A block needs the defender in the air with hands crossing the ball path inside a short window. Shot types follow context: set shot, jumper, fadeaway, layup, floater and dunk.
- **Passing**: The stick direction picks a teammate inside a cone and a highlight ring shows the target. Tap for a chest pass and hold for a lob that sets up an alley-oop. Interceptions come from lane checks along the flight path. A human off the ball can press B to call for the pass and the CPU honors it when the lane is open.
- **Defense and rebounds**: Steals need range and facing. A failed steal costs 0.4 seconds of recovery [TUNE]. Rebounds go to the best combined score of distance, jump timing and height rating.

### CPU brains
- Ball handler: utility AI scores shoot, drive, pass, pump and reset every 100 ms.
- Off ball: spacing targets around the arc with cuts and occasional screens.
- Defense: man to man with help rotation and a gap size set by difficulty.
- Difficulty is a data table of reaction delay, shot selection quality, perfect timing rate, steal aggression and help speed.
- No rubber banding by default [DEFAULT].
- Teammate quality bar: CPU teammates cut when open, take open shots and never stand still for more than 2 seconds.
- **Heat and archetypes**: Makes, steals and assists fill Heat. Full Heat triggers a short Fire state with a wider timing window and extra VFX. Archetypes carry small rating differences and one ability [OPEN]. Starting set: Sharpshooter, Slasher, Defender, Playmaker and Big. Cosmetics never change stats.

## 6. Visual direction (the quality bar)
### Style [DEFAULT]: premium stylized streetball
- Slightly exaggerated proportions and strong silhouettes.
- PBR materials with glossy hardwood and soft reflections.
- Warm key light with a cool rim light.
- Restrained bloom and a color grade per court.
- Photoreal NBA sim style is [OPEN] and riskier because small errors in faces and motion look uncanny. The builders can prototype both during M3 and pick one.
- **Rendering [DEFAULT]**: Three.js with `WebGPURenderer`, which falls back to WebGL 2 on its own. Custom ShaderMaterial code and EffectComposer do not carry over to that renderer, so the builders choose a path in M0 and stay on it. If a needed effect breaks, WebGLRenderer plus the postprocessing package is the fallback.

### Lighting and post
- Baked lightmaps for each court, made in Blender.
- One dynamic key light for player shadows plus contact shadows.
- An HDRI or light probes for player fill.
- Ambient occlusion, subtle bloom and a color grade LUT per court with AgX or ACES tone mapping.
- Depth of field only in replays.

### Courts [DEFAULT]
Three at launch. Each one is a single glb plus a JSON file for lights and camera.
- Night Park: floodlights, chain fence and city glow.
- Rooftop Sunset: skyline and warm light.
- Indoor Gym: polished wood and bleachers.

### Real dimensions (meters, 1 unit = 1 m)
- Hoop height 3.05 and rim diameter 0.457.
- Ball diameter about 0.24.
- Free-throw line 4.57 from the backboard plane.
- Three-point arc 6.75 (FIBA) or 7.24 (NBA) at the top.
- Backboard about 1.83 wide and 1.07 tall with the rim 0.15 off the board.
- Half court about 14.3 long and 15.2 wide. A 3x3 court is 15 by 11.

### Characters
- 20k to 25k triangles per hero with 2K textures.
- Finger bones for ball grip, foot IK and a head that looks at the ball.
- Jersey and shorts sway through bone chains or a vertex shader.
- Idle breathing and blinking. Faces stay simple because the camera is far.
- Animation is the biggest quality lever. Required clips for M3:
  - Locomotion: idle with and without ball, jog, sprint, backpedal and defensive stance.
  - Handling: dribble variants, crossover, step back, spin and pump fake.
  - Shooting: set shot, jumper, fadeaway, layup, floater and two dunks.
  - Passing: chest, bounce, lob and catch.
  - Defense: steal swipe, block jump and contest hands.
  - Reactions: stumble, celebrate, dejected and rebound jump.
- Blend with short crossfades plus procedural layers such as lean into turns, hand IK to the ball and additive hit reactions. Sources can be hand-keyed Blender work, free libraries with checked licenses or retargeted motion capture cleaned in Blender. Record every source in `ASSETS.md`.

### Camera [OPEN]
Prototype three presets in M1 (scaffolded in M0) and pick by playtest: high behind the arc looking at the hoop, a sideline broadcast angle and a low cinematic angle for replays. The camera frames all players and smooths its follow. It pushes in on drives and dunks and never covers the shot meter.

### Juice & Audio
- Hit stop of 2 to 4 frames on blocks and dunks.
- Rim shake and a verlet net.
- Ball trail on shots and dust at hard stops.
- Defender stumble on a perfect crossover.
- Slow motion replay on buzzer beaters.
- Score popups and crowd reactions.
- Audio: Web Audio with sample files. Cover dribble variations, swish and rim clang, shoe squeaks, a crowd bed that reacts to the score gap, UI sounds and a music loop per court. Use CC0 or self-made sounds and log each license.

## 7. Characters and skins
- All characters share one master skeleton so every animation works on every character.
- Body types: Guard, Wing and Big, built from bone scale and blend shapes plus separate meshes.
- Cosmetic slots: hair, jersey, shorts, shoes, socks, sleeve or band, accessory, ball skin and celebration.
- Skin shader: color-ID masks let one material handle team colors and patterns through uniforms.
- Unlocks: coins earned by playing. No real money in v1 [DEFAULT].
- Saves: IndexedDB or localStorage with an export code to move a save.
- Launch counts [TUNE]: 3 body types, 8 hairstyles, 12 jerseys, 6 shoes, 6 accessories and 4 balls.

## 8. Asset pipeline
- **Concept**: image generator for turnaround sheets and style frames before modeling.
- **Sculta**: parametric CAD engine driven through an MCP server for hard-surface props such as the hoop and stanchion, benches, light poles, fences, scoreboard housings and bleacher frames. Scripts are `.pipe` files; check exported scale and add UVs and materials in Blender.
- **Blender**: retopology, UVs, rigging, weight painting, animation and lightmap baking. glTF export runs headless through Blender Python scripts so agents can rebuild any asset from the command line.
- **glTF Transform**: Meshopt compression, KTX2 textures, dedupe and prune as the last build step.
- **Organic assets [OPEN]**: Prototype options in M3 and keep the one that looks best in screenshots.

### Budgets [TUNE]
- Hero character: 25k triangles, 4 materials and 70 bones at most.
- Court: 300k triangles and under 150 draw calls.
- Textures: 2K for characters and up to 4K lightmaps for courts, all KTX2.
- Download: menu under 1 MB and first match under 35 MB.
- `ASSET_SPEC.md` defines scale, axes and bone names plus naming rules and export settings. `tools/validate-assets.mjs` fails the build when an asset breaks the spec.

## 9. Tech architecture
Stack [DEFAULT]: TypeScript, Vite and Three.js with Rapier for ball and rim physics. Tests use Vitest and Playwright. A `lil-gui` panel handles live tuning. Menus use plain HTML and CSS. Everything deploys as a static site on a free host with no server in v1.

Directory layout:
- `src/core`: loop, clock, seeded RNG, event bus, settings
- `src/sim`: pure TypeScript with no Three.js imports
- `src/physics`: Rapier wrapper for ball, rim and backboard
- `src/input`: keyboard, gamepad, bindings, device assignment
- `src/render`: scene, camera director, character rig, VFX, post, court loader
- `src/audio`: Web Audio engine
- `src/ui`: menus, HUD, locker, settings, tuning panel
- `src/data`: JSON for rulesets, ratings, archetypes, skins, courts, difficulty, tuning
- `tools`: Blender scripts, Sculta scripts, glTF pipeline, asset validators
- `tests`: unit, soak, and Playwright e2e smoke/screenshot tests

## 10. Website and UX
- One page, no accounts and no clutter.
- Home: logo and four big buttons (Play, Customize, Ladder, Settings).
- Match setup (one screen): 1v1, 2v2, 3v3, Human/CPU slots, preset chips, Court & Rules under More.
- Minimal HUD, Pause overlay, Result screen, instant menu shell, accessibility toggles.

## 11. Roadmap
- **M0 Foundation**: Repo, build tooling and a fixed-step loop. Test scripts and a preview URL. `ASSET_SPEC.md` and sim snapshot types. Sculta MCP and headless Blender verified. Mood board (10–15+ images) and one-paragraph look statement. *(Done)*
- **M1 Graybox feel**: Capsule players, ball, hoop, 1v1 with shot timing, dribble moves, steal, block, scoring, 3 cameras & tuning panel. *(Done)*
- **M2 Game flow and CPU**: Rulesets, check ball, 3 CPU difficulties, menus, pause, results. *(Done)*
- **M3 Hero pipeline**: Master rig, core clips, ball IK, 1 body type + 1 skin. *(Done — 22,426-tri baked quad hero, 35 bones, 18 clips)*
- **M4 Team play**: 2v2 and 3v3, passing, spacing AI, rebounds, gamepad hot-join. *(Done — 1,000-match multi-mode soak passing)*
- **M5 Visual pass**: Court 1 with baked lighting, post stack, VFX, net, crowd, audio v1. *(Done — Night Park arena GLB, Verlet net, instanced crowd, PMREM stadium reflections, music groove loop)*
- **M6 Skins and locker**: 3 body types, all cosmetic slots, color-ID masks, unlocks, saves, courts 2 & 3. *(Done — Locker 3D preview, 8 hairs, 12 jerseys, 6 shoes, 6 accessories, 4 balls, `HW1:` save codes, Rooftop Sunset & Indoor Gym GLBs)*
- **M7 Ladder and polish**: Ladder mode, tutorial prompts, accessibility, quality tiers, audio pass, bug bash. *(Done — 10-tier Ladder with bosses 5 & 10, key rebinding, Auto/High/Med/Low quality tiers, tutorial strip, all Section 12 gates green)*
- **M8 Optional**: Online play (WebRTC), touch controls, full-court mode, shareable replays. *(Online Matchmaking Done — serverless P2P WebRTC/BroadcastChannel quick queue, private `HW-XXXX` rooms, `?room=` invite links, host-authoritative sync, and disconnect forfeit handling)*
