import archetypesData from '../data/archetypes.json';
import { FIXED_DT } from '../core/loop';
import { SeededRng } from '../core/rng';
import { clampToCourt, distanceToRim2D, getBackboardFrontZ, getRimCenter, isThreePointLocation } from './court';
import { applyPlayerLocomotion, classifyDribbleMove, resolveSoftCollisions } from './movement';
import { checkPassInterception, findPassTarget, solvePassArc } from './passing';
import { checkRulesetWinner, computeShotPoints, getCheckBallPositions, hasClearedArc, resolveRuleset } from './rules';
import {
  computeContest,
  computeGreenWindow,
  computeMakeChance,
  evaluateTimingGrade,
  getShotGatherDuration,
  selectShotType,
  solveShotArc,
} from './shooting';
import type {
  ArchetypeConfig,
  ArchetypeId,
  ArchetypeRatings,
  BallSnapshot,
  ControlType,
  DribbleMoveType,
  IBallPhysics,
  MatchConfig,
  MatchPhase,
  MatchSnapshot,
  PassType,
  PlayerCommand,
  PlayerSnapshot,
  RulesetConfig,
  ShotOutcome,
  ShotType,
  SimEvent,
  TeamId,
  TuningConfig,
  Vec3,
} from './types';

function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

interface InternalPlayer extends PlayerSnapshot {
  ratings: ArchetypeRatings;
  shotHoldSec: number;
  shotGatherDuration: number;
  shotSprintHeld: boolean;
  shotSelectedType: ShotType;
  dribbleCooldownSec: number;
  moveDirX: number;
  moveDirZ: number;
  fireTimerSec: number;
  jumpStartY: number;
  jumpPeakY: number;
  jumpTotalSec: number;
  passHoldSec: number;
  callingForPassTimerSec: number;
}

interface ActivePassFlight {
  startPos: Vec3;
  velocity: Vec3;
  elapsedSec: number;
  flightTimeSec: number;
  passType: PassType;
  passerSlotId: number;
  targetSlotId: number;
  targetTeam: TeamId;
  targetPoint: Vec3;
  isAlleyOop: boolean;
}

interface ActiveShotFlight {
  startPos: Vec3;
  velocity: Vec3;
  elapsedSec: number;
  flightTimeSec: number;
  outcome: ShotOutcome;
  shotType: ShotType;
  shooterSlotId: number;
  shooterTeam: TeamId;
  points: number;
  isThree: boolean;
  blocked: boolean;
}

function getArchetypeRatings(id: ArchetypeId): ArchetypeRatings {
  const map = archetypesData.archetypes as Record<ArchetypeId, ArchetypeConfig>;
  return map[id]?.ratings ?? map.playmaker.ratings;
}

/**
 * Pure deterministic 60 Hz simulation kernel for HARDWOOD.
 * Zero Three.js / DOM / WebAudio imports.
 */
export class Simulation {
  private readonly config: MatchConfig;
  private readonly ruleset: RulesetConfig;
  private tuning: TuningConfig;
  private readonly physics: IBallPhysics | null;
  private readonly rng: SeededRng;

  private tick = 0;
  private simTimeSec = 0;
  private phase: MatchPhase = 'check_ball';
  private phaseTimerSec = 0;
  private scores: [number, number] = [0, 0];
  private offenseTeam: TeamId = 0;
  private mustClearArc = false;
  private half = 1;
  private clockSec: number | null = null;
  private shotClockSec: number | null = null;
  private readonly shotClockLimit: number | null;
  private winnerTeam: TeamId | null = null;
  private hitStopTicks = 0;
  private rimShake = 0;
  private bannerText: string | null = null;

  private players: InternalPlayer[] = [];
  private ball!: BallSnapshot;
  private activeShot: ActiveShotFlight | null = null;
  private activePass: ActivePassFlight | null = null;
  private lastPasserSlotId: number | null = null;
  private lastPasserTeam: TeamId | null = null;
  private lastPassCatchTick = -9999;
  private freeBallGraceSec = 0;
  private rimStuckSec = 0;
  private freeHighBallSec = 0;
  private demoIdleTicks = 0;
  private events: SimEvent[] = [];

