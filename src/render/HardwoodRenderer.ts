import {
  AgXToneMapping,
  AmbientLight,
  Color,
  PMREMGenerator,
  Quaternion,
  Scene,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import type { CameraPresetId } from '../core/settings';
import type { CourtGeometryConfig, MatchSnapshot, TuningConfig } from '../sim/types';
import { CameraDirector, type CameraPresetConfig } from './CameraDirector';
import { CapsulePlayerMesh } from './CapsulePlayerMesh';
import { createCourtScene, type CourtSceneObjects } from './createCourtScene';
import type { CourtPalette } from './createCourtTextures';
import { CourtVfx } from './CourtVfx';
import { HeroPlayerRig, loadHeroAsset, type LoadedHeroAsset } from './HeroPlayerRig';
import { ShotMeterMesh } from './ShotMeterMesh';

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
  private readonly tuning: TuningConfig;
  private readonly backend: RendererBackendName;
  private readonly heroAsset: LoadedHeroAsset | null;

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
    heroAsset: LoadedHeroAsset | null
  ) {
    this.container = options.container;
    this.renderer = renderer;
    this.backend = backend;
    this.heroAsset = heroAsset;
    this.courtGeometry = options.courtGeometry;
    this.tuning = { ...options.tuning };

    this.scene = new Scene();
    this.scene.background = new Color(options.palette.skyTop);

    this.courtObjects = createCourtScene(options.courtGeometry, options.palette, this.tuning);
    this.scene.add(this.courtObjects.root);

    this.vfx = new CourtVfx(options.courtGeometry);
    this.scene.add(this.vfx.root);

    try {
      const envScene = new Scene();
      envScene.background = new Color(options.palette.skyBottom);
      envScene.add(new AmbientLight(0xffffff, 1.5));
      const pmrem = new PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = envRT.texture;
      pmrem.dispose();
    } catch {
      // Safe fallback if PMREM isn't supported.
    }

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

    const [, heroAsset] = await Promise.all([
      renderer.init(),
      loadHeroAsset('./assets/hero_base.glb').catch(() => null),
    ]);

    const backendAny = renderer.backend as { isWebGPUBackend?: boolean };
    const backend: RendererBackendName = backendAny?.isWebGPUBackend ? 'webgpu' : 'webgl2';

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    options.container.appendChild(canvas);

    const instance = new HardwoodRenderer(options, renderer, backend, heroAsset);
    await instance.warmup();
    return instance;
  }

  private async warmup(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.cameraDirector.camera);
    await this.renderer.renderAsync(this.scene, this.cameraDirector.camera);
  }

  isHeroModelLoaded(): boolean {
    return this.heroAsset !== null;
  }

  getBackend(): RendererBackendName {
    return this.backend;
  }

  getCameraPreset(): CameraPresetId {
    return this.cameraDirector.getPresetId();
  }

  setCameraPreset(preset: CameraPresetId, immediate = false): void {
    this.cameraDirector.setPreset(preset, immediate);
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

  setCourtPalette(palette: CourtPalette): void {
    this.scene.remove(this.courtObjects.root);
    this.courtObjects.dispose();
    this.scene.background = new Color(palette.skyTop);
    this.courtObjects = createCourtScene(this.courtGeometry, palette, this.tuning);
    this.scene.add(this.courtObjects.root);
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
        rig = this.heroAsset
          ? new HeroPlayerRig(this.heroAsset, currP.slotId, currP.team, currP.bodyType, currP.control)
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
        // Attach ball cleanly to shooter's hand grip bone during held/gather states!
        if (
          currP.hasBall &&
          (currSnapshot.ball.state === 'Held' || currP.actionState === 'shoot_gather')
        ) {
          const grip = rig.getBallGripWorldPos(currP.dribbleHand);
          if (grip) {
            this.courtObjects.ballMesh.position.set(grip.x, grip.y, grip.z);
          }
        }
      } else {
        rig.update(prevP, currP, t, currSnapshot.simTimeSec);
      }
      meter.update(currP, dtSec);
    }

    // 4. Update VFX & camera.
    this.vfx.update(
      currSnapshot,
      {
        x: this.courtObjects.ballMesh.position.x,
        y: this.courtObjects.ballMesh.position.y,
        z: this.courtObjects.ballMesh.position.z,
      },
      dtSec,
      this.reducedMotion
    );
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
    this.vfx.dispose();
    this.courtObjects.dispose();
    this.renderer.dispose();
  }
}
