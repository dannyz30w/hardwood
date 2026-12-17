import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { CameraPresetId } from '../core/settings';
import type { MatchSnapshot } from '../sim/types';

export interface CameraPresetConfig {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/**
 * Manages the 3 court camera presets (High Arc, Sideline Broadcast, Low Cinematic)
 * with subtle dynamic action follow and smooth exponential damping.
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
  private lockerMode = false;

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
    this.lockerMode = false;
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

  setLockerMode(enabled: boolean): void {
    this.lockerMode = enabled;
    if (enabled) {
      // Frame player at (0, 0, 7.6) from the front, offset right so the left 440px Locker panel stays clear.
      this.desiredPos.set(1.05, 1.45, 4.25);
      this.desiredTarget.set(0.92, 1.12, 7.6);
      this.desiredFov = 42;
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

  update(dtSec: number, damping: number, snapshot?: MatchSnapshot): void {
    if (this.lockerMode) {
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentTarget);
      return;
    }
    const p = this.presets[this.activePresetId];
    if (snapshot && snapshot.players.length > 0 && snapshot.ball.state !== 'Dead') {
      // Compute gentle follow offset toward ball + active players while keeping hoop framed.
      let avgX = snapshot.ball.position.x * 0.4;
      let avgZ = snapshot.ball.position.z * 0.4;
      for (const pl of snapshot.players) {
        avgX += (pl.position.x / snapshot.players.length) * 0.6;
        avgZ += (pl.position.z / snapshot.players.length) * 0.6;
      }
      const zoomPush = snapshot.ball.position.z < 3.0 ? -0.65 : 0;
      this.desiredPos.set(
        p.position[0] + avgX * 0.28,
        p.position[1] + zoomPush * 0.35,
        p.position[2] + (avgZ - 3.5) * 0.24 + zoomPush
      );
      this.desiredTarget.set(
        p.target[0] + avgX * 0.35,
        p.target[1],
        p.target[2] + (avgZ - 3.5) * 0.25
      );
    }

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