  constructor(config: MatchConfig, tuning: TuningConfig, physics: IBallPhysics | null = null) {
    this.config = config;
    this.ruleset = resolveRuleset(config.rulesetId, config.ruleset);
    this.shotClockLimit = config.shotClockSec !== undefined ? config.shotClockSec : this.ruleset.shotClockSec;
    this.tuning = { ...tuning };
    this.physics = physics;
    this.rng = new SeededRng(config.seed);
    this.reset(config.seed);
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

  setSlotControl(slotId: number, control: ControlType): void {
    const slotCfg = this.config.slots.find((s) => s.slotId === slotId);
    if (slotCfg) slotCfg.control = control;
    const player = this.players.find((p) => p.slotId === slotId);
    if (player) player.control = control;
  }

  reset(seed = this.config.seed): void {
    this.rng.setState(seed);
    this.tick = 0;
    this.simTimeSec = 0;
    this.scores = [0, 0];
    this.offenseTeam = 0;
    this.mustClearArc = false;
    this.half = 1;
    this.clockSec = this.ruleset.halfDurationSec;
    this.shotClockSec = this.shotClockLimit;
    this.winnerTeam = null;
    this.hitStopTicks = 0;
    this.rimShake = 0;
    this.activeShot = null;
    this.activePass = null;
    this.lastPasserSlotId = null;
    this.lastPasserTeam = null;
    this.lastPassCatchTick = -9999;
    this.freeBallGraceSec = 0;
    this.rimStuckSec = 0;
    this.freeHighBallSec = 0;
    this.demoIdleTicks = 0;
    this.events = [];

    this.initPlayers();

    if (this.config.demoMode) {
      this.phase = 'live';
      this.bannerText = null;
      this.resetDemoBallDrop();
    } else if (this.config.mode === 'practice') {
      this.phase = 'live';
      this.bannerText = 'SHOT LAB';
      this.giveBallToSlot(this.players[0]?.slotId ?? 0);
      this.positionForCheckBall(true);
    } else {
      this.startCheckBall(0, 'CHECK BALL');
    }
  }

  forceFinish(winnerTeam: TeamId): void {
    this.winnerTeam = winnerTeam;
    this.phase = 'finished';
    this.bannerText = `TEAM ${winnerTeam + 1} WINS`;
    this.events.push({ tick: this.tick, type: 'match_end', team: winnerTeam });
  }

  resetDemoBallDrop(): void {
    const startPos = {
      x: this.rng.range(-0.14, 0.14),
      y: this.config.courtGeometry.rimHeight + 1.1,
      z: this.rng.range(-0.08, 0.16),
    };
    const startVel = {
      x: this.rng.range(-0.18, 0.18),
      y: 0.4,
      z: this.rng.range(0.08, 0.28),
    };
    this.ball = {
      state: 'Free',
      position: cloneVec3(startPos),
      velocity: cloneVec3(startVel),
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      ownerSlotId: null,
      targetSlotId: null,
      passType: null,
      passerSlotId: null,
      isAlleyOop: false,
      shotOutcome: null,
      shotType: null,
      shooterSlotId: null,
      shotIsThree: false,
    };
    for (const p of this.players) p.hasBall = false;
    this.demoIdleTicks = 0;
    this.physics?.resetBall(startPos, startVel);
  }

  private initPlayers(): void {
    this.players = this.config.slots.map((slot) => ({
      slotId: slot.slotId,
      team: slot.team,
      control: slot.control,
      bodyType: slot.bodyType,
      archetype: slot.archetype,
      ratings: getArchetypeRatings(slot.archetype),
      position: { x: 0, y: 0, z: 7.4 },
      velocity: { x: 0, y: 0, z: 0 },
      facingYaw: Math.PI,
      actionState: 'idle',
      actionTimer: 0,
      hasBall: false,
      dribbleHand: 'right',
      dribblePhase: 0,
      dribbleMoveType: 'none',
      jumpY: 0,
      stamina: 1,
      heat: 0,
      onFire: false,
      shotMeterProgress: null,
      shotMeterGreenStart: 0.64,
      shotMeterGreenEnd: 0.80,
      lastTimingGrade: null,
      lastMakeChance: null,
      lastContest: null,
      lastShotType: null,
      passTargetSlotId: null,
      callingForPass: false,
      stats: {
        points: 0,
        fgm: 0,
        fga: 0,
        threesMade: 0,
        threesAtt: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        rebounds: 0,
      },
      shotHoldSec: 0,
      shotGatherDuration: 0.6,
      shotSprintHeld: false,
      shotSelectedType: 'jumper',
      dribbleCooldownSec: 0,
      moveDirX: 0,
      moveDirZ: 0,
      fireTimerSec: 0,
      jumpStartY: 0,
      jumpPeakY: 0,
      jumpTotalSec: 0,
      passHoldSec: 0,
      callingForPassTimerSec: 0,
    }));

    this.ball = {
      state: 'Held',
      position: { x: 0, y: 1.0, z: 7.4 },
      velocity: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      ownerSlotId: null,
      targetSlotId: null,
      passType: null,
      passerSlotId: null,
      isAlleyOop: false,
      shotOutcome: null,
      shotType: null,
      shooterSlotId: null,
      shotIsThree: false,
    };
  }

  private positionForCheckBall(isPractice = false): void {
    const offPlayers = this.players.filter((p) => p.team === this.offenseTeam);
    const defPlayers = this.players.filter((p) => p.team !== this.offenseTeam);
    const spots = getCheckBallPositions(
      this.config.courtGeometry,
      offPlayers.length,
      defPlayers.length
    );

    offPlayers.forEach((p, idx) => {
      const s = spots.offense[idx] ?? { x: 0, y: 0, z: 7.6 };
      p.position = cloneVec3(s);
      p.velocity = { x: 0, y: 0, z: 0 };
      p.facingYaw = Math.PI;
      p.actionState = 'idle';
      p.actionTimer = 0;
      p.jumpY = 0;
      p.shotMeterProgress = null;
      p.shotHoldSec = 0;
      p.dribbleMoveType = 'none';
    });

    if (!isPractice) {
      defPlayers.forEach((p, idx) => {
        const s = spots.defense[idx] ?? { x: 0, y: 0, z: 6.1 };
        p.position = cloneVec3(s);
        p.velocity = { x: 0, y: 0, z: 0 };
        p.facingYaw = 0;
        p.actionState = 'idle';
        p.actionTimer = 0;
        p.jumpY = 0;
        p.shotMeterProgress = null;
        p.shotHoldSec = 0;
        p.dribbleMoveType = 'none';
      });
    }
  }

  private startCheckBall(offenseTeam: TeamId, banner = 'CHECK BALL'): void {
    this.offenseTeam = offenseTeam;
    this.mustClearArc = false;
    this.phase = 'check_ball';
    this.phaseTimerSec = this.tuning.checkBallDurationSec;
    this.shotClockSec = this.shotClockLimit;
    this.activeShot = null;
    this.activePass = null;
    this.lastPasserSlotId = null;
    this.lastPasserTeam = null;
    this.rimStuckSec = 0;
    this.freeHighBallSec = 0;
    this.bannerText = banner;
    this.positionForCheckBall(false);
    const handler = this.players.find((p) => p.team === offenseTeam) ?? this.players[0];
    if (handler) {
      this.giveBallToSlot(handler.slotId);
    }
    this.events.push({ tick: this.tick, type: 'check_ball', team: offenseTeam });
  }

  private giveBallToSlot(slotId: number): void {
    for (const p of this.players) {
      p.hasBall = p.slotId === slotId;
      if (!p.hasBall) {
        p.shotMeterProgress = null;
        p.shotHoldSec = 0;
      }
    }
    const owner = this.players.find((p) => p.slotId === slotId);
    this.ball.state = 'Dribble';
    this.ball.ownerSlotId = slotId;
    this.ball.targetSlotId = null;
    this.ball.passType = null;
    this.ball.passerSlotId = null;
    this.ball.isAlleyOop = false;
    this.ball.shotOutcome = null;
    this.ball.shotType = null;
    this.ball.shooterSlotId = null;
    this.activeShot = null;
    this.activePass = null;
    this.rimStuckSec = 0;
    this.freeHighBallSec = 0;
    if (owner) {
      this.syncBallToHandler(owner);
    }
  }

  step(commands: readonly PlayerCommand[]): void {
    this.tick += 1;
    this.simTimeSec = this.tick * FIXED_DT;
    this.events = [];

    if (this.rimShake > 0) {
      this.rimShake = Math.max(0, this.rimShake - this.tuning.rimShakeDecay * FIXED_DT);
    }

    if (this.hitStopTicks > 0) {
      this.hitStopTicks -= 1;
      return;
    }

    if (this.config.demoMode) {
      this.stepDemoBall(FIXED_DT);
      return;
    }

    if (this.phase === 'finished') {
      return;
    }

    // Update Fire timers regardless of phase (except finished).
    for (const p of this.players) {
      if (p.onFire) {
        p.fireTimerSec -= FIXED_DT;
        p.heat = Math.max(0, p.fireTimerSec / this.tuning.fireDurationSec);
        if (p.fireTimerSec <= 0) {
          p.onFire = false;
          p.heat = 0;
        }
      }
    }

    if (this.phase === 'check_ball') {
      this.phaseTimerSec -= FIXED_DT;
      if (this.phaseTimerSec <= 0) {
        this.phase = 'live';
        this.bannerText = this.mustClearArc ? 'CLEAR ARC' : null;
      }
      return;
    }

    if (this.phase === 'scored') {
      this.phaseTimerSec -= FIXED_DT;
      this.stepFreeBallPhysics(FIXED_DT);
      if (this.phaseTimerSec <= 0) {
        if (this.config.mode === 'practice') {
          this.phase = 'live';
          this.bannerText = 'SHOT LAB';
          const shooter = this.players[0];
          if (shooter) this.giveBallToSlot(shooter.slotId);
        } else {
          const nextOffense: TeamId = this.ruleset.checkBallAfterMake
            ? ((this.offenseTeam === 0 ? 1 : 0) as TeamId)
            : this.offenseTeam;
          this.startCheckBall(nextOffense, 'CHECK BALL');
        }
      }
      return;
    }

    // --- LIVE PHASE ---
    this.stepClocks();
    if (this.phase !== 'live') return;

    this.stepPlayers(commands, FIXED_DT);
    resolveSoftCollisions(this.players, this.tuning, this.config.courtGeometry);
    this.stepBallLive(FIXED_DT);
  }

  private stepClocks(): void {
    if (this.config.mode === 'practice') return;

    if (this.clockSec !== null) {
      this.clockSec = Math.max(0, this.clockSec - FIXED_DT);
      if (this.clockSec <= 0) {
        if (this.ruleset.halves !== null && this.half < this.ruleset.halves) {
          this.half += 1;
          this.clockSec = this.ruleset.halfDurationSec;
          this.events.push({ tick: this.tick, type: 'half_end' });
          this.startCheckBall((this.half % 2) as TeamId, `HALF ${this.half}`);
          return;
        }
        // End of regulation or OT.
        if (this.scores[0] !== this.scores[1]) {
          const winner: TeamId = this.scores[0] > this.scores[1] ? 0 : 1;
          this.forceFinish(winner);
          return;
        }
        // Tied at buzzer -> 60s sudden-pace overtime!
        this.half += 1;
        this.clockSec = 60;
        this.startCheckBall(this.offenseTeam, 'OVERTIME');
        return;
      }
    }

    if (this.shotClockSec !== null && this.ball.state !== 'Shot') {
      this.shotClockSec = Math.max(0, this.shotClockSec - FIXED_DT);
      if (this.shotClockSec <= 0) {
        this.events.push({ tick: this.tick, type: 'shot_clock_violation', team: this.offenseTeam });
        const nextTeam: TeamId = this.offenseTeam === 0 ? 1 : 0;
        this.startCheckBall(nextTeam, 'SHOT CLOCK');
      }
    }
  }

  private stepPlayers(commands: readonly PlayerCommand[], dt: number): void {
    for (const p of this.players) {
      const cmd = commands.find((c) => c.slotId === p.slotId);
      const moveX = cmd?.moveX ?? 0;
      const moveZ = cmd?.moveZ ?? 0;
      const sprint = cmd?.sprint ?? false;

      if (p.dribbleCooldownSec > 0) {
        p.dribbleCooldownSec = Math.max(0, p.dribbleCooldownSec - dt);
      }
      if (p.callingForPassTimerSec > 0) {
        p.callingForPassTimerSec = Math.max(0, p.callingForPassTimerSec - dt);
      }
      p.callingForPass = p.callingForPassTimerSec > 0;

      if (p.hasBall) {
        const mates = this.players.filter((m) => m.team === p.team && m.slotId !== p.slotId);
        p.passTargetSlotId = findPassTarget(p, mates, moveX, moveZ)?.slotId ?? null;
      } else {
        p.passTargetSlotId = null;
        p.passHoldSec = 0;
      }

      // Advance vertical jump arc for shots, blocks, and rebounds.
      if (p.jumpTotalSec > 0) {
        const u = 1 - Math.max(0, p.actionTimer) / p.jumpTotalSec;
        if (p.actionState === 'shoot_release') {
          if (u < 0.22) {
            const rise = Math.sin((u / 0.22) * Math.PI * 0.5);
            p.jumpY = p.jumpStartY + (p.jumpPeakY - p.jumpStartY) * rise;
          } else {
            const fallT = (u - 0.22) / 0.78;
            p.jumpY = Math.max(0, p.jumpPeakY * (1 - fallT * fallT));
          }
        } else if (u < 0.12) {
          p.jumpY = 0;
        } else {
          const airU = (u - 0.12) / 0.88;
          p.jumpY = Math.max(0, Math.sin(Math.min(1, airU) * Math.PI) * p.jumpPeakY);
        }
      } else {
        p.jumpY = 0;
      }

      // Update live green timing zone preview for offense UI/AI.
      if (p.hasBall && p.actionState !== 'shoot_gather') {
        const previewType = selectShotType(p, sprint, this.config.courtGeometry);
        const defenders = this.players.filter((d) => d.team !== p.team);
        const contest = computeContest(p, defenders, this.config.courtGeometry, this.tuning);
        const win = computeGreenWindow(p.ratings, previewType, contest, p.onFire, this.tuning);
        p.shotMeterGreenStart = win.start;
        p.shotMeterGreenEnd = win.end;
      }

      // Handle timed states first.
      if (p.actionTimer > 0) {
        p.actionTimer = Math.max(0, p.actionTimer - dt);

        if (p.actionState === 'dribble_move') {
          const spd =
            p.dribbleMoveType === 'step_back'
              ? this.tuning.stepBackSpeed
              : p.dribbleMoveType === 'spin'
                ? this.tuning.spinSpeed
                : this.tuning.crossoverSpeed;
          const nextX = p.position.x + p.moveDirX * spd * dt;
          const nextZ = p.position.z + p.moveDirZ * spd * dt;
          const c = clampToCourt(nextX, nextZ, this.tuning.playerRadius, this.config.courtGeometry);
          p.position.x = c.x;
          p.position.z = c.z;
          p.velocity.x = p.moveDirX * spd;
          p.velocity.z = p.moveDirZ * spd;
          if (p.actionTimer <= 0) {
            p.actionState = 'idle';
            p.dribbleMoveType = 'none';
          }
          this.checkArcCleared(p);
          continue;
        }

        if (p.actionState === 'slide') {
          const nextX = p.position.x + p.moveDirX * this.tuning.slideSpeed * dt;
          const nextZ = p.position.z + p.moveDirZ * this.tuning.slideSpeed * dt;
          const c = clampToCourt(nextX, nextZ, this.tuning.playerRadius, this.config.courtGeometry);
          p.position.x = c.x;
          p.position.z = c.z;
          if (p.actionTimer <= 0) p.actionState = 'idle';
          continue;
        }

        if (p.actionState === 'steal_swipe' || p.actionState === 'stumble' || p.actionState === 'pump_fake') {
          p.velocity.x *= 0.85;
          p.velocity.z *= 0.85;
          if (p.actionTimer <= 0) p.actionState = 'idle';
          continue;
        }

        if (p.actionState === 'block_jump' || p.actionState === 'rebound_jump') {
          applyPlayerLocomotion(p, moveX * 0.4, moveZ * 0.4, false, true, dt, this.tuning, this.config.courtGeometry);
          if (p.actionTimer <= 0) {
            p.actionState = 'idle';
            p.jumpY = 0;
            p.jumpStartY = 0;
            p.jumpPeakY = 0;
            p.jumpTotalSec = 0;
          }
          continue;
        }

        if (p.actionState === 'shoot_release') {
          p.velocity.x *= 0.88;
          p.velocity.z *= 0.88;
          if (p.actionTimer <= 0) {
            p.actionState = 'idle';
            p.jumpY = 0;
            p.jumpStartY = 0;
            p.jumpPeakY = 0;
            p.jumpTotalSec = 0;
          }
          continue;
        }
      }

      // --- SHOT GATHER / PUMP FAKE ---
      if (p.hasBall && p.actionState === 'shoot_gather') {
        p.shotHoldSec += dt;
        const progress = Math.min(1, p.shotHoldSec / Math.max(0.1, p.shotGatherDuration));
        p.shotMeterProgress = progress;
        const gatherPeak =
          p.shotSelectedType === 'dunk'
            ? 1.02
            : p.shotSelectedType === 'layup' || p.shotSelectedType === 'floater'
              ? 0.72
              : p.shotSelectedType === 'set_shot'
                ? 0.34
                : 0.56;
        if (progress < 0.30) {
          p.jumpY = 0;
        } else {
          const riseU = (progress - 0.30) / 0.70;
          p.jumpY = Math.sin(riseU * Math.PI * 0.5) * gatherPeak;
        }
        p.velocity.x *= 0.88;
        p.velocity.z *= 0.88;

        const defenders = this.players.filter((d) => d.team !== p.team);
        const contest = computeContest(p, defenders, this.config.courtGeometry, this.tuning);
        const win = computeGreenWindow(p.ratings, p.shotSelectedType, contest, p.onFire, this.tuning);
        p.shotMeterGreenStart = win.start;
        p.shotMeterGreenEnd = win.end;

        const released = cmd?.actionAReleased || !cmd?.actionAHeld || progress >= 1.0;
        if (released) {
          if (p.shotHoldSec <= this.tuning.pumpFakeMaxHoldSec && progress < 0.35 && cmd?.actionAReleased) {
            // Tap Action A -> Pump Fake!
            p.actionState = 'pump_fake';
            p.actionTimer = this.tuning.pumpFakeDurationSec;
            p.shotMeterProgress = null;
            p.shotHoldSec = 0;
            p.jumpY = 0;
            this.events.push({ tick: this.tick, type: 'pump_fake', slotId: p.slotId, position: cloneVec3(p.position) });
          } else {
            // Release shot -> decide first, then animate!
            this.releaseShot(p, progress, contest, win);
          }
        }
        continue;
      }

      // --- OFFENSE COMMANDS ---
      if (p.hasBall) {
        const teammates = this.players.filter((m) => m.team === p.team && m.slotId !== p.slotId);
        if (teammates.length > 0 && (cmd?.actionBPressed || p.passHoldSec > 0)) {
          p.passHoldSec += dt;
          if (cmd?.actionBReleased || !cmd?.actionBHeld || p.passHoldSec >= 0.24) {
            const passType: PassType = p.passHoldSec >= 0.19 ? 'lob' : 'chest';
            p.passHoldSec = 0;
            if (this.throwPass(p, moveX, moveZ, passType)) {
              continue;
            }
          }
        }

        // Must clear the 3pt arc before shooting!
        if (cmd?.actionAPressed && !this.mustClearArc) {
          p.actionState = 'shoot_gather';
          p.shotHoldSec = 0;
          p.shotSprintHeld = sprint;
          p.shotSelectedType = selectShotType(p, sprint, this.config.courtGeometry);
          p.shotGatherDuration = getShotGatherDuration(p.shotSelectedType, this.tuning);
          p.shotMeterProgress = 0;
          // Face rim cleanly on gather.
          const rim = getRimCenter(this.config.courtGeometry);
          p.facingYaw = Math.atan2(rim.x - p.position.x, rim.z - p.position.z);
          continue;
        }

        if (cmd?.actionCPressed && p.dribbleCooldownSec <= 0) {
          this.triggerDribbleMove(p, moveX, moveZ);
          continue;
        }

        applyPlayerLocomotion(p, moveX, moveZ, sprint, false, dt, this.tuning, this.config.courtGeometry);
        const speed = Math.hypot(p.velocity.x, p.velocity.z);
        p.actionState = speed > 0.2 ? (sprint ? 'sprint' : 'move') : 'idle';

        // Advance procedural dribble phase synced to speed.
        const rate = sprint ? this.tuning.dribbleRateSprint : this.tuning.dribbleRateWalk;
        const prevPhase = p.dribblePhase;
        p.dribblePhase = (p.dribblePhase + dt * rate * (0.6 + speed * 0.14)) % 1;
        if (p.dribblePhase < prevPhase) {
          this.events.push({
            tick: this.tick,
            type: 'dribble_bounce',
            slotId: p.slotId,
            position: cloneVec3(p.position),
          });
        }

        this.checkArcCleared(p);
        continue;
      }

      // --- OFF-BALL TEAMMATE COMMANDS (call for pass / offensive rebound jump / cut) ---
      if (p.team === this.offenseTeam) {
        if (cmd?.actionAPressed && (this.ball.state === 'Free' || this.ball.state === 'Shot')) {
          p.actionState = 'rebound_jump';
          p.actionTimer = this.tuning.blockDurationSec;
          p.jumpTotalSec = this.tuning.blockDurationSec;
          p.jumpStartY = 0;
          p.jumpPeakY = Math.max(0.76, this.tuning.blockPeakHeight);
          continue;
        }
        if (cmd?.actionBPressed) {
          p.callingForPassTimerSec = 0.9;
          p.callingForPass = true;
          this.events.push({
            tick: this.tick,
            type: 'call_for_pass',
            slotId: p.slotId,
            team: p.team,
            position: cloneVec3(p.position),
          });
        }
        applyPlayerLocomotion(p, moveX, moveZ, sprint, false, dt, this.tuning, this.config.courtGeometry);
        const speed = Math.hypot(p.velocity.x, p.velocity.z);
        p.actionState = speed > 0.2 ? (sprint ? 'sprint' : 'move') : 'idle';
        continue;
      }

      // --- DEFENSE / LOOSE-BALL COMMANDS ---
      if (cmd?.actionAPressed) {
        p.actionState = this.ball.state === 'Free' ? 'rebound_jump' : 'block_jump';
        p.actionTimer = this.tuning.blockDurationSec;
        p.jumpTotalSec = this.tuning.blockDurationSec;
        p.jumpPeakY = this.tuning.blockPeakHeight;
        this.events.push({ tick: this.tick, type: 'block_attempt', slotId: p.slotId, position: cloneVec3(p.position) });
        continue;
      }

      if (cmd?.actionBPressed && this.ball.ownerSlotId !== null) {
        this.attemptSteal(p);
        continue;
      }

      if (cmd?.actionCPressed) {
        const mag = Math.hypot(moveX, moveZ);
        p.moveDirX = mag > 0.1 ? moveX / mag : Math.sin(p.facingYaw);
        p.moveDirZ = mag > 0.1 ? moveZ / mag : Math.cos(p.facingYaw);
        p.actionState = 'slide';
        p.actionTimer = this.tuning.slideDurationSec;
        continue;
      }

      const isDefending = this.players.some((o) => o.hasBall && o.team !== p.team);
      applyPlayerLocomotion(p, moveX, moveZ, sprint, isDefending, dt, this.tuning, this.config.courtGeometry);
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      p.actionState = speed > 0.2 ? (sprint ? 'sprint' : 'move') : 'idle';
    }
  }

  private checkArcCleared(player: InternalPlayer): void {
    if (!this.mustClearArc || !player.hasBall) return;
    if (hasClearedArc(player.position, this.config.courtGeometry)) {
      this.mustClearArc = false;
      this.bannerText = null;
      this.events.push({ tick: this.tick, type: 'clear_arc_done', slotId: player.slotId });
    }
  }

  private triggerDribbleMove(p: InternalPlayer, moveX: number, moveZ: number): void {
    const moveType: DribbleMoveType = classifyDribbleMove(
      p.position,
      moveX,
      moveZ,
      this.config.courtGeometry
    );
    const rim = getRimCenter(this.config.courtGeometry);
    const toRimX = rim.x - p.position.x;
    const toRimZ = rim.z - p.position.z;
    const len = Math.max(0.001, Math.hypot(toRimX, toRimZ));
    const fwdX = toRimX / len;
    const fwdZ = toRimZ / len;

    if (moveType === 'step_back') {
      p.moveDirX = -fwdX;
      p.moveDirZ = -fwdZ;
      p.actionTimer = this.tuning.stepBackDurationSec;
    } else if (moveType === 'spin') {
      p.moveDirX = fwdX;
      p.moveDirZ = fwdZ;
      p.actionTimer = this.tuning.spinDurationSec;
    } else {
      // Crossover bursts laterally toward input or opposite dribble hand.
      const latSign =
        Math.abs(moveX) > 0.15 ? Math.sign(moveX) : p.dribbleHand === 'right' ? -1 : 1;
      p.moveDirX = -fwdZ * latSign * 0.85 + fwdX * 0.35;
      p.moveDirZ = fwdX * latSign * 0.85 + fwdZ * 0.35;
      const dLen = Math.max(0.001, Math.hypot(p.moveDirX, p.moveDirZ));
      p.moveDirX /= dLen;
      p.moveDirZ /= dLen;
      p.actionTimer = this.tuning.crossoverDurationSec;
    }

    p.dribbleHand = p.dribbleHand === 'right' ? 'left' : 'right';
    p.actionState = 'dribble_move';
    p.dribbleMoveType = moveType;
    p.dribbleCooldownSec = this.tuning.dribbleMoveCooldownSec;
    this.events.push({
      tick: this.tick,
      type: 'dribble_move',
      slotId: p.slotId,
      position: cloneVec3(p.position),
      label: moveType.toUpperCase().replace('_', ' '),
    });

    // Ankle-breaker stumble check on close defenders!
    for (const def of this.players) {
      if (def.team === p.team || def.actionState === 'stumble') continue;
      const dist = Math.hypot(def.position.x - p.position.x, def.position.z - p.position.z);
      if (dist <= this.tuning.ankleBreakerRange) {
        const chance = 0.22 + ((p.ratings.handle - def.ratings.defense) / 100) * 0.35 + (p.onFire ? 0.18 : 0);
        if (this.rng.chance(Math.max(0.08, Math.min(0.65, chance)))) {
          def.actionState = 'stumble';
          def.actionTimer = this.tuning.stumbleDurationSec;
          this.events.push({
            tick: this.tick,
            type: 'crossover_stumble',
            slotId: def.slotId,
            position: cloneVec3(def.position),
            label: 'ANKLE BREAKER!',
          });
        }
      }
    }
  }

  private throwPass(
    passer: InternalPlayer,
    moveX: number,
    moveZ: number,
    passType: PassType
  ): boolean {
    const teammates = this.players.filter((m) => m.team === passer.team && m.slotId !== passer.slotId);
    const target = findPassTarget(passer, teammates, moveX, moveZ);
    if (!target) return false;

    const leadSec = passType === 'lob' ? 0.34 : 0.16;
    const rawTarget: Vec3 = {
      x: target.position.x + target.velocity.x * leadSec,
      y: 0,
      z: target.position.z + target.velocity.z * leadSec,
    };
    const clampedTarget = clampToCourt(
      rawTarget.x,
      rawTarget.z,
      this.tuning.playerRadius,
      this.config.courtGeometry
    );
    const targetPos: Vec3 = { x: clampedTarget.x, y: 0, z: clampedTarget.z };

    const distToRim = distanceToRim2D(targetPos.x, targetPos.z);
    const isAlleyOop = passType === 'lob' && distToRim <= 3.6 && !this.mustClearArc;

    const dx = targetPos.x - passer.position.x;
    const dz = targetPos.z - passer.position.z;
    passer.facingYaw = Math.atan2(dx, dz);
    const fwdX = Math.sin(passer.facingYaw);
    const fwdZ = Math.cos(passer.facingYaw);
    const startPos: Vec3 = {
      x: passer.position.x + fwdX * 0.34,
      y: 1.32 + passer.jumpY,
      z: passer.position.z + fwdZ * 0.34,
    };

    const solved = solvePassArc(startPos, targetPos, passType, this.tuning.gravity, isAlleyOop);

    passer.hasBall = false;
    passer.passHoldSec = 0;
    passer.shotMeterProgress = null;
    passer.passTargetSlotId = null;
    passer.actionState = 'shoot_release';
    passer.actionTimer = 0.18;
    target.callingForPassTimerSec = 0;
    target.callingForPass = false;

    this.activePass = {
      startPos,
      velocity: solved.velocity,
      elapsedSec: 0,
      flightTimeSec: solved.flightDuration,
      passType,
      passerSlotId: passer.slotId,
      targetSlotId: target.slotId,
      targetTeam: target.team,
      targetPoint: solved.targetPoint,
      isAlleyOop,
    };

    this.ball.state = 'Pass';
    this.ball.ownerSlotId = null;
    this.ball.targetSlotId = target.slotId;
    this.ball.passType = passType;
    this.ball.passerSlotId = passer.slotId;
    this.ball.isAlleyOop = isAlleyOop;
    this.ball.position = cloneVec3(startPos);
    this.ball.velocity = cloneVec3(solved.velocity);

    this.events.push({
      tick: this.tick,
      type: 'pass_thrown',
      slotId: passer.slotId,
      team: passer.team,
      position: cloneVec3(startPos),
      label: isAlleyOop ? 'OOP!' : passType === 'lob' ? 'LOB' : undefined,
    });
    return true;
  }

  private attemptSteal(defender: InternalPlayer): void {
    const handler = this.players.find((p) => p.slotId === this.ball.ownerSlotId);
    defender.actionState = 'steal_swipe';
    this.events.push({ tick: this.tick, type: 'steal_attempt', slotId: defender.slotId, position: cloneVec3(defender.position) });

    if (!handler || handler.team === defender.team || handler.actionState === 'shoot_gather') {
      defender.actionTimer = this.tuning.stealRecoverySec;
      return;
    }

    const dx = handler.position.x - defender.position.x;
    const dz = handler.position.z - defender.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > this.tuning.stealRangeMeters) {
      defender.actionTimer = this.tuning.stealRecoverySec;
      return;
    }

    // Must roughly face the ball handler.
    const fwdX = Math.sin(defender.facingYaw);
    const fwdZ = Math.cos(defender.facingYaw);
    const dot = dist > 0.05 ? (dx * fwdX + dz * fwdZ) / dist : 1;
    if (dot < 0.15) {
      defender.actionTimer = this.tuning.stealRecoverySec;
      return;
    }

    const edge = ((defender.ratings.defense - handler.ratings.handle) / 100) * 0.28;
    const dribbleBonus = handler.actionState === 'dribble_move' ? -0.1 : 0.06;
    const stealChance = Math.max(0.08, Math.min(0.68, this.tuning.stealBaseChance + edge + dribbleBonus));

    if (this.rng.chance(stealChance)) {
      defender.actionTimer = this.tuning.stealDurationSec;
      defender.stats.steals += 1;
      this.addHeat(defender, this.tuning.heatGainSteal);
      this.offenseTeam = defender.team;
      this.mustClearArc =
        this.config.mode !== 'practice' &&
        this.ruleset.clearArcOnChange &&
        !hasClearedArc(defender.position, this.config.courtGeometry);
      this.bannerText = this.mustClearArc ? 'CLEAR ARC' : null;
      this.shotClockSec = this.shotClockLimit;
      this.lastPasserSlotId = null;
      this.giveBallToSlot(defender.slotId);
      this.events.push({
        tick: this.tick,
        type: 'steal_success',
        slotId: defender.slotId,
        team: defender.team,
        position: cloneVec3(defender.position),
        label: 'STEAL!',
      });
    } else {
      defender.actionTimer = this.tuning.stealRecoverySec;
    }
  }

