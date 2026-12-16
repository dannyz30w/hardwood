import { FIXED_DT } from '../core/loop';
import { SeededRng } from '../core/rng';
import { clampToCourt, getCheckBallSpot } from './court';
import type {
  BallSnapshot,
  IBallPhysics,
  MatchConfig,
  MatchPhase,
  MatchSnapshot,
  PlayerCommand,
  PlayerSnapshot,
  SimEvent,
  TeamId,
  TuningConfig,
  Vec3,
} from './types';

function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

/**
 * Pure deterministic 60 Hz simulation kernel.
 * Zero Three.js / DOM / WebAudio dependencies.
 */
export class Simulation {
  private readonly config: MatchConfig;
  private tuning: TuningConfig;
  private readonly physics: IBallPhysics | null;
  private readonly rng: SeededRng;

  private tick = 0;
  private simTimeSec = 0;
  private phase: MatchPhase = 'live';
  private scores: [number, number] = [0, 0];
  private offenseTeam: TeamId = 0;
  private winnerTeam: TeamId | null = null;
  private players: PlayerSnapshot[] = [];
  private ball!: BallSnapshot;
  private events: SimEvent[] = [];

  private demoIdleTicks = 0;

  constructor(config: MatchConfig, tuning: TuningConfig, physics: IBallPhysics | null = null) {
    this.config = config;
    this.tuning = { ...tuning };
    this.physics = physics;
    this.rng = new SeededRng(config.seed);
    this.initEntities();
  }

  updateTuning(patch: Partial<TuningConfig>): void {
    this.tuning = { ...this.tuning, ...patch };
    if (this.physics?.setGravity && patch.gravity !== undefined) {
      this.physics.setGravity(-Math.abs(patch.gravity));
    }
    if (this.physics?.setRestitution && patch.ballRestitution !== undefined) {
      this.physics.setRestitution(patch.ballRestitution);
    }
  }

  reset(seed = this.config.seed): void {
    this.rng.setState(seed);
    this.tick = 0;
    this.simTimeSec = 0;
    this.phase = 'live';
    this.scores = [0, 0];
    this.offenseTeam = 0;
    this.winnerTeam = null;
    this.demoIdleTicks = 0;
    this.events = [];
    this.initEntities();
  }

  resetDemoBallDrop(): void {
    const startPos = this.computeDemoDropPosition();
    const startVel = {
      x: this.rng.range(-0.18, 0.18),
      y: 0.4,
      z: this.rng.range(0.08, 0.28),
    };
    this.ball.state = 'Free';
    this.ball.position = cloneVec3(startPos);
    this.ball.velocity = cloneVec3(startVel);
    this.ball.ownerSlotId = null;
    this.ball.targetSlotId = null;
    this.demoIdleTicks = 0;
    this.physics?.resetBall(startPos, startVel);
  }

  private computeDemoDropPosition(): Vec3 {
    // Drop slightly above the rim so M0 demonstrates rim collider interaction & hardwood bounce.
    return {
      x: this.rng.range(-0.14, 0.14),
      y: this.config.courtGeometry.rimHeight + 1.1,
      z: this.rng.range(-0.08, 0.16),
    };
  }

  private initEntities(): void {
    const checkSpot = getCheckBallSpot(this.config.courtGeometry);
    this.players = this.config.slots.map((slot, index) => {
      const teamSide = slot.team === 0 ? -1 : 1;
      const laneOffset = (index - (this.config.slots.length - 1) * 0.5) * 1.4;
      const clamped = clampToCourt(
        laneOffset,
        checkSpot.z + teamSide * 1.1,
        this.tuning.playerRadius,
        this.config.courtGeometry
      );
      return {
        slotId: slot.slotId,
        team: slot.team,
        control: slot.control,
        bodyType: slot.bodyType,
        archetype: slot.archetype,
        position: { x: clamped.x, y: 0, z: clamped.z },
        velocity: { x: 0, y: 0, z: 0 },
        facingYaw: slot.team === 0 ? Math.PI : 0,
        actionState: 'idle',
        actionTimer: 0,
        hasBall: false,
        heat: 0,
        onFire: false,
        shotMeterProgress: null,
        lastTimingGrade: null,
      };
    });

    const initialPos = this.computeDemoDropPosition();
    const initialVel = { x: 0.08, y: 0, z: 0.15 };
    this.ball = {
      state: 'Free',
      position: cloneVec3(initialPos),
      velocity: cloneVec3(initialVel),
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      ownerSlotId: null,
      targetSlotId: null,
    };
    this.physics?.resetBall(initialPos, initialVel);
  }

