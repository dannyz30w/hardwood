import type { SeededRng } from '../core/rng';
import { distanceToRim2D, getBackboardFrontZ, getRimCenter } from './court';
import type {
  ArchetypeRatings,
  CourtGeometryConfig,
  ShotOutcome,
  ShotType,
  TimingGrade,
  TuningConfig,
  Vec3,
} from './types';

export interface GreenWindow {
  center: number;
  start: number;
  end: number;
}

export interface ShotContextPlayer {
  slotId: number;
  position: Vec3;
  velocity: Vec3;
  facingYaw: number;
  jumpY: number;
  actionState: string;
  actionTimer: number;
  onFire: boolean;
  ratings: ArchetypeRatings;
}

export function selectShotType(
  shooter: ShotContextPlayer,
  sprintHeld: boolean,
  _geom: CourtGeometryConfig
): ShotType {
  const dist = distanceToRim2D(shooter.position.x, shooter.position.z);
  const speed = Math.hypot(shooter.velocity.x, shooter.velocity.z);
  const movingAway = shooter.velocity.z > 1.2 && dist > 2.6;

  if (dist <= 2.35 && (sprintHeld || shooter.ratings.finish >= 80) && speed >= 2.2) {
    return 'dunk';
  }
  if (dist <= 2.65 && speed >= 1.6) {
    return 'layup';
  }
  if (dist <= 3.9 && speed >= 2.8) {
    return 'floater';
  }
  if (movingAway && dist > 2.8) {
    return 'fadeaway';
  }
  if (speed < 1.1) {
    return 'set_shot';
  }
  return 'jumper';
}

export function getShotGatherDuration(shotType: ShotType, tuning: TuningConfig): number {
  if (shotType === 'dunk' || shotType === 'layup' || shotType === 'floater') {
    return tuning.shotMeterDurationClose;
  }
  return tuning.shotMeterDurationJumper;
}

export function computeContest(
  shooter: ShotContextPlayer,
  defenders: readonly ShotContextPlayer[],
  geom: CourtGeometryConfig,
  tuning: TuningConfig
): number {
  const rim = getRimCenter(geom);
  const toRimX = rim.x - shooter.position.x;
  const toRimZ = rim.z - shooter.position.z;
  const toRimLen = Math.max(0.001, Math.hypot(toRimX, toRimZ));
  const dirX = toRimX / toRimLen;
  const dirZ = toRimZ / toRimLen;

  let maxContest = 0;
  for (const def of defenders) {
    const dx = def.position.x - shooter.position.x;
    const dz = def.position.z - shooter.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > tuning.contestMaxRange) continue;

    // Defenders between shooter and rim contest harder than trailing defenders.
    const dot = dist > 0.05 ? (dx * dirX + dz * dirZ) / dist : 1.0;
    const angleWeight = Math.max(0.25, (dot + 1) * 0.5);
    const distScore = 1 - dist / tuning.contestMaxRange;
    const jumpBonus = def.actionState === 'block_jump' || def.jumpY > 0.15 ? 0.32 : 0;
    const ratingFactor = 0.8 + (def.ratings.defense / 100) * 0.35;

    const contest = Math.min(1, (distScore * angleWeight + jumpBonus) * ratingFactor);
    if (contest > maxContest) maxContest = contest;
  }
  return maxContest;
}

export function computeGreenWindow(
  ratings: ArchetypeRatings,
  shotType: ShotType,
  contest: number,
  onFire: boolean,
  tuning: TuningConfig
): GreenWindow {
  const skill =
    shotType === 'dunk' || shotType === 'layup' || shotType === 'floater'
      ? ratings.finish
      : ratings.shoot;
  const skillRatio = Math.max(0, Math.min(1, (skill - 50) / 50));
  const baseHalf = tuning.shotGreenBaseWidth * (0.55 + skillRatio * 0.55);
  const contestPenalty = 1 - contest * 0.58;
  const fireMult = onFire ? tuning.fireGreenBonus : 1.0;
  const halfWidth = Math.max(
    tuning.shotMeterMinHalfWidth,
    Math.min(tuning.shotMeterMaxHalfWidth, baseHalf * contestPenalty * fireMult)
  );

  const center = tuning.shotMeterGreenCenter;
  return {
    center,
    start: Math.max(0.05, center - halfWidth),
    end: Math.min(0.98, center + halfWidth),
  };
}

export function evaluateTimingGrade(
  progress: number,
  greenWindow: GreenWindow
): TimingGrade {
  if (progress >= greenWindow.start && progress <= greenWindow.end) {
    return 'Perfect';
  }
  const goodPad = (greenWindow.end - greenWindow.start) * 0.85;
  if (progress >= greenWindow.start - goodPad && progress <= greenWindow.end + goodPad) {
    return 'Good';
  }
  return progress < greenWindow.start ? 'Early' : 'Late';
}

