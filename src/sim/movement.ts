import { clampToCourt, getRimCenter } from './court';
import type {
  ArchetypeRatings,
  BodyType,
  CourtGeometryConfig,
  DribbleMoveType,
  TuningConfig,
  Vec3,
} from './types';

export interface MovablePlayer {
  slotId: number;
  team: 0 | 1;
  bodyType: BodyType;
  position: Vec3;
  velocity: Vec3;
  facingYaw: number;
  hasBall: boolean;
  stamina: number;
  ratings: ArchetypeRatings;
}

export function getBodyWeight(bodyType: BodyType): number {
  if (bodyType === 'big') return 1.35;
  if (bodyType === 'wing') return 1.0;
  return 0.82;
}

/**
 * Classifies Action C stick-flick dribble move relative to the hoop direction:
 * backward = step_back, forward = spin, sideways/neutral = crossover.
 */
export function classifyDribbleMove(
  pos: Vec3,
  moveX: number,
  moveZ: number,
  geom: CourtGeometryConfig
): DribbleMoveType {
  const mag = Math.hypot(moveX, moveZ);
  if (mag < 0.25) return 'crossover';

  const rim = getRimCenter(geom);
  const toRimX = rim.x - pos.x;
  const toRimZ = rim.z - pos.z;
  const len = Math.max(0.001, Math.hypot(toRimX, toRimZ));
  const fwdX = toRimX / len;
  const fwdZ = toRimZ / len;

  const dot = (moveX / mag) * fwdX + (moveZ / mag) * fwdZ;
  if (dot <= -0.45) return 'step_back';
  if (dot >= 0.55) return 'spin';
  return 'crossover';
}

export function applyPlayerLocomotion(
  player: MovablePlayer,
  moveX: number,
  moveZ: number,
  sprint: boolean,
  isDefending: boolean,
  dt: number,
  tuning: TuningConfig,
  geom: CourtGeometryConfig
): void {
  const mag = Math.hypot(moveX, moveZ);
  const inputX = mag > 1 ? moveX / mag : moveX;
  const inputZ = mag > 1 ? moveZ / mag : moveZ;

  const speedScale = 0.86 + (player.ratings.speed / 100) * 0.22;
  const canSprint = sprint && player.stamina > 0.05 && mag > 0.1;

  if (canSprint) {
    player.stamina = Math.max(0, player.stamina - dt * 0.24);
  } else {
    player.stamina = Math.min(1, player.stamina + dt * 0.18);
  }

  let topSpeed = tuning.playerWalkSpeed * speedScale;
  if (canSprint) {
    topSpeed = (player.hasBall ? tuning.playerDriveSpeed : tuning.playerSprintSpeed) * speedScale;
  } else if (isDefending && !canSprint) {
    topSpeed = tuning.playerDefenseSlideSpeed * speedScale;
  }

  const targetVx = inputX * topSpeed;
  const targetVz = inputZ * topSpeed;

  // Quick pivot deceleration when reversing direction.
  const currentSpeed = Math.hypot(player.velocity.x, player.velocity.z);
  const dot =
    currentSpeed > 0.2 && mag > 0.1
      ? (player.velocity.x * inputX + player.velocity.z * inputZ) / currentSpeed
      : 1;
  const accel =
    mag < 0.05 ? tuning.playerDecel : dot < 0 ? tuning.playerPivotDecel : tuning.playerAccel;

  const blend = Math.min(1, accel * dt);
  player.velocity.x += (targetVx - player.velocity.x) * blend;
  player.velocity.z += (targetVz - player.velocity.z) * blend;

  const nextX = player.position.x + player.velocity.x * dt;
  const nextZ = player.position.z + player.velocity.z * dt;
  const clamped = clampToCourt(nextX, nextZ, tuning.playerRadius, geom);
  player.position.x = clamped.x;
  player.position.z = clamped.z;

  if (Math.hypot(player.velocity.x, player.velocity.z) > 0.18) {
    player.facingYaw = Math.atan2(player.velocity.x, player.velocity.z);
  } else {
    // Face the hoop when idle on offense or defense.
    const rim = getRimCenter(geom);
    player.facingYaw = Math.atan2(rim.x - player.position.x, rim.z - player.position.z);
  }
}

/**
 * Resolves soft-body separation between players without sticky snagging.
 */
export function resolveSoftCollisions(
  players: readonly MovablePlayer[],
  tuning: TuningConfig,
  geom: CourtGeometryConfig
): void {
  const minSep = tuning.playerRadius * 2;
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const a = players[i];
      const b = players[j];
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= minSep) continue;

      const nx = dist > 0.0001 ? dx / dist : 1;
      const nz = dist > 0.0001 ? dz / dist : 0;
      const overlap = minSep - dist;

      const wa = getBodyWeight(a.bodyType);
      const wb = getBodyWeight(b.bodyType);
      const invSum = 1 / (wa + wb);
      const pushA = overlap * (wb * invSum) * 0.72;
      const pushB = overlap * (wa * invSum) * 0.72;

      const ca = clampToCourt(
        a.position.x - nx * pushA,
        a.position.z - nz * pushA,
        tuning.playerRadius,
        geom
      );
      const cb = clampToCourt(
        b.position.x + nx * pushB,
        b.position.z + nz * pushB,
        tuning.playerRadius,
        geom
      );

      a.position.x = ca.x;
      a.position.z = ca.z;
      b.position.x = cb.x;
      b.position.z = cb.z;
    }
  }
}
