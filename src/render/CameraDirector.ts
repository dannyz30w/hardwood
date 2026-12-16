import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { CameraPresetId } from '../core/settings';

export interface CameraPresetConfig {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/**
 * Manages the 3 court camera presets (High Arc, Sideline Broadcast, Low Cinematic)
 * with smooth exponential damping when switching angles.
 */
export class CameraDirector {
  readonly camera: PerspectiveCamera;
  private readonly presets: Record<CameraPresetId, CameraPresetConfig>;
  private activePresetId: CameraPresetId;

  private readonly currentPos = new Vector3();
  private readonly currentTarget = new Vector3();
  private readonly desiredPos = new Vector3();
  private readonly desiredTarget = new Vector3();
  private desiredFov: number;

  constructor(
    presets: Record<CameraPresetId, CameraPresetConfig>,
    initialPreset: CameraPresetId,
    aspect: number
  ) {
    this.presets = presets;
    this.activePresetId = initialPreset;
    const p = presets[initialPreset];

    this.camera = new PerspectiveCamera(p.fov, aspect, 0.1, 140);
    this.currentPos.set(p.position[0], p.position[1], p.position[2]);
    this.currentTarget.set(p.target[0], p.target[1], p.target[2]);
    this.desiredPos.copy(this.currentPos);
    this.desiredTarget.copy(this.currentTarget);
    this.desiredFov = p.fov;

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);
  }

  getPresetId(): CameraPresetId {
    return this.activePresetId;
  }

  setPreset(presetId: CameraPresetId, immediate = false): void {
    const p = this.presets[presetId];
    if (!p) return;
    this.activePresetId = presetId;
    this.desiredPos.set(p.position[0], p.position[1], p.position[2]);
    this.desiredTarget.set(p.target[0], p.target[1], p.target[2]);
    this.desiredFov = p.fov;

    if (immediate) {
      this.currentPos.copy(this.desiredPos);
      this.currentTarget.copy(this.desiredTarget);
      this.camera.fov = this.desiredFov;
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentTarget);
      this.camera.updateProjectionMatrix();
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = Math.max(0.1, aspect);
    this.camera.updateProjectionMatrix();
  }

  update(dtSec: number, damping: number): void {
    const factor = 1 - Math.exp(-Math.max(1, damping) * Math.min(0.1, Math.max(0, dtSec)));
    this.currentPos.lerp(this.desiredPos, factor);
    this.currentTarget.lerp(this.desiredTarget, factor);

    if (Math.abs(this.camera.fov - this.desiredFov) > 0.01) {
      this.camera.fov += (this.desiredFov - this.camera.fov) * factor;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);
  }
}
