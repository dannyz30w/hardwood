import {
  AgXToneMapping,
  AmbientLight,
  Color,
  FogExp2,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { EquippedLoadout } from '../core/profile';
import type { CameraPresetId, QualityTier } from '../core/settings';
import type { CourtGeometryConfig, MatchSnapshot, TuningConfig } from '../sim/types';
import { CameraDirector, type CameraPresetConfig } from './CameraDirector';
import { CapsulePlayerMesh } from './CapsulePlayerMesh';
import { CourtCrowd } from './CourtCrowd';
import { createCourtScene, type CourtSceneObjects } from './createCourtScene';
import { createBallTexture, type CourtPalette } from './createCourtTextures';
import { CourtVfx } from './CourtVfx';
import { HeroPlayerRig, loadHeroAsset, type LoadedHeroAsset } from './HeroPlayerRig';
import { ShotMeterMesh } from './ShotMeterMesh';

async function loadCourtGlb(url: string): Promise<Group | null> {
  try {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    return gltf.scene;
  } catch {
    return null;
  }
}

export type RendererBackendName = 'webgpu' | 'webgl2';

export interface HardwoodRendererOptions {
  container: HTMLElement;
  courtGeometry: CourtGeometryConfig;
  palette: CourtPalette;
  tuning: TuningConfig;
  cameraPresets: Record<CameraPresetId, CameraPresetConfig>;
  initialCameraPreset: CameraPresetId;
}

/**
 * Three.js WebGPURenderer scene controller (with automatic WebGL2 fallback).
 * Renders 2K rigged HeroPlayerRig characters (with CapsulePlayerMesh fallback).
 */
export class HardwoodRenderer {
  private readonly container: HTMLElement;
  private readonly renderer: WebGPURenderer;
  private readonly scene: Scene;
  private courtObjects: CourtSceneObjects;
  private readonly courtGeometry: CourtGeometryConfig;
  private readonly cameraDirector: CameraDirector;
  private readonly vfx: CourtVfx;
  private readonly crowd: CourtCrowd;
  private readonly tuning: TuningConfig;
  private readonly backend: RendererBackendName;
  private readonly heroAsset: LoadedHeroAsset | null;
  private readonly courtArenaCache = new Map<string, Group>();
  private currentCourtId = 'night_park';
  private arenaMounted = false;
  private qualityTier: QualityTier = 'auto';
  private autoScaledDown = false;
  private playerLoadout?: EquippedLoadout;
  private readonly slotLoadouts = new Map<number, EquippedLoadout>();
  private ballSkinId = 'pro_orange';

  private readonly playerRigs = new Map<number, HeroPlayerRig | CapsulePlayerMesh>();
  private readonly meterMeshes = new Map<number, ShotMeterMesh>();
  private reducedMotion = false;
  private colorblindMeter = false;
  private followPlayers = true;

  private readonly tmpPosA = new Vector3();
  private readonly tmpPosB = new Vector3();
  private readonly tmpQuatA = new Quaternion();
  private readonly tmpQuatB = new Quaternion();

  private readonly handleResize = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.cameraDirector.setAspect(w / h);
  };

  private constructor(
    options: HardwoodRendererOptions,
    renderer: WebGPURenderer,
    backend: RendererBackendName,
    heroAsset: LoadedHeroAsset | null,
    preloadedCourts: Record<string, Group | null>
  ) {
    this.container = options.container;
    this.renderer = renderer;
    this.backend = backend;
    this.heroAsset = heroAsset;
    this.courtGeometry = options.courtGeometry;
    this.tuning = { ...options.tuning };

    this.scene = new Scene();
    this.scene.background = new Color(options.palette.skyTop);
    this.scene.fog = new FogExp2(options.palette.skyBottom, 0.0095);

    this.courtObjects = createCourtScene(options.courtGeometry, options.palette, this.tuning);
    this.scene.add(this.courtObjects.root);

    for (const [cid, grp] of Object.entries(preloadedCourts)) {
      if (grp) this.courtArenaCache.set(cid, grp);
    }
    const nightParkArena = this.courtArenaCache.get('night_park');
    if (nightParkArena) {
      this.mountArenaScene(nightParkArena);
    }

    this.vfx = new CourtVfx(options.courtGeometry);
    this.scene.add(this.vfx.root);

    this.crowd = new CourtCrowd();
    this.scene.add(this.crowd.root);

    this.updateEnvironmentMap(options.palette);

    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.cameraDirector = new CameraDirector(
      options.cameraPresets,
      options.initialCameraPreset,
      w / h
    );

    window.addEventListener('resize', this.handleResize);
  }

  static async create(options: HardwoodRendererOptions): Promise<HardwoodRenderer> {
    const renderer = new WebGPURenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(
      Math.max(1, options.container.clientWidth),
      Math.max(1, options.container.clientHeight),
      false
    );
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = options.tuning.exposure;
    renderer.shadowMap.enabled = true;

    const [, heroAsset, nightParkArena, rooftopArena, indoorArena] = await Promise.all([
      renderer.init(),
      loadHeroAsset('./assets/hero_base.glb').catch(() => null),
      loadCourtGlb('./assets/court_night_park.glb'),
      loadCourtGlb('./assets/court_rooftop_sunset.glb'),
      loadCourtGlb('./assets/court_indoor_gym.glb'),
    ]);

    const backendAny = renderer.backend as { isWebGPUBackend?: boolean };
    const backend: RendererBackendName = backendAny?.isWebGPUBackend ? 'webgpu' : 'webgl2';

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    options.container.appendChild(canvas);

    const instance = new HardwoodRenderer(options, renderer, backend, heroAsset, {
      night_park: nightParkArena,
      rooftop_sunset: rooftopArena,
      indoor_gym: indoorArena,
    });
    await instance.warmup();
    return instance;
  }

  private mountArenaScene(template: Group): void {
    const clone = template.clone(true);
    clone.traverse((obj) => {
      if (obj instanceof Mesh) {
        const nameLower = obj.name.toLowerCase();
        const isHeavyPerimeter =
          nameLower.includes('chainlink') || nameLower.includes('skyline');
        const mat = obj.material as MeshStandardMaterial | undefined;
        const isEmissive = mat && 'emissive' in mat && mat.emissive && mat.emissiveIntensity > 0.5;
        obj.castShadow = !isEmissive && !isHeavyPerimeter;
        obj.receiveShadow = !isHeavyPerimeter;
      }
    });
    this.courtObjects.arenaMount.clear();
    this.courtObjects.arenaMount.add(clone);
    this.courtObjects.fallbackInfra.visible = false;
    this.arenaMounted = true;
  }

  private updateEnvironmentMap(palette: CourtPalette): void {
    try {
      const envScene = new Scene();
      envScene.background = new Color(palette.skyBottom);
      envScene.add(new AmbientLight(0xffffff, 1.35));

      // Place stadium floodlight spheres overhead inside PMREM env so glossy floor & rims catch rich speculars.
      const orbGeo = new SphereGeometry(1.6, 10, 8);
      const keyOrbMat = new MeshBasicMaterial({ color: new Color(palette.keyLightColor) });
      const rimOrbMat = new MeshBasicMaterial({ color: new Color(palette.rimLightColor) });
      const spots: Array<[number, number, number, boolean]> = [
        [-9, 9, -2, true],
        [9, 9, -2, true],
        [-9, 9, 13, false],
        [9, 9, 13, false],
        [0, 12, 4, true],
      ];
      for (const [x, y, z, warm] of spots) {
        const m = new Mesh(orbGeo, warm ? keyOrbMat : rimOrbMat);
        m.position.set(x, y, z);
        envScene.add(m);
      }

      const pmrem = new PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = envRT.texture;
      orbGeo.dispose();
      keyOrbMat.dispose();
      rimOrbMat.dispose();
      pmrem.dispose();
    } catch {
      // Safe fallback if PMREM isn't supported.
    }
  }

  private async warmup(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.cameraDirector.camera);
    await this.renderer.renderAsync(this.scene, this.cameraDirector.camera);
  }

  isHeroModelLoaded(): boolean {
    return this.heroAsset !== null;
  }

  isCourtArenaLoaded(): boolean {
    return this.arenaMounted;
  }

  getBackend(): RendererBackendName {
    return this.backend;
  }

  getCameraPreset(): CameraPresetId {
    return this.cameraDirector.getPresetId();
  }

  setPlayerLoadout(loadout: EquippedLoadout): void {
    this.playerLoadout = { ...loadout };
    this.setBallSkin(loadout.ball);
    const rig0 = this.playerRigs.get(0);
    if (rig0 instanceof HeroPlayerRig) {
      rig0.applyLoadout(loadout.bodyType, loadout);
    }
  }

  setSlotLoadout(slotId: number, loadout: EquippedLoadout): void {
    this.slotLoadouts.set(slotId, { ...loadout });
    const rig = this.playerRigs.get(slotId);
    if (rig instanceof HeroPlayerRig) {
      rig.applyLoadout(loadout.bodyType, loadout);
    }
  }

  clearSlotLoadouts(): void {
    this.slotLoadouts.clear();
  }

  setBallSkin(ballSkinId: string): void {
    this.ballSkinId = ballSkinId;
    const mat = this.courtObjects.ballMesh.material as MeshStandardMaterial;
    if (mat) {
      const oldMap = mat.map;
      mat.map = createBallTexture(ballSkinId);
      mat.needsUpdate = true;
      oldMap?.dispose();
    }
  }

  setQualityTier(tier: QualityTier): void {
    this.qualityTier = tier;
    this.autoScaledDown = false;
    const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (tier === 'low') {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.crowd.root.visible = false;
    } else if (tier === 'medium') {
      this.renderer.setPixelRatio(Math.min(nativeDpr, 1.25));
      this.renderer.shadowMap.enabled = true;
      this.crowd.root.visible = true;
    } else if (tier === 'high') {
      this.renderer.setPixelRatio(Math.min(nativeDpr, 2));
      this.renderer.shadowMap.enabled = true;
      this.crowd.root.visible = true;
    } else {
      // Auto tier starts balanced and steps down if integrated GPU frame time exceeds budget.
      this.renderer.setPixelRatio(Math.min(nativeDpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.crowd.root.visible = true;
    }
    this.handleResize();
  }

  checkAutoQuality(p95FrameMs: number): void {
    if (this.qualityTier === 'auto' && !this.autoScaledDown && p95FrameMs > 26) {
      this.autoScaledDown = true;
      this.renderer.setPixelRatio(1);
      this.handleResize();
    }
  }

  setCameraPreset(preset: CameraPresetId, immediate = false): void {
    this.cameraDirector.setPreset(preset, immediate);
  }

  setLockerMode(enabled: boolean): void {
    this.cameraDirector.setLockerMode(enabled);
  }

  setFollowPlayers(follow: boolean): void {
    this.followPlayers = follow;
  }

  setAccessibility(reducedMotion: boolean, colorblindMeter: boolean): void {
    this.reducedMotion = reducedMotion;
    this.colorblindMeter = colorblindMeter;
    for (const meter of this.meterMeshes.values()) {
      meter.setColorblind(colorblindMeter);
    }
  }

  setCourtPalette(palette: CourtPalette, courtId = this.currentCourtId): void {
    this.currentCourtId = courtId;
    this.scene.remove(this.courtObjects.root);
    this.courtObjects.dispose();
    this.scene.background = new Color(palette.skyTop);
    this.scene.fog = new FogExp2(palette.skyBottom, courtId === 'indoor_gym' ? 0.006 : 0.0095);
    this.courtObjects = createCourtScene(this.courtGeometry, palette, this.tuning);
    this.scene.add(this.courtObjects.root);
    this.setBallSkin(this.ballSkinId);
    this.updateEnvironmentMap(palette);

    const cached = this.courtArenaCache.get(courtId);
    if (cached) {
      this.mountArenaScene(cached);
    } else {
      this.arenaMounted = false;
      void loadCourtGlb(`./assets/court_${courtId}.glb`).then((loaded) => {
        if (!loaded) return;
        this.courtArenaCache.set(courtId, loaded);
        if (this.currentCourtId === courtId) {
          this.mountArenaScene(loaded);
        }
      });
    }
  }

  clearPlayers(): void {
    for (const rig of this.playerRigs.values()) {
      this.scene.remove(rig.root);
      rig.dispose();
    }
    this.playerRigs.clear();

    for (const meter of this.meterMeshes.values()) {
      this.scene.remove(meter.root);
      meter.dispose();
    }
    this.meterMeshes.clear();
  }

  applyTuning(patch: Partial<TuningConfig>): void {
    Object.assign(this.tuning, patch);
    if (patch.courtRoughness !== undefined) {
      this.courtObjects.courtMaterial.roughness = patch.courtRoughness;
    }
    if (patch.keyLightIntensity !== undefined) {
      this.courtObjects.keyLight.intensity = patch.keyLightIntensity;
    }
    if (patch.ambientIntensity !== undefined) {
      this.courtObjects.hemiLight.intensity = patch.ambientIntensity;
    }
    if (patch.exposure !== undefined) {
      this.renderer.toneMappingExposure = patch.exposure;
    }
  }

  render(prevSnapshot: MatchSnapshot, currSnapshot: MatchSnapshot, alpha: number, frameDeltaMs: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    const dtSec = frameDeltaMs / 1000;

    // 1. Interpolate basketball transform.
    this.tmpPosA.set(prevSnapshot.ball.position.x, prevSnapshot.ball.position.y, prevSnapshot.ball.position.z);
    this.tmpPosB.set(currSnapshot.ball.position.x, currSnapshot.ball.position.y, currSnapshot.ball.position.z);
    this.courtObjects.ballMesh.position.lerpVectors(this.tmpPosA, this.tmpPosB, t);

    this.tmpQuatA.set(
      prevSnapshot.ball.rotation.x,
      prevSnapshot.ball.rotation.y,
      prevSnapshot.ball.rotation.z,
      prevSnapshot.ball.rotation.w
    );
    this.tmpQuatB.set(
      currSnapshot.ball.rotation.x,
      currSnapshot.ball.rotation.y,
      currSnapshot.ball.rotation.z,
      currSnapshot.ball.rotation.w
    );
    this.courtObjects.ballMesh.quaternion.slerpQuaternions(this.tmpQuatA, this.tmpQuatB, t);

    // 2. Rim shake spring tilt.
    if (currSnapshot.rimShake > 0.01 && !this.reducedMotion) {
      const shake = currSnapshot.rimShake * 0.14;
      this.courtObjects.rimGroup.rotation.x = Math.sin(currSnapshot.simTimeSec * 48) * shake;
      this.courtObjects.rimGroup.rotation.z = Math.cos(currSnapshot.simTimeSec * 39) * shake * 0.5;
    } else {
      this.courtObjects.rimGroup.rotation.set(0, 0, 0);
    }

    // 3. Sync HeroPlayerRig (or CapsulePlayerMesh fallback) & foot shot meters.
    const activeIds = new Set(currSnapshot.players.map((p) => p.slotId));
    for (const [slotId, rig] of this.playerRigs) {
      if (!activeIds.has(slotId)) {
        this.scene.remove(rig.root);
        rig.dispose();
        this.playerRigs.delete(slotId);
      }
    }
    for (const [slotId, meter] of this.meterMeshes) {
      if (!activeIds.has(slotId)) {
        this.scene.remove(meter.root);
        meter.dispose();
        this.meterMeshes.delete(slotId);
      }
    }

    const ballWorldPos = {
      x: this.courtObjects.ballMesh.position.x,
      y: this.courtObjects.ballMesh.position.y,
      z: this.courtObjects.ballMesh.position.z,
    };

    for (const currP of currSnapshot.players) {
      let rig = this.playerRigs.get(currP.slotId);
      if (!rig) {
        const loadoutForSlot =
          this.slotLoadouts.get(currP.slotId) ??
          (currP.slotId === 0 ? this.playerLoadout : undefined);
        const p0Jersey = (this.slotLoadouts.get(0) ?? this.playerLoadout)?.jersey ?? '';
        const warmHome =
          p0Jersey === 'rucker_crimson' ||
          p0Jersey === 'sunset_gradient' ||
          p0Jersey === 'gold_rush' ||
          p0Jersey === 'amber_flare';
        const awayFallback = warmHome ? 'night_park_ink' : 'rucker_crimson';
        rig = this.heroAsset
          ? new HeroPlayerRig(
              this.heroAsset,
              currP.slotId,
              currP.team,
              currP.bodyType,
              currP.control,
              loadoutForSlot,
              awayFallback
            )
          : new CapsulePlayerMesh(currP.slotId, currP.team, currP.bodyType, currP.control);
        this.playerRigs.set(currP.slotId, rig);
        this.scene.add(rig.root);
      }
      let meter = this.meterMeshes.get(currP.slotId);
      if (!meter) {
        meter = new ShotMeterMesh();
        meter.setColorblind(this.colorblindMeter);
        this.meterMeshes.set(currP.slotId, meter);
        this.scene.add(meter.root);
      }
      const prevP = prevSnapshot.players.find((p) => p.slotId === currP.slotId) ?? currP;
      if (rig instanceof HeroPlayerRig) {
        rig.update(prevP, currP, t, dtSec, currSnapshot.simTimeSec, ballWorldPos);
        // Attach ball cleanly to shooter's hand grip bone during held/gather states,
        // and sync palm XZ + apex clamp during active dribbling.
        if (
          currP.hasBall &&
          (currSnapshot.ball.state === 'Held' || currP.actionState === 'shoot_gather')
        ) {
          const grip = rig.getBallGripWorldPos(currP.dribbleHand);
          if (grip) {
            this.courtObjects.ballMesh.position.set(grip.x, grip.y, grip.z);
          }
        } else if (currP.hasBall && currSnapshot.ball.state === 'Dribble') {
          const grip = rig.getBallGripWorldPos(currP.dribbleHand);
          if (grip) {
            const bounceWave = Math.abs(Math.sin(currP.dribblePhase * Math.PI));
            const blend = 0.55 + 0.40 * bounceWave;
            const bx =
              this.courtObjects.ballMesh.position.x +
              (grip.x - this.courtObjects.ballMesh.position.x) * blend;
            const bz =
              this.courtObjects.ballMesh.position.z +
              (grip.z - this.courtObjects.ballMesh.position.z) * blend;
            const by = Math.max(
              0.12,
              Math.min(this.courtObjects.ballMesh.position.y, grip.y - 0.105)
            );
            this.courtObjects.ballMesh.position.set(bx, by, bz);
          }
        }
      } else {
        rig.update(prevP, currP, t, currSnapshot.simTimeSec);
      }
      meter.update(currP, dtSec);
    }

    // 4. Update Verlet net, crowd, VFX & camera.
    const ballWorldPosRef = {
      x: this.courtObjects.ballMesh.position.x,
      y: this.courtObjects.ballMesh.position.y,
      z: this.courtObjects.ballMesh.position.z,
    };
    this.courtObjects.verletNet.update(
      dtSec,
      ballWorldPosRef,
      currSnapshot.ball.velocity,
      currSnapshot.rimShake
    );
    this.crowd.update(currSnapshot, dtSec, this.reducedMotion);
    this.vfx.update(currSnapshot, ballWorldPosRef, dtSec, this.reducedMotion);
    this.cameraDirector.update(
      dtSec,
      this.tuning.cameraDamping,
      this.followPlayers ? currSnapshot : undefined
    );

    this.renderer.render(this.scene, this.cameraDirector.camera);
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.clearPlayers();
    this.crowd.dispose();
    this.vfx.dispose();
    this.courtObjects.dispose();
    this.renderer.dispose();
  }
}