export function computeMakeChance(params: {
  distanceMeters: number;
  shotType: ShotType;
  ratings: ArchetypeRatings;
  grade: TimingGrade;
  contest: number;
  onFire: boolean;
  speedAtRelease: number;
}): number {
  const { distanceMeters, shotType, ratings, grade, contest, onFire, speedAtRelease } = params;

  let base = 0.52;
  if (shotType === 'dunk') {
    base = 0.94;
  } else if (shotType === 'layup') {
    base = 0.80;
  } else if (shotType === 'floater') {
    base = 0.68;
  } else if (shotType === 'fadeaway') {
    base = 0.48 - Math.max(0, distanceMeters - 4.0) * 0.028;
  } else {
    // set_shot or jumper
    base = 0.66 - Math.max(0, distanceMeters - 2.0) * 0.036;
  }

  const skill =
    shotType === 'dunk' || shotType === 'layup' || shotType === 'floater'
      ? ratings.finish
      : ratings.shoot;
  const ratingBonus = ((skill - 75) / 100) * 0.34;

  let timingMod = 0;
  if (grade === 'Perfect') timingMod = 0.34;
  else if (grade === 'Good') timingMod = 0.12;
  else if (grade === 'Early') timingMod = -0.18;
  else timingMod = -0.22;

  const contestPenalty = shotType === 'dunk' ? contest * 0.24 : contest * 0.44;
  const balancePenalty =
    shotType === 'set_shot' || shotType === 'jumper'
      ? Math.min(0.12, speedAtRelease * 0.015)
      : 0;
  const fireBonus = onFire ? 0.14 : 0;

  const chance = base + ratingBonus + timingMod - contestPenalty - balancePenalty + fireBonus;
  return Math.max(0.05, Math.min(0.99, chance));
}

export interface SolvedShotArc {
  startPos: Vec3;
  targetPos: Vec3;
  velocity: Vec3;
  flightTimeSec: number;
  willHitRimFirst: boolean;
}

/**
 * Solves a clean ballistic parabolic arc from release point to rim center (make)
 * or rim lip / backboard offset (miss).
 */
export function solveShotArc(
  startPos: Vec3,
  outcome: ShotOutcome,
  shotType: ShotType,
  geom: CourtGeometryConfig,
  rng: SeededRng,
  gravity: number
): SolvedShotArc {
  const rim = getRimCenter(geom);
  const targetPos: Vec3 = { x: rim.x, y: rim.y, z: rim.z };
  let willHitRimFirst = false;

  const boardZ = getBackboardFrontZ(geom);
  const ballRadius = 0.12;
  if (outcome === 'miss') {
    willHitRimFirst = true;
    const missRoll = rng.next();
    if (missRoll < 0.72) {
      // Rim-lip rattle offset around the rim ring, never wedging behind the rim bracket.
      const angle = rng.range(0, Math.PI * 2);
      const offsetR = geom.rimRadius * rng.range(0.88, 1.08);
      targetPos.x = Math.cos(angle) * offsetR;
      targetPos.z = Math.max(boardZ + ballRadius + 0.045, Math.sin(angle) * offsetR);
      targetPos.y = rim.y + rng.range(0.11, 0.17);
    } else {
      // Off the backboard miss with clear sphere offset in front of glass.
      targetPos.x = rng.range(-0.42, 0.42);
      targetPos.y = rim.y + rng.range(0.24, 0.56);
      targetPos.z = boardZ + ballRadius + 0.04;
    }
  } else if (shotType === 'dunk') {
    targetPos.y = rim.y + 0.08;
  } else {
    // Subtle natural variation inside the cylinder for swishes.
    targetPos.x = rng.range(-0.04, 0.04);
    targetPos.z = rng.range(-0.04, 0.04);
    targetPos.y = rim.y + 0.05;
  }

  const horizDist = Math.hypot(targetPos.x - startPos.x, targetPos.z - startPos.z);
  const flightTimeSec =
    shotType === 'dunk'
      ? 0.14
      : shotType === 'layup'
        ? Math.max(0.32, 0.26 + horizDist * 0.08)
        : Math.max(0.45, Math.min(1.08, 0.36 + horizDist * 0.072));

  const vx = (targetPos.x - startPos.x) / flightTimeSec;
  const vz = (targetPos.z - startPos.z) / flightTimeSec;
  const vy =
    (targetPos.y - startPos.y + 0.5 * gravity * flightTimeSec * flightTimeSec) / flightTimeSec;

  return {
    startPos,
    targetPos,
    velocity: { x: vx, y: vy, z: vz },
    flightTimeSec,
    willHitRimFirst,
  };
}