  private releaseShot(
    shooter: InternalPlayer,
    progress: number,
    contest: number,
    win: { center: number; start: number; end: number }
  ): void {
    const grade = evaluateTimingGrade(progress, win);
    const dist = distanceToRim2D(shooter.position.x, shooter.position.z);
    const speed = Math.hypot(shooter.velocity.x, shooter.velocity.z);
    const makeChance = computeMakeChance({
      distanceMeters: dist,
      shotType: shooter.shotSelectedType,
      ratings: shooter.ratings,
      grade,
      contest,
      onFire: shooter.onFire,
      speedAtRelease: speed,
    });

    const outcome: ShotOutcome = this.rng.chance(makeChance) ? 'make' : 'miss';
    const { points, isThree } = computeShotPoints(
      shooter.position,
      this.config.courtGeometry,
      this.ruleset
    );

    shooter.hasBall = false;
    shooter.shotMeterProgress = null;
    shooter.shotHoldSec = 0;
    shooter.lastTimingGrade = grade;
    shooter.lastMakeChance = makeChance;
    shooter.lastContest = contest;
    shooter.lastShotType = shooter.shotSelectedType;
    shooter.actionState = 'shoot_release';
    const releaseDur = shooter.shotSelectedType === 'dunk' ? 0.48 : 0.42;
    const minReleaseY =
      shooter.shotSelectedType === 'dunk'
        ? 0.85
        : shooter.shotSelectedType === 'set_shot'
          ? 0.28
          : 0.48;
    shooter.actionTimer = releaseDur;
    shooter.jumpTotalSec = releaseDur;
    shooter.jumpStartY = Math.max(shooter.jumpY, minReleaseY);
    shooter.jumpPeakY = shooter.jumpStartY + 0.08;
    shooter.jumpY = shooter.jumpStartY;
    shooter.stats.fga += 1;
    if (isThree) shooter.stats.threesAtt += 1;
    this.rimStuckSec = 0;
    this.freeHighBallSec = 0;

    const releasePos: Vec3 = {
      x: shooter.position.x,
      y: shooter.shotSelectedType === 'dunk' ? this.config.courtGeometry.rimHeight + 0.16 : 2.15 + shooter.jumpY,
      z: shooter.position.z,
    };

    const solved = solveShotArc(
      releasePos,
      outcome,
      shooter.shotSelectedType,
      this.config.courtGeometry,
      this.rng,
      this.tuning.gravity
    );

    this.activeShot = {
      startPos: cloneVec3(releasePos),
      velocity: cloneVec3(solved.velocity),
      elapsedSec: 0,
      flightTimeSec: solved.flightTimeSec,
      outcome,
      shotType: shooter.shotSelectedType,
      shooterSlotId: shooter.slotId,
      shooterTeam: shooter.team,
      points,
      isThree,
      blocked: false,
    };

    this.ball.state = 'Shot';
    this.ball.ownerSlotId = null;
    this.ball.position = cloneVec3(releasePos);
    this.ball.velocity = cloneVec3(solved.velocity);
    this.ball.shotOutcome = outcome;
    this.ball.shotType = shooter.shotSelectedType;
    this.ball.shooterSlotId = shooter.slotId;
    this.ball.shotIsThree = isThree;

    this.events.push({
      tick: this.tick,
      type: 'shot_release',
      slotId: shooter.slotId,
      position: cloneVec3(releasePos),
      label: grade === 'Perfect' ? 'GREEN!' : grade.toUpperCase(),
    });
  }