  /**
   * Advances simulation by exactly one fixed 60 Hz step.
   */
  step(commands: readonly PlayerCommand[]): void {
    this.tick += 1;
    this.simTimeSec = this.tick * FIXED_DT;
    this.events = [];

    // Update player slots deterministically (ready for M1 capsule movement & controls).
    for (const player of this.players) {
      const cmd = commands.find((c) => c.slotId === player.slotId);
      if (cmd) {
        const mag = Math.hypot(cmd.moveX, cmd.moveZ);
        const normX = mag > 1 ? cmd.moveX / mag : cmd.moveX;
        const normZ = mag > 1 ? cmd.moveZ / mag : cmd.moveZ;
        const topSpeed = cmd.sprint ? this.tuning.playerSprintSpeed : this.tuning.playerWalkSpeed;
        const targetVx = normX * topSpeed;
        const targetVz = normZ * topSpeed;
        const accel = mag > 0.05 ? this.tuning.playerAccel : this.tuning.playerDecel;
        const blend = Math.min(1, accel * FIXED_DT);

        player.velocity.x += (targetVx - player.velocity.x) * blend;
        player.velocity.z += (targetVz - player.velocity.z) * blend;
        const nextX = player.position.x + player.velocity.x * FIXED_DT;
        const nextZ = player.position.z + player.velocity.z * FIXED_DT;
        const clamped = clampToCourt(nextX, nextZ, this.tuning.playerRadius, this.config.courtGeometry);
        player.position.x = clamped.x;
        player.position.z = clamped.z;
        if (Math.hypot(player.velocity.x, player.velocity.z) > 0.15) {
          player.facingYaw = Math.atan2(player.velocity.x, player.velocity.z);
          player.actionState = cmd.sprint ? 'sprint' : 'move';
        } else {
          player.actionState = 'idle';
        }
      }
    }

    this.stepBall(FIXED_DT);
  }

  private stepBall(dt: number): void {
    if (this.physics) {
      this.physics.step(dt);
      const state = this.physics.getBallState();
      this.ball.position = cloneVec3(state.position);
      this.ball.velocity = cloneVec3(state.velocity);
      this.ball.rotation = { ...state.rotation };
      if (state.bouncedFloor) {
        this.events.push({
          tick: this.tick,
          type: 'ball_bounce',
          position: cloneVec3(state.position),
          intensity: Math.min(1, Math.abs(state.velocity.y) / 6),
        });
      }
      if (state.hitRim) {
        this.events.push({
          tick: this.tick,
          type: 'rim_hit',
          position: cloneVec3(state.position),
        });
      }
      if (state.hitBackboard) {
        this.events.push({
          tick: this.tick,
          type: 'backboard_hit',
          position: cloneVec3(state.position),
        });
      }
    } else {
      // Pure analytical fallback used in zero-WASM headless soak/unit tests.
      this.ball.velocity.y -= this.tuning.gravity * dt;
      this.ball.position.x += this.ball.velocity.x * dt;
      this.ball.position.y += this.ball.velocity.y * dt;
      this.ball.position.z += this.ball.velocity.z * dt;

      const r = this.tuning.ballRadius;
      if (this.ball.position.y <= r) {
        this.ball.position.y = r;
        if (this.ball.velocity.y < 0) {
          this.ball.velocity.y = -this.ball.velocity.y * this.tuning.ballRestitution;
          this.ball.velocity.x *= 0.94;
          this.ball.velocity.z *= 0.94;
          if (Math.abs(this.ball.velocity.y) > 0.4) {
            this.events.push({
              tick: this.tick,
              type: 'ball_bounce',
              position: cloneVec3(this.ball.position),
            });
          }
        }
      }

      const clamped = clampToCourt(
        this.ball.position.x,
        this.ball.position.z,
        r,
        this.config.courtGeometry
      );
      if (clamped.x !== this.ball.position.x) {
        this.ball.position.x = clamped.x;
        this.ball.velocity.x *= -0.7;
      }
      if (clamped.z !== this.ball.position.z) {
        this.ball.position.z = clamped.z;
        this.ball.velocity.z *= -0.7;
      }
    }

    // In M0 proof-of-life mode, re-drop the ball smoothly once it settles on the floor.
    const speed = Math.hypot(this.ball.velocity.x, this.ball.velocity.y, this.ball.velocity.z);
    if (this.ball.position.y <= this.tuning.ballRadius + 0.04 && speed < 0.28) {
      this.demoIdleTicks += 1;
      if (this.demoIdleTicks >= 90) {
        this.resetDemoBallDrop();
      }
    } else {
      this.demoIdleTicks = 0;
    }
  }

  getSnapshot(): MatchSnapshot {
    return {
      tick: this.tick,
      simTimeSec: this.simTimeSec,
      phase: this.phase,
      mode: this.config.mode,
      courtId: this.config.courtId,
      rulesetId: this.config.rulesetId,
      scores: [this.scores[0], this.scores[1]],
      offenseTeam: this.offenseTeam,
      clockSec: null,
      shotClockSec: null,
      winnerTeam: this.winnerTeam,
      ball: {
        state: this.ball.state,
        position: cloneVec3(this.ball.position),
        velocity: cloneVec3(this.ball.velocity),
        rotation: { ...this.ball.rotation },
        ownerSlotId: this.ball.ownerSlotId,
        targetSlotId: this.ball.targetSlotId,
      },
      players: this.players.map((p) => ({
        ...p,
        position: cloneVec3(p.position),
        velocity: cloneVec3(p.velocity),
      })),
      events: this.events.map((e) => ({
        ...e,
        position: e.position ? cloneVec3(e.position) : undefined,
      })),
    };
  }
}
