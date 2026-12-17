import {
  BufferAttribute,
  BufferGeometry,
  LineBasicMaterial,
  LineSegments,
  Vector3,
} from 'three/webgpu';
import type { Vec3 } from '../sim/types';

interface NetConstraint {
  a: number;
  b: number;
  restLen: number;
}

/**
 * Real-time Verlet-integrated nylon basketball net suspended from rimGroup.
 * Couples directly with ball position & velocity for swish whip, rim-rattle ripple, and dunk snap.
 */
export class VerletNet {
  readonly mesh: LineSegments;
  private readonly cols = 14;
  private readonly rows = 7;
  private readonly nodeCount: number;
  private readonly pos: Float32Array;
  private readonly prevPos: Float32Array;
  private readonly pinned: Uint8Array;
  private readonly constraints: NetConstraint[] = [];
  private readonly edges: number[] = [];
  private readonly linePositions: Float32Array;
  private readonly geometry: BufferGeometry;
  private readonly material: LineBasicMaterial;
  private readonly tmpRimPos = new Vector3();

  constructor(rimRadius: number) {
    this.nodeCount = this.cols * this.rows;
    this.pos = new Float32Array(this.nodeCount * 3);
    this.prevPos = new Float32Array(this.nodeCount * 3);
    this.pinned = new Uint8Array(this.nodeCount);

    const netHeight = 0.43;
    const minRadius = rimRadius * 0.62;

    for (let r = 0; r < this.rows; r += 1) {
      const v = r / (this.rows - 1);
      // Taper inward naturally like real heavy nylon twine, flaring slightly at tip.
      const rad =
        rimRadius * (1 - v) * 0.94 +
        minRadius * v +
        (r === this.rows - 1 ? 0.012 : 0) -
        Math.sin(v * Math.PI) * 0.022;
      const y = -v * netHeight;
      const stagger = (r % 2) * (Math.PI / this.cols);

      for (let c = 0; c < this.cols; c += 1) {
        const theta = (c / this.cols) * Math.PI * 2 + stagger;
        const idx = r * this.cols + c;
        const x = Math.cos(theta) * rad;
        const z = Math.sin(theta) * rad;
        this.pos[idx * 3] = x;
        this.pos[idx * 3 + 1] = y;
        this.pos[idx * 3 + 2] = z;
        this.prevPos[idx * 3] = x;
        this.prevPos[idx * 3 + 1] = y;
        this.prevPos[idx * 3 + 2] = z;
        if (r === 0) this.pinned[idx] = 1;
      }
    }

    const addConstraint = (a: number, b: number, addVisualEdge = true) => {
      const dx = this.pos[b * 3] - this.pos[a * 3];
      const dy = this.pos[b * 3 + 1] - this.pos[a * 3 + 1];
      const dz = this.pos[b * 3 + 2] - this.pos[a * 3 + 2];
      const restLen = Math.hypot(dx, dy, dz);
      this.constraints.push({ a, b, restLen });
      if (addVisualEdge) {
        this.edges.push(a, b);
      }
    };

    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        const curr = r * this.cols + c;
        const nextC = r * this.cols + ((c + 1) % this.cols);
        // Horizontal ring support (draw only top & bottom loops visually, render diamond cords between rows)
        addConstraint(curr, nextC, r === 0 || r === this.rows - 1);

        if (r < this.rows - 1) {
          const belowSame = (r + 1) * this.cols + c;
          const belowShift =
            r % 2 === 0
              ? (r + 1) * this.cols + ((c - 1 + this.cols) % this.cols)
              : (r + 1) * this.cols + ((c + 1) % this.cols);
          addConstraint(curr, belowSame, true);
          addConstraint(curr, belowShift, true);
        }
      }
    }

    this.linePositions = new Float32Array(this.edges.length * 3);
    this.syncLinePositions();

    this.geometry = new BufferGeometry();
    this.geometry.setAttribute('position', new BufferAttribute(this.linePositions, 3));
    this.material = new LineBasicMaterial({
      color: 0xf4f6f9,
      transparent: true,
      opacity: 0.9,
    });
    this.mesh = new LineSegments(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  update(dtSec: number, ballWorldPos: Vec3, ballVel: Vec3, rimShake: number): void {
    const dt = Math.min(0.025, Math.max(0.004, dtSec));
    const damping = 0.94;
    const gravityY = -9.81 * dt * dt;
    const shakeJitter = rimShake * 0.0045;

    this.mesh.getWorldPosition(this.tmpRimPos);
    const localBallX = ballWorldPos.x - this.tmpRimPos.x;
    const localBallY = ballWorldPos.y - this.tmpRimPos.y;
    const localBallZ = ballWorldPos.z - this.tmpRimPos.z;
    const collideRadius = 0.195;

    for (let i = 0; i < this.nodeCount; i += 1) {
      if (this.pinned[i]) continue;
      const i3 = i * 3;
      const x = this.pos[i3];
      const y = this.pos[i3 + 1];
      const z = this.pos[i3 + 2];

      let vx = (x - this.prevPos[i3]) * damping;
      let vy = (y - this.prevPos[i3 + 1]) * damping + gravityY;
      let vz = (z - this.prevPos[i3 + 2]) * damping;

      if (shakeJitter > 0.0001) {
        vx += Math.sin(i * 1.7 + y * 9) * shakeJitter;
        vz += Math.cos(i * 2.3 + x * 9) * shakeJitter;
      }

      this.prevPos[i3] = x;
      this.prevPos[i3 + 1] = y;
      this.prevPos[i3 + 2] = z;

      let nx = x + vx;
      let ny = y + vy;
      let nz = z + vz;

      // Ball-net coupling: push net outward & whip downward with moving ball
      const dx = nx - localBallX;
      const dy = ny - localBallY;
      const dz = nz - localBallZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < collideRadius && dist > 1e-4) {
        const push = (collideRadius - dist) * 0.85;
        nx += (dx / dist) * push + ballVel.x * dt * 0.35;
        ny += (dy / dist) * push * 0.4 + ballVel.y * dt * 0.35;
        nz += (dz / dist) * push + ballVel.z * dt * 0.35;
      }

      this.pos[i3] = nx;
      this.pos[i3 + 1] = ny;
      this.pos[i3 + 2] = nz;
    }

    // Distance constraint relaxation (4 iterations keeps twine taut without stretch)
    for (let iter = 0; iter < 4; iter += 1) {
      for (let c = 0; c < this.constraints.length; c += 1) {
        const con = this.constraints[c];
        const a3 = con.a * 3;
        const b3 = con.b * 3;
        const dx = this.pos[b3] - this.pos[a3];
        const dy = this.pos[b3 + 1] - this.pos[a3 + 1];
        const dz = this.pos[b3 + 2] - this.pos[a3 + 2];
        const len = Math.hypot(dx, dy, dz);
        if (len < 1e-5) continue;
        const diff = (len - con.restLen) / len;
        const pinA = this.pinned[con.a] === 1;
        const pinB = this.pinned[con.b] === 1;
        if (pinA && pinB) continue;
        if (pinA) {
          this.pos[b3] -= dx * diff;
          this.pos[b3 + 1] -= dy * diff;
          this.pos[b3 + 2] -= dz * diff;
        } else if (pinB) {
          this.pos[a3] += dx * diff;
          this.pos[a3 + 1] += dy * diff;
          this.pos[a3 + 2] += dz * diff;
        } else {
          const half = diff * 0.5;
          this.pos[a3] += dx * half;
          this.pos[a3 + 1] += dy * half;
          this.pos[a3 + 2] += dz * half;
          this.pos[b3] -= dx * half;
          this.pos[b3 + 1] -= dy * half;
          this.pos[b3 + 2] -= dz * half;
        }
      }
    }

    this.syncLinePositions();
    (this.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  }

  private syncLinePositions(): void {
    for (let i = 0; i < this.edges.length; i += 1) {
      const idx = this.edges[i] * 3;
      const out = i * 3;
      this.linePositions[out] = this.pos[idx];
      this.linePositions[out + 1] = this.pos[idx + 1];
      this.linePositions[out + 2] = this.pos[idx + 2];
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