  private stepBallLive(dt: number): void {
    if (this.ball.state === 'Dribble' || this.ball.state === 'Held') {
      const owner = this.players.find((p) => p.slotId === this.ball.ownerSlotId);
      if (owner) {
        this.syncBallToHandler(owner);
      } else {
        this.ball.state = 'Free';
      }
      return;
    }

    if (this.ball.state === 'Pass' && this.activePass) {
      const pass = this.activePass;
      pass.elapsedSec += dt;
      const u = Math.min(1, pass.elapsedSec / Math.max(0.05, pass.flightTimeSec));
      const t = Math.min(pass.elapsedSec, pass.flightTimeSec);
      const prevPos = cloneVec3(this.ball.position);

      const receiver = this.players.find((p) => p.slotId === pass.targetSlotId);
      const baseX = pass.startPos.x + pass.velocity.x * t;
      const baseZ = pass.startPos.z + pass.velocity.z * t;
      const targetX = receiver ? receiver.position.x : pass.targetPoint.x;
      const targetZ = receiver ? receiver.position.z : pass.targetPoint.z;
      const homing = Math.max(0, (u - 0.3) / 0.7) * 0.65;

      this.ball.position = {
        x: baseX + (targetX - baseX) * homing,
        y: Math.max(
          this.tuning.ballRadius,
          pass.startPos.y + pass.velocity.y * t - 0.5 * this.tuning.gravity * t * t
        ),
        z: baseZ + (targetZ - baseZ) * homing,
      };
      this.ball.velocity = {
        x: pass.velocity.x,
        y: pass.velocity.y - this.tuning.gravity * t,
        z: pass.velocity.z,
      };

      const defenders = this.players.filter((d) => d.team !== pass.targetTeam);
      const interceptor = checkPassInterception(
        prevPos,
        this.ball.position,
        defenders,
        pass.passType,
        pass.startPos,
        pass.targetPoint
      );
      if (interceptor) {
        this.activePass = null;
        interceptor.stats.steals += 1;
        this.addHeat(interceptor, this.tuning.heatGainSteal);
        this.offenseTeam = interceptor.team;
        this.mustClearArc =
          this.config.mode !== 'practice' &&
          this.ruleset.clearArcOnChange &&
          !hasClearedArc(interceptor.position, this.config.courtGeometry);
        this.bannerText = this.mustClearArc ? 'CLEAR ARC' : null;
        this.shotClockSec = this.shotClockLimit;
        this.lastPasserSlotId = null;
        this.giveBallToSlot(interceptor.slotId);
        this.events.push({
          tick: this.tick,
          type: 'pass_intercepted',
          slotId: interceptor.slotId,
          team: interceptor.team,
          position: cloneVec3(interceptor.position),
          label: 'INTERCEPTED!',
        });
        return;
      }

      if (pass.elapsedSec >= pass.flightTimeSec) {
        this.activePass = null;
        if (receiver) {
          this.lastPasserSlotId = pass.passerSlotId;
          this.lastPasserTeam = pass.targetTeam;
          this.lastPassCatchTick = this.tick;

          if (
            pass.isAlleyOop &&
            !this.mustClearArc &&
            distanceToRim2D(receiver.position.x, receiver.position.z) <= 4.1
          ) {
            this.giveBallToSlot(receiver.slotId);
            const rim = getRimCenter(this.config.courtGeometry);
            receiver.facingYaw = Math.atan2(rim.x - receiver.position.x, rim.z - receiver.position.z);
            receiver.shotSelectedType = 'dunk';
            receiver.jumpY = 0.85;
            this.events.push({
              tick: this.tick,
              type: 'alley_oop',
              slotId: receiver.slotId,
              team: receiver.team,
              position: cloneVec3(receiver.position),
              label: 'ALLEY-OOP!',
            });
            this.releaseShot(receiver, 0.72, 0.12, { center: 0.72, start: 0.56, end: 0.88 });
            return;
          }

          this.giveBallToSlot(receiver.slotId);
          this.events.push({
            tick: this.tick,
            type: 'pass_caught',
            slotId: receiver.slotId,
            team: receiver.team,
            position: cloneVec3(receiver.position),
          });
        } else {
          this.ball.state = 'Free';
          this.physics?.resetBall(this.ball.position, this.ball.velocity);
        }
      }
      return;
    }

    if (this.ball.state === 'Shot' && this.activeShot) {
      const shot = this.activeShot;
      shot.elapsedSec += dt;

      // Evaluate solved parabolic position at elapsedSec.
      const t = Math.min(shot.elapsedSec, shot.flightTimeSec);
      this.ball.position = {
        x: shot.startPos.x + shot.velocity.x * t,
        y: shot.startPos.y + shot.velocity.y * t - 0.5 * this.tuning.gravity * t * t,
        z: shot.startPos.z + shot.velocity.z * t,
      };
      this.ball.velocity = {
        x: shot.velocity.x,
        y: shot.velocity.y - this.tuning.gravity * t,
        z: shot.velocity.z,
      };

      // Block check during early shot rise.
      if (!shot.blocked && t <= this.tuning.blockWindowSec && shot.shotType !== 'dunk') {
        for (const def of this.players) {
          if (def.team === shot.shooterTeam) continue;
          if (def.actionState !== 'block_jump' && def.jumpY < 0.25) continue;
          const handY = 1.9 + def.jumpY;
          const d = Math.hypot(
            def.position.x - this.ball.position.x,
            handY - this.ball.position.y,
            def.position.z - this.ball.position.z
          );
          if (d <= this.tuning.blockReachMeters) {
            shot.blocked = true;
            def.stats.blocks += 1;
            this.addHeat(def, this.tuning.heatGainBlock);
            this.hitStopTicks = this.tuning.hitStopBlockFrames;

            const swatVel = {
              x: (this.ball.position.x - def.position.x) * 3.5 + this.rng.range(-1.5, 1.5),
              y: 2.8,
              z: 3.4,
            };
            this.activeShot = null;
            this.ball.state = 'Free';
            this.ball.velocity = swatVel;
            this.freeBallGraceSec = 0.22;
            this.physics?.resetBall(this.ball.position, swatVel);
            this.events.push({
              tick: this.tick,
              type: 'block_swat',
              slotId: def.slotId,
              team: def.team,
              position: cloneVec3(this.ball.position),
              label: 'BLOCKED!',
            });
            return;
          }
        }
      }

      // Spin basketball with realistic backspin around horizontal axis perpendicular to flight.
      const horizSpeed = Math.hypot(shot.velocity.x, shot.velocity.z);
      const ax = horizSpeed > 0.05 ? shot.velocity.z / horizSpeed : 1;
      const az = horizSpeed > 0.05 ? -shot.velocity.x / horizSpeed : 0;
      const spinRate = shot.shotType === 'dunk' ? 4 : 15;
      const halfAngle = (spinRate * t) * 0.5;
      const s = Math.sin(halfAngle);
      this.ball.rotation = {
        x: ax * s,
        y: 0,
        z: az * s,
        w: Math.cos(halfAngle),
      };

      // Did the shot reach the rim?
      if (shot.elapsedSec >= shot.flightTimeSec) {
        const rim = getRimCenter(this.config.courtGeometry);
        if (shot.outcome === 'make') {
          const shooter = this.players.find((p) => p.slotId === shot.shooterSlotId);
          this.scores[shot.shooterTeam] += shot.points;
          if (shooter) {
            shooter.stats.points += shot.points;
            shooter.stats.fgm += 1;
            if (shot.isThree) shooter.stats.threesMade += 1;
            this.addHeat(shooter, this.tuning.heatGainMake);
            if (
              this.lastPasserSlotId !== null &&
              this.lastPasserSlotId !== shooter.slotId &&
              this.lastPasserTeam === shooter.team &&
              this.tick - this.lastPassCatchTick <= 210
            ) {
              const passer = this.players.find((p) => p.slotId === this.lastPasserSlotId);
              if (passer) {
                passer.stats.assists += 1;
                this.addHeat(passer, this.tuning.heatGainMake * 0.75);
              }
            }
          }
          this.lastPasserSlotId = null;

          this.rimShake = shot.shotType === 'dunk' ? 1.0 : 0.38;
          if (shot.shotType === 'dunk') {
            this.hitStopTicks = this.tuning.hitStopDunkFrames;
          }

          const dropPos = { x: rim.x, y: rim.y - 0.14, z: rim.z };
          const dropVel = { x: 0, y: -3.2, z: 0 };
          this.activeShot = null;
          this.ball.state = 'Free';
          this.ball.position = cloneVec3(dropPos);
          this.ball.velocity = cloneVec3(dropVel);
          this.physics?.resetBall(dropPos, dropVel);

          this.events.push({
            tick: this.tick,
            type: shot.shotType === 'dunk' ? 'dunk_flush' : 'swish',
            slotId: shot.shooterSlotId,
            team: shot.shooterTeam,
            points: shot.points,
            position: cloneVec3(rim),
            label: shot.shotType === 'dunk' ? 'SLAM!' : `+${shot.points}!`,
          });
          this.events.push({
            tick: this.tick,
            type: 'shot_made',
            slotId: shot.shooterSlotId,
            team: shot.shooterTeam,
            points: shot.points,
            position: cloneVec3(rim),
          });

          const winner =
            this.config.mode === 'practice'
              ? null
              : checkRulesetWinner(this.scores, this.ruleset);
          if (winner !== null) {
            this.forceFinish(winner);
          } else {
            this.phase = 'scored';
            this.phaseTimerSec = this.config.mode === 'practice' ? 0.65 : this.tuning.scoredPauseSec;
            this.bannerText = shot.isThree ? 'FROM DEEP!' : shot.shotType === 'dunk' ? 'POSTER!' : 'BUCKET!';
          }
        } else {
          // Miss -> hand off to Rapier rigid-body physics at exact solved velocity!
          this.rimShake = 0.65;
          const boardZ = getBackboardFrontZ(this.config.courtGeometry);
          const impactVy = shot.velocity.y - this.tuning.gravity * shot.flightTimeSec;
          const handoffVel = {
            x: shot.velocity.x,
            y: Math.min(-1.2, impactVy),
            z: shot.velocity.z,
          };
          const safePos = {
            x: this.ball.position.x,
            y: Math.max(rim.y + 0.11, this.ball.position.y),
            z: Math.max(boardZ + this.tuning.ballRadius + 0.03, this.ball.position.z),
          };
          // If no Rapier is attached (pure soak fallback), reflect off rim outward.
          if (!this.physics) {
            handoffVel.x = -handoffVel.x * 0.45 + this.rng.range(-1.4, 1.4);
            handoffVel.y = Math.abs(handoffVel.y) * 0.35 + 1.8;
            handoffVel.z = Math.max(1.2, Math.abs(handoffVel.z) * 0.45);
          }
          this.activeShot = null;
          this.ball.state = 'Free';
          this.ball.position = safePos;
          this.freeBallGraceSec = 0.25;
          this.rimStuckSec = 0;
          this.freeHighBallSec = 0;
          const horizSpd = Math.hypot(shot.velocity.x, shot.velocity.z);
          const spinAxisX = horizSpd > 0.05 ? shot.velocity.z / horizSpd : 1;
          const spinAxisZ = horizSpd > 0.05 ? -shot.velocity.x / horizSpd : 0;
          const backspin = { x: spinAxisX * 15, y: 0, z: spinAxisZ * 15 };
          this.physics?.resetBall(safePos, handoffVel, backspin);
          this.ball.velocity = handoffVel;
          this.events.push({
            tick: this.tick,
            type: 'shot_missed',
            slotId: shot.shooterSlotId,
            team: shot.shooterTeam,
            position: cloneVec3(this.ball.position),
          });
        }
      }
      return;
    }

    // Free ball physics & rebound pickup.
    if (this.freeBallGraceSec > 0) {
      this.freeBallGraceSec = Math.max(0, this.freeBallGraceSec - dt);
    }
    this.stepFreeBallPhysics(dt);

    if (this.freeBallGraceSec <= 0) {
      this.checkReboundPickup();
    }
  }

