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
 * Interpolates between consecutive 60 Hz simulation snapshots without mutating sim state.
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

  private readonly playerMeshes = new Map<number, CapsulePlayerMesh>();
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
    backend: RendererBackendName
  ) {
    this.container = options.container;
    this.renderer = renderer;
    this.backend = backend;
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

    await renderer.init();

    const backendAny = renderer.backend as { isWebGPUBackend?: boolean };
    const backend: RendererBackendName = backendAny?.isWebGPUBackend ? 'webgpu' : 'webgl2';

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    options.container.appendChild(canvas);

    const instance = new HardwoodRenderer(options, renderer, backend);
    await instance.warmup();
    return instance;
  }

  private async warmup(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.cameraDirector.camera);
    await this.renderer.renderAsync(this.scene, this.cameraDirector.camera);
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
    for (const m of this.playerMeshes.values()) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.playerMeshes.clear();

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

    // 3. Sync capsule players & foot shot meters (if active match).
    const activeIds = new Set(currSnapshot.players.map((p) => p.slotId));
    for (const [slotId, mesh] of this.playerMeshes) {
      if (!activeIds.has(slotId)) {
        this.scene.remove(mesh.root);
        mesh.dispose();
        this.playerMeshes.delete(slotId);
      }
    }
    for (const [slotId, meter] of this.meterMeshes) {
      if (!activeIds.has(slotId)) {
        this.scene.remove(meter.root);
        meter.dispose();
        this.meterMeshes.delete(slotId);
      }
    }

    for (const currP of currSnapshot.players) {
      let mesh = this.playerMeshes.get(currP.slotId);
      if (!mesh) {
        mesh = new CapsulePlayerMesh(currP.slotId, currP.team, currP.bodyType, currP.control);
        this.playerMeshes.set(currP.slotId, mesh);
        this.scene.add(mesh.root);
      }
      let meter = this.meterMeshes.get(currP.slotId);
      if (!meter) {
        meter = new ShotMeterMesh();
        meter.setColorblind(this.colorblindMeter);
        this.meterMeshes.set(currP.slotId, meter);
        this.scene.add(meter.root);
      }
      const prevP = prevSnapshot.players.find((p) => p.slotId === currP.slotId) ?? currP;
      mesh.update(prevP, currP, t, currSnapshot.simTimeSec);
      meter.update(currP, dtSec);
    }

    // 4. Update VFX & camera.
    const ballPos = {
      x: this.courtObjects.ballMesh.position.x,
      y: this.courtObjects.ballMesh.position.y,
      z: this.courtObjects.ballMesh.position.z,
    };
    this.vfx.update(currSnapshot, ballPos, dtSec, this.reducedMotion);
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
