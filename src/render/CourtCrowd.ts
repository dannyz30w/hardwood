import {
  CapsuleGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import type { MatchSnapshot } from '../sim/types';

interface Spectator {
  x: number;
  baseY: number;
  z: number;
  yaw: number;
  phase: number;
  seated: boolean;
}

const CROWD_PALETTE = [
  0xe0531f,
  0x2b6cb0,
  0x334155,
  0xb91c1c,
  0xd97706,
  0x0f766e,
  0xe2e8f0,
  0x475569,
];

/**
 * Animated low-poly stylized streetball spectators along both bleacher banks and baseline rail.
 * Uses 3 InstancedMesh draw calls total and reacts with crowd hype waves to big plays.
 */
export class CourtCrowd {
  readonly root = new Group();
  private readonly spectators: Spectator[] = [];
  private readonly bodyMesh: InstancedMesh;
  private readonly headMesh: InstancedMesh;
  private readonly armsMesh: InstancedMesh;
  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpScale = new Vector3(1, 1, 1);
  private hypeTimerSec = 0;

  constructor() {
    // 10 spectators on Left Bleachers, 10 on Right Bleachers, 6 standing behind Baseline wall
    for (let i = 0; i < 10; i += 1) {
      const bank = i < 5 ? 0 : 1;
      const localIdx = i % 5;
      const tier = i % 3;
      this.spectators.push({
        x: -(9.75 + tier * 0.48),
        baseY: 0.46 + tier * 0.34,
        z: 1.5 + bank * 5.2 + localIdx * 0.72,
        yaw: Math.PI * 0.5,
        phase: i * 0.87,
        seated: true,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      const bank = i < 5 ? 0 : 1;
      const localIdx = i % 5;
      const tier = (i + 1) % 3;
      this.spectators.push({
        x: 9.75 + tier * 0.48,
        baseY: 0.46 + tier * 0.34,
        z: 1.5 + bank * 5.2 + localIdx * 0.72,
        yaw: -Math.PI * 0.5,
        phase: (i + 10) * 0.73,
        seated: true,
      });
    }
    for (const bx of [-6.0, -4.9, -3.2, 3.2, 4.9, 6.0]) {
      this.spectators.push({
        x: bx,
        baseY: 0.0,
        z: -2.25,
        yaw: 0,
        phase: bx * 1.4,
        seated: false,
      });
    }

    const count = this.spectators.length;
    const bodyGeo = new CapsuleGeometry(0.16, 0.34, 4, 8);
    const headGeo = new SphereGeometry(0.125, 10, 8);
    const armsGeo = new CapsuleGeometry(0.055, 0.38, 4, 6);
    armsGeo.rotateZ(Math.PI * 0.5);

    const bodyMat = new MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 });
    const skinMat = new MeshStandardMaterial({ color: 0x8d5a3b, roughness: 0.72, metalness: 0.02 });
    const armsMat = new MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 });

    this.bodyMesh = new InstancedMesh(bodyGeo, bodyMat, count);
    this.headMesh = new InstancedMesh(headGeo, skinMat, count);
    this.armsMesh = new InstancedMesh(armsGeo, armsMat, count);

    const c = new Color();
    for (let i = 0; i < count; i += 1) {
      c.setHex(CROWD_PALETTE[i % CROWD_PALETTE.length]);
      this.bodyMesh.setColorAt(i, c);
      this.armsMesh.setColorAt(i, c);
      // Warm skin tone variation across spectators
      c.setHSL(0.068, 0.42, 0.30 + (i % 4) * 0.09);
      this.headMesh.setColorAt(i, c);
    }
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
    if (this.armsMesh.instanceColor) this.armsMesh.instanceColor.needsUpdate = true;
    if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;

    this.bodyMesh.castShadow = false;
    this.headMesh.castShadow = false;
    this.root.add(this.bodyMesh, this.headMesh, this.armsMesh);
    this.updateMatrices(0, 0);
  }

  update(snapshot: MatchSnapshot, dtSec: number, reducedMotion: boolean): void {
    for (const ev of snapshot.events) {
      if (
        ev.type === 'swish' ||
        ev.type === 'dunk_flush' ||
        ev.type === 'alley_oop' ||
        ev.type === 'block_swat' ||
        ev.type === 'crossover_stumble'
      ) {
        this.hypeTimerSec = ev.type === 'dunk_flush' || ev.type === 'alley_oop' ? 2.1 : 1.3;
      }
    }

    if (this.hypeTimerSec > 0) {
      this.hypeTimerSec = Math.max(0, this.hypeTimerSec - dtSec);
    }

    const hype = reducedMotion ? 0 : Math.min(1, this.hypeTimerSec);
    this.updateMatrices(snapshot.simTimeSec, hype);
  }

  private updateMatrices(timeSec: number, hype: number): void {
    for (let i = 0; i < this.spectators.length; i += 1) {
      const s = this.spectators[i];
      const baseHeight = s.seated ? 0.34 : 0.72;
      const idleSway = Math.sin(timeSec * 2.1 + s.phase) * 0.035;
      const cheerJump = hype > 0 ? Math.abs(Math.sin(timeSec * 9.5 + s.phase)) * 0.24 * hype : 0;
      const torsoY = s.baseY + baseHeight + idleSway + cheerJump;

      this.tmpPos.set(s.x, torsoY, s.z);
      this.tmpScale.set(1, 1, 1);
      this.tmpMat.makeRotationY(s.yaw);
      this.tmpMat.setPosition(this.tmpPos);
      this.bodyMesh.setMatrixAt(i, this.tmpMat);

      this.tmpPos.set(s.x, torsoY + 0.44, s.z);
      this.tmpMat.setPosition(this.tmpPos);
      this.headMesh.setMatrixAt(i, this.tmpMat);

      // Keep arms tucked close to shoulders at rest; lift dynamically during cheers
      const armsY = torsoY + 0.06 + hype * 0.38;
      this.tmpPos.set(s.x, armsY, s.z);
      this.tmpMat.makeRotationY(s.yaw);
      if (hype <= 0.02) {
        this.tmpMat.scale(new Vector3(0.78, 1.0, 1.0));
      }
      this.tmpMat.setPosition(this.tmpPos);
      this.armsMesh.setMatrixAt(i, this.tmpMat);
    }
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.headMesh.instanceMatrix.needsUpdate = true;
    this.armsMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.bodyMesh.geometry.dispose();
    this.headMesh.geometry.dispose();
    this.armsMesh.geometry.dispose();
    (this.bodyMesh.material as MeshStandardMaterial).dispose();
    (this.headMesh.material as MeshStandardMaterial).dispose();
    (this.armsMesh.material as MeshStandardMaterial).dispose();
  }
}