  private checkReboundPickup(): void {
    let bestPlayer: InternalPlayer | null = null;
    let bestScore = -Infinity;

    for (const p of this.players) {
      const horizDist = Math.hypot(p.position.x - this.ball.position.x, p.position.z - this.ball.position.z);
      const maxHeight = 2.25 + p.jumpY;
      if (horizDist <= 0.92 && this.ball.position.y <= maxHeight) {
        const jumpBonus = p.actionState === 'rebound_jump' || p.actionState === 'block_jump' ? 0.6 : 0;
        const score = (1 - horizDist) + jumpBonus + (p.ratings.rebound / 100) * 0.5;
        if (score > bestScore) {
          bestScore = score;
          bestPlayer = p;
        }
      }
    }

    if (bestPlayer) {
      bestPlayer.stats.rebounds += 1;
      const changedPossession = bestPlayer.team !== this.offenseTeam;
      this.offenseTeam = bestPlayer.team;
      this.shotClockSec = this.shotClockLimit;
      this.lastPasserSlotId = null;

      if (
        changedPossession &&
        this.config.mode !== 'practice' &&
        this.ruleset.clearArcOnChange &&
        !isThreePointLocation(bestPlayer.position.x, bestPlayer.position.z, this.config.courtGeometry)
      ) {
        this.mustClearArc = true;
        this.bannerText = 'CLEAR ARC';
      } else {
        this.mustClearArc = false;
        this.bannerText = this.config.mode === 'practice' ? 'SHOT LAB' : null;
      }

      this.giveBallToSlot(bestPlayer.slotId);
      this.events.push({
        tick: this.tick,
        type: 'rebound',
        slotId: bestPlayer.slotId,
        team: bestPlayer.team,
        position: cloneVec3(bestPlayer.position),
        label: 'REBOUND!',
      });
    }
  }

