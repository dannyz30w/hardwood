import {
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
} from 'three/webgpu';
import type { CourtGeometryConfig, MatchSnapshot, Vec3 } from '../sim/types';

interface BurstParticle {
  mesh: Mesh;
  mat: MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

/**
 * Pooled gameplay VFX: shot flight ribbon trail, court footwork dust puffs,
 * and Clear-Arc indicator ring.
 */
export class CourtVfx {
  readonly root = new Group();
  private readonly trailMeshes: Mesh[] = [];
  private readonly trailMats: MeshBasicMaterial[] = [];
  private trailCursor = 0;

  private readonly dustPool: BurstParticle[] = [];
  private readonly sparkPool: BurstParticle[] = [];
  private readonly impactRing: Mesh;
  private readonly impactRingMat: MeshBasicMaterial;
  private impactRingLife = 0;
  private readonly clearArcRing: Mesh;
  private readonly clearArcMat: MeshBasicMaterial;
  private readonly passTargetRing: Mesh;
  private readonly passTargetMat: MeshBasicMaterial;
  private readonly callForPassRing: Mesh;
  private readonly callForPassMat: MeshBasicMaterial;
  private readonly rimY: number;

  constructor(geom: CourtGeometryConfig) {
    this.rimY = geom.rimHeight;
    // 14 pooled shot-trail spheres.
    const trailGeo = new SphereGeometry(0.08, 10, 8);
    for (let i = 0; i < 14; i += 1) {
      const mat = new MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new Mesh(trailGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      this.trailMeshes.push(mesh);
      this.trailMats.push(mat);
    }

    // 24 pooled dust particles for crossovers / hard cuts.
    const dustGeo = new SphereGeometry(0.09, 8, 6);
    for (let i = 0; i < 24; i += 1) {
      const mat = new MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new Mesh(dustGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      this.dustPool.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
    }

    // Clear-arc highlight semicircle at 6.75 m.
    const arcGeo = new RingGeometry(geom.threePointRadius - 0.06, geom.threePointRadius + 0.06, 64, 1, 0, Math.PI);
    arcGeo.rotateX(-Math.PI / 2);
    this.clearArcMat = new MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.clearArcRing = new Mesh(arcGeo, this.clearArcMat);
    this.clearArcRing.position.y = 0.015;
    this.clearArcRing.visible = false;
    this.root.add(this.clearArcRing);

    // Brass pass-target indicator ring under intended teammate receiver.
    const passRingGeo = new RingGeometry(0.46, 0.58, 36);
    passRingGeo.rotateX(-Math.PI / 2);
    this.passTargetMat = new MeshBasicMaterial({
      color: 0xd4a24c,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.passTargetRing = new Mesh(passRingGeo, this.passTargetMat);
    this.passTargetRing.position.y = 0.018;
    this.passTargetRing.visible = false;
    this.root.add(this.passTargetRing);

    // Call-for-pass pulse ring under teammate calling for the rock.
    const callRingGeo = new RingGeometry(0.58, 0.68, 36);
    callRingGeo.rotateX(-Math.PI / 2);
    this.callForPassMat = new MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    this.callForPassRing = new Mesh(callRingGeo, this.callForPassMat);
    this.callForPassRing.position.y = 0.02;
    this.callForPassRing.visible = false;
    this.root.add(this.callForPassRing);

    // 16 pooled rim spark particles for swishes, dunks, alley-oops, and blocks.
    const sparkGeo = new SphereGeometry(0.045, 6, 6);
    for (let i = 0; i < 16; i += 1) {
      const mat = new MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new Mesh(sparkGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      this.sparkPool.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.45 });
    }

    // Expanding shockwave ring at the rim on swish / dunk / alley-oop.
    const impactGeo = new RingGeometry(0.24, 0.34, 32);
    impactGeo.rotateX(-Math.PI / 2);
    this.impactRingMat = new MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.impactRing = new Mesh(impactGeo, this.impactRingMat);
    this.impactRing.position.set(0, geom.rimHeight, 0);
    this.impactRing.visible = false;
    this.root.add(this.impactRing);
  }

  spawnRimBurst(pos: Vec3, colorHex: number, count = 12): void {
    this.impactRing.position.set(pos.x, this.rimY, pos.z);
    this.impactRing.scale.setScalar(1);
    this.impactRingMat.color.setHex(colorHex);
    this.impactRingMat.opacity = 0.85;
    this.impactRing.visible = true;
    this.impactRingLife = 0.42;

    let spawned = 0;
    for (const p of this.sparkPool) {
      if (p.life > 0) continue;
      const angle = (spawned / Math.max(1, count)) * Math.PI * 2;
      p.life = 0.45;
      p.maxLife = 0.45;
      p.vx = Math.cos(angle) * 2.2;
      p.vy = -0.8 + (spawned % 3) * 1.1;
      p.vz = Math.sin(angle) * 2.2;
      p.mesh.position.set(pos.x, pos.y, pos.z);
      p.mesh.scale.setScalar(1.0);
      p.mesh.visible = true;
      p.mat.color.setHex(colorHex);
      p.mat.opacity = 0.95;
      spawned += 1;
      if (spawned >= count) break;
    }
  }

  spawnDustBurst(pos: Vec3, count = 4): void {
    let spawned = 0;
    for (const p of this.dustPool) {
      if (p.life > 0) continue;
      const angle = (spawned / Math.max(1, count)) * Math.PI * 2;
      p.life = 0.36;
      p.maxLife = 0.36;
      p.vx = Math.cos(angle) * 1.1;
      p.vy = 0.55;
      p.vz = Math.sin(angle) * 1.1;
      p.mesh.position.set(pos.x, 0.06, pos.z);
      p.mesh.scale.setScalar(0.8);
      p.mesh.visible = true;
      p.mat.opacity = 0.45;
      spawned += 1;
      if (spawned >= count) break;
    }
  }

  update(snapshot: MatchSnapshot, ballPos: Vec3, dtSec: number, reducedMotion: boolean): void {
    // Update Clear-Arc pulse.
    if (snapshot.mustClearArc) {
      this.clearArcRing.visible = true;
      this.clearArcMat.opacity = 0.38 + Math.sin(snapshot.simTimeSec * 7) * 0.2;
    } else {
      this.clearArcRing.visible = false;
    }

    // Spawn dust & rim spark bursts on gameplay events.
    if (!reducedMotion) {
      for (const ev of snapshot.events) {
        if ((ev.type === 'dribble_move' || ev.type === 'crossover_stumble') && ev.position) {
          this.spawnDustBurst(ev.position, 5);
        } else if (ev.type === 'swish' && ev.position) {
          this.spawnRimBurst(ev.position, 0x34d399, 10);
        } else if ((ev.type === 'dunk_flush' || ev.type === 'alley_oop') && ev.position) {
          this.spawnRimBurst(ev.position, 0xf97316, 16);
        } else if (ev.type === 'block_swat' && ev.position) {
          this.spawnRimBurst(ev.position, 0x38bdf8, 8);
        }
      }
    }

    // Update Pass Target Ring & Call-For-Pass indicator.
    const handler = snapshot.players.find((p) => p.hasBall);
    const targetPlayer =
      handler?.passTargetSlotId !== null && handler?.passTargetSlotId !== undefined
        ? snapshot.players.find((p) => p.slotId === handler.passTargetSlotId)
        : snapshot.ball.state === 'Pass' && snapshot.ball.targetSlotId !== null
          ? snapshot.players.find((p) => p.slotId === snapshot.ball.targetSlotId)
          : undefined;
    if (targetPlayer && snapshot.phase === 'live') {
      this.passTargetRing.visible = true;
      this.passTargetRing.position.set(targetPlayer.position.x, 0.018, targetPlayer.position.z);
      const pulse = 1 + Math.sin(snapshot.simTimeSec * 8) * 0.06;
      this.passTargetRing.scale.setScalar(pulse);
      this.passTargetMat.opacity = snapshot.ball.state === 'Pass' ? 0.92 : 0.68;
    } else {
      this.passTargetRing.visible = false;
    }

    const caller = snapshot.players.find((p) => p.callingForPass);
    if (caller && snapshot.phase === 'live') {
      this.callForPassRing.visible = true;
      this.callForPassRing.position.set(caller.position.x, 0.02, caller.position.z);
      this.callForPassMat.opacity = 0.45 + Math.sin(snapshot.simTimeSec * 14) * 0.3;
    } else {
      this.callForPassRing.visible = false;
    }

    // Update shot trail.
    for (let i = 0; i < this.trailMeshes.length; i += 1) {
      const m = this.trailMeshes[i];
      const mat = this.trailMats[i];
      if (!m.visible) continue;
      mat.opacity = Math.max(0, mat.opacity - dtSec * 2.6);
      m.scale.multiplyScalar(0.95);
      if (mat.opacity <= 0.02) m.visible = false;
    }

    if (snapshot.ball.state === 'Shot' && !reducedMotion) {
      const m = this.trailMeshes[this.trailCursor];
      const mat = this.trailMats[this.trailCursor];
      this.trailCursor = (this.trailCursor + 1) % this.trailMeshes.length;
      m.position.set(ballPos.x, ballPos.y, ballPos.z);
      m.scale.setScalar(1.0);
      m.visible = true;
      const shooter = snapshot.players.find((p) => p.slotId === snapshot.ball.shooterSlotId);
      mat.color.setHex(shooter?.onFire ? 0xfbbf24 : 0xf97316);
      mat.opacity = 0.65;
    }

    // Update dust particles.
    for (const p of this.dustPool) {
      if (p.life <= 0) continue;
      p.life -= dtSec;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.x += p.vx * dtSec;
      p.mesh.position.y += p.vy * dtSec;
      p.mesh.position.z += p.vz * dtSec;
      p.mesh.scale.addScalar(dtSec * 2.2);
      p.mat.opacity = (p.life / p.maxLife) * 0.42;
    }

    // Update rim spark particles & shockwave ring.
    if (this.impactRingLife > 0) {
      this.impactRingLife -= dtSec;
      if (this.impactRingLife <= 0) {
        this.impactRing.visible = false;
      } else {
        const prog = 1 - this.impactRingLife / 0.42;
        this.impactRing.scale.setScalar(1 + prog * 3.4);
        this.impactRingMat.opacity = (1 - prog) * 0.8;
      }
    }
    for (const p of this.sparkPool) {
      if (p.life <= 0) continue;
      p.life -= dtSec;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= 6.5 * dtSec;
      p.mesh.position.x += p.vx * dtSec;
      p.mesh.position.y += p.vy * dtSec;
      p.mesh.position.z += p.vz * dtSec;
      p.mesh.scale.setScalar(Math.max(0.2, p.life / p.maxLife));
      p.mat.opacity = (p.life / p.maxLife) * 0.95;
    }
  }

  dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) m.dispose();
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
