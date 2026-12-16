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
import { createCourtScene, type CourtSceneObjects } from './createCourtScene';
import type { CourtPalette } from './createCourtTextures';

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
  private readonly courtObjects: CourtSceneObjects;
  private readonly cameraDirector: CameraDirector;
  private readonly tuning: TuningConfig;
  private backend: RendererBackendName = 'webgl2';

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
    this.tuning = { ...options.tuning };

    this.scene = new Scene();
    this.scene.background = new Color(options.palette.skyTop);

    this.courtObjects = createCourtScene(options.courtGeometry, options.palette, this.tuning);
    this.scene.add(this.courtObjects.root);

    // Build a procedural studio/court PMREM environment so glossy hardwood reflects smoothly.
    try {
      const envScene = new Scene();
      envScene.background = new Color(options.palette.skyBottom);
      envScene.add(new AmbientLight(0xffffff, 1.5));
      const pmrem = new PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = envRT.texture;
      pmrem.dispose();
    } catch {
      // Fallback safely if PMREM isn't supported by an early driver path.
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

    const backendAny = renderer.backend as { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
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

    this.cameraDirector.update(frameDeltaMs / 1000, this.tuning.cameraDamping);
    this.renderer.render(this.scene, this.cameraDirector.camera);
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.courtObjects.dispose();
    this.renderer.dispose();
  }
}