  private addHeat(player: InternalPlayer, amount: number): void {
    if (player.onFire) {
      player.fireTimerSec = Math.min(this.tuning.fireDurationSec, player.fireTimerSec + amount * 3);
      return;
    }
    player.heat = Math.min(1, player.heat + amount);
    if (player.heat >= 1) {
      player.onFire = true;
      player.fireTimerSec = this.tuning.fireDurationSec;
      this.events.push({
        tick: this.tick,
        type: 'fire_start',
        slotId: player.slotId,
        team: player.team,
        position: cloneVec3(player.position),
        label: 'ON FIRE!',
      });
    }
  }

  private syncBallToHandler(owner: InternalPlayer): void {
    const handSign = owner.dribbleHand === 'right' ? 1 : -1;
    const rightX = Math.cos(owner.facingYaw) * handSign;
    const rightZ = -Math.sin(owner.facingYaw) * handSign;
    const fwdX = Math.sin(owner.facingYaw);
    const fwdZ = Math.cos(owner.facingYaw);

    if (owner.actionState === 'shoot_gather') {
      this.ball.state = 'Held';
      this.ball.position = {
        x: owner.position.x + fwdX * 0.28,
        y: 1.75 + owner.jumpY,
        z: owner.position.z + fwdZ * 0.28,
      };
    } else if (owner.actionState === 'pump_fake') {
      this.ball.state = 'Held';
      this.ball.position = {
        x: owner.position.x + fwdX * 0.34,
        y: 1.95,
        z: owner.position.z + fwdZ * 0.34,
      };
    } else {
      this.ball.state = 'Dribble';
      const bounceWave = Math.abs(Math.sin(owner.dribblePhase * Math.PI));
      const ballY = this.tuning.ballRadius + bounceWave * (0.95 - this.tuning.ballRadius);
      this.ball.position = {
        x: owner.position.x + fwdX * 0.30 + rightX * 0.32,
        y: ballY,
        z: owner.position.z + fwdZ * 0.30 + rightZ * 0.32,
      };
    }
    this.ball.velocity = cloneVec3(owner.velocity);
  }

