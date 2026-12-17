import RAPIER from '@dimforge/rapier3d-compat';
import { getBackboardFrontZ } from '../sim/court';
import type { CourtGeometryConfig, IBallPhysics, PhysicsBallState, TuningConfig, Vec3 } from '../sim/types';

let rapierInitPromise: Promise<void> | null = null;

export async function ensureRapierReady(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  await rapierInitPromise;
}

/**
 * Rapier3D rigid-body world for the basketball, floor, backboard, and 16-segment rim collider ring.
 */
export class BallPhysicsWorld implements IBallPhysics {
  private readonly world: RAPIER.World;
  private readonly ballBody: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly floorHandle: number;
  private readonly backboardHandle: number;
  private readonly rimHandles = new Set<number>();

  private bouncedFloor = false;
  private hitRim = false;
  private hitBackboard = false;

  static async create(geom: CourtGeometryConfig, tuning: TuningConfig): Promise<BallPhysicsWorld> {
    await ensureRapierReady();
    return new BallPhysicsWorld(geom, tuning);
  }

  constructor(geom: CourtGeometryConfig, tuning: TuningConfig) {
    this.world = new RAPIER.World({ x: 0, y: -Math.abs(tuning.gravity), z: 0 });
    this.world.timestep = 1 / (tuning.simHz * 4);
    this.world.maxCcdSubsteps = 4;

    // Static hardwood court floor (top surface at y = 0).
    const floorBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const floorDesc = RAPIER.ColliderDesc.cuboid(geom.width * 0.8, 0.25, geom.length * 0.8)
      .setTranslation(0, -0.25, geom.baselineZ + geom.length * 0.5)
      .setRestitution(tuning.ballRestitution)
      .setFriction(0.72);
    this.floorHandle = this.world.createCollider(floorDesc, floorBody).handle;

    // Static tempered-glass backboard.
    const boardBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const boardFrontZ = getBackboardFrontZ(geom);
    const boardCenterY = geom.backboardBottomY + geom.backboardHeight * 0.5;
    const boardCenterZ = boardFrontZ - geom.backboardThickness * 0.5;
    const boardDesc = RAPIER.ColliderDesc.cuboid(
      geom.backboardWidth * 0.5,
      geom.backboardHeight * 0.5,
      geom.backboardThickness * 0.5
    )
      .setTranslation(0, boardCenterY, boardCenterZ)
      .setRestitution(0.70)
      .setFriction(0.35);
    this.backboardHandle = this.world.createCollider(boardDesc, boardBody).handle;

    // 16-segment rim collider ring centered at (0, rimHeight, 0) for authentic rattles/bounces.
    const rimBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const segments = 16;
    for (let i = 0; i < segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const rx = Math.cos(angle) * geom.rimRadius;
      const rz = Math.sin(angle) * geom.rimRadius;
      const segDesc = RAPIER.ColliderDesc.ball(geom.rimTubeRadius)
        .setTranslation(rx, geom.rimHeight, rz)
        .setRestitution(0.64)
        .setFriction(0.16);
      const col = this.world.createCollider(segDesc, rimBody);
      this.rimHandles.add(col.handle);
    }

    // Slanted anti-wedge bracket bridging the back rim to backboard front so balls never lodge in the pocket.
    const backRimZ = -geom.rimRadius;
    const bracketGap = Math.max(0.05, backRimZ - boardFrontZ);
    const tiltHalf = 0.28; // ~32 deg downhill slope toward +Z (front of rim)
    const bracketDesc = RAPIER.ColliderDesc.cuboid(0.085, 0.028, bracketGap * 0.65)
      .setTranslation(0, geom.rimHeight + 0.015, (boardFrontZ + backRimZ) * 0.5)
      .setRotation({ x: Math.sin(tiltHalf), y: 0, z: 0, w: Math.cos(tiltHalf) })
      .setRestitution(0.62)
      .setFriction(0.10);
    const bracketCol = this.world.createCollider(bracketDesc, rimBody);
    this.rimHandles.add(bracketCol.handle);

    // Dynamic basketball body with continuous collision detection.
    const ballDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, geom.rimHeight + 1.0, 0)
      .setLinearDamping(tuning.ballLinearDamping)
      .setAngularDamping(tuning.ballAngularDamping)
      .setCcdEnabled(true)
      .setSoftCcdPrediction(0.12);
    this.ballBody = this.world.createRigidBody(ballDesc);

    const ballColliderDesc = RAPIER.ColliderDesc.ball(tuning.ballRadius)
      .setMass(tuning.ballMass)
      .setRestitution(tuning.ballRestitution)
      .setFriction(0.6)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    this.ballCollider = this.world.createCollider(ballColliderDesc, this.ballBody);
  }

  setGravity(gravityY: number): void {
    this.world.gravity = { x: 0, y: gravityY, z: 0 };
  }

  setRestitution(restitution: number): void {
    this.ballCollider.setRestitution(restitution);
  }

  resetBall(position: Vec3, velocity: Vec3, angularVelocity: Vec3 = { x: 0, y: 0, z: 0 }): void {
    this.ballBody.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.ballBody.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
    this.ballBody.setAngvel(
      { x: angularVelocity.x, y: angularVelocity.y, z: angularVelocity.z },
      true
    );
    this.ballBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.bouncedFloor = false;
    this.hitRim = false;
    this.hitBackboard = false;
  }

  step(dtSec: number): void {
    const substeps = 4;
    this.world.timestep = dtSec / substeps;
    this.bouncedFloor = false;
    this.hitRim = false;
    this.hitBackboard = false;

    for (let s = 0; s < substeps; s += 1) {
      this.world.step();

      // Check active contact pairs with the basketball collider across each substep.
      this.world.contactPairsWith(this.ballCollider, (other) => {
        const h = other.handle;
        if (h === this.floorHandle) {
          this.bouncedFloor = true;
        } else if (h === this.backboardHandle) {
          this.hitBackboard = true;
        } else if (this.rimHandles.has(h)) {
          this.hitRim = true;
        }
      });
    }
  }

  getBallState(): PhysicsBallState {
    const t = this.ballBody.translation();
    const v = this.ballBody.linvel();
    const r = this.ballBody.rotation();
    return {
      position: { x: t.x, y: t.y, z: t.z },
      velocity: { x: v.x, y: v.y, z: v.z },
      rotation: { x: r.x, y: r.y, z: r.z, w: r.w },
      bouncedFloor: this.bouncedFloor,
      hitRim: this.hitRim,
      hitBackboard: this.hitBackboard,
    };
  }

  dispose(): void {
    this.world.free();
  }
}