  private stepFreeBallPhysics(dt: number): void {
    if (this.physics) {
      this.physics.step(dt);
      const state = this.physics.getBallState();
      this.ball.position = cloneVec3(state.position);
      this.ball.velocity = cloneVec3(state.velocity);
      this.ball.rotation = { ...state.rotation };
      if (state.bouncedFloor && Math.abs(state.velocity.y) > 0.6) {
        this.events.push({
          tick: this.tick,
          type: 'ball_bounce',
          position: cloneVec3(state.position),
          intensity: Math.min(1, Math.abs(state.velocity.y) / 6),
        });
      }
      if (state.hitRim) {
        this.rimShake = Math.max(this.rimShake, 0.45);
        this.events.push({ tick: this.tick, type: 'rim_hit', position: cloneVec3(state.position) });
      }
      if (state.hitBackboard) {
        this.events.push({ tick: this.tick, type: 'backboard_hit', position: cloneVec3(state.position) });
      }
      this.enforceRimAntiStuck(dt);
      return;
    }

    // Pure analytical fallback used in zero-WASM soak & unit tests.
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
          this.events.push({ tick: this.tick, type: 'ball_bounce', position: cloneVec3(this.ball.position) });
        }
      }
    }

    const clamped = clampToCourt(this.ball.position.x, this.ball.position.z, r, this.config.courtGeometry);
    if (clamped.x !== this.ball.position.x) {
      this.ball.position.x = clamped.x;
      this.ball.velocity.x *= -0.7;
    }
    if (clamped.z !== this.ball.position.z) {
      this.ball.position.z = clamped.z;
      this.ball.velocity.z *= -0.7;
    }
    this.enforceRimAntiStuck(dt);
  }

  private enforceRimAntiStuck(dt: number): void {
    const rim = getRimCenter(this.config.courtGeometry);
    const rimDistXZ = Math.hypot(this.ball.position.x - rim.x, this.ball.position.z - rim.z);
    const ballSpeed = Math.hypot(this.ball.velocity.x, this.ball.velocity.y, this.ball.velocity.z);

    if (this.ball.position.y >= rim.y - 0.16 && rimDistXZ <= 0.90 && ballSpeed < 1.15) {
      this.rimStuckSec += dt;
    } else {
      this.rimStuckSec = Math.max(0, this.rimStuckSec - dt * 2);
    }

    if (this.ball.position.y > 2.35) {
      this.freeHighBallSec += dt;
    } else {
      this.freeHighBallSec = 0;
    }

    const wedgedBehindRim =
      this.ball.position.y >= rim.y - 0.12 &&
      this.ball.position.z < rim.z - this.config.courtGeometry.rimRadius * 0.65 &&
      ballSpeed < 0.75 &&
      this.rimStuckSec >= 0.14;

    if (this.rimStuckSec >= 0.30 || this.freeHighBallSec >= 2.2 || wedgedBehindRim) {
      const kickPos: Vec3 = {
        x: Math.abs(this.ball.position.x - rim.x) < 0.05 ? rim.x + this.rng.range(-0.18, 0.18) : this.ball.position.x,
        y: Math.max(this.ball.position.y, rim.y + 0.14),
        z: Math.max(this.ball.position.z, rim.z + 0.14),
      };
      const kickVel: Vec3 = {
        x: this.rng.range(-1.8, 1.8),
        y: 1.5,
        z: this.rng.range(2.1, 3.2),
      };
      this.ball.position = cloneVec3(kickPos);
      this.ball.velocity = cloneVec3(kickVel);
      this.physics?.resetBall(kickPos, kickVel);
      this.rimStuckSec = 0;
      this.freeHighBallSec = 0;
    }
  }

  private stepDemoBall(dt: number): void {
    this.stepFreeBallPhysics(dt);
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
      mustClearArc: this.mustClearArc,
      half: this.half,
      clockSec: this.clockSec,
      shotClockSec: this.shotClockSec,
      shotClockEnabled: this.shotClockLimit !== null,
      winnerTeam: this.winnerTeam,
      hitStopTicks: this.hitStopTicks,
      rimShake: this.rimShake,
      bannerText: this.bannerText,
      ball: {
        ...this.ball,
        position: cloneVec3(this.ball.position),
        velocity: cloneVec3(this.ball.velocity),
        rotation: { ...this.ball.rotation },
      },
      players: this.players.map((p) => ({
        slotId: p.slotId,
        team: p.team,
        control: p.control,
        bodyType: p.bodyType,
        archetype: p.archetype,
        position: cloneVec3(p.position),
        velocity: cloneVec3(p.velocity),
        facingYaw: p.facingYaw,
        actionState: p.actionState,
        actionTimer: p.actionTimer,
        hasBall: p.hasBall,
        dribbleHand: p.dribbleHand,
        dribblePhase: p.dribblePhase,
        dribbleMoveType: p.dribbleMoveType,
        jumpY: p.jumpY,
        stamina: p.stamina,
        heat: p.heat,
        onFire: p.onFire,
        shotMeterProgress: p.shotMeterProgress,
        shotMeterGreenStart: p.shotMeterGreenStart,
        shotMeterGreenEnd: p.shotMeterGreenEnd,
        lastTimingGrade: p.lastTimingGrade,
        lastMakeChance: p.lastMakeChance,
        lastContest: p.lastContest,
        lastShotType: p.lastShotType,
        passTargetSlotId: p.passTargetSlotId,
        callingForPass: p.callingForPass,
        stats: { ...p.stats },
      })),
      events: this.events.map((e) => ({
        ...e,
        position: e.position ? cloneVec3(e.position) : undefined,
      })),
    };
  }
}
