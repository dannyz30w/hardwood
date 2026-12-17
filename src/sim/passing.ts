import type { PassType, PlayerSnapshot, Vec3 } from './types';

export interface PassArcSolution {
  velocity: Vec3;
  flightDuration: number;
  targetPoint: Vec3;
}

export function distancePointToSegmentXZ(
  p: Vec3,
  a: Vec3,
  b: Vec3
): { dist: number; t: number } {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) {
    return { dist: Math.hypot(p.x - a.x, p.z - a.z), t: 0 };
  }
  const apx = p.x - a.x;
  const apz = p.z - a.z;
  const t = Math.max(0, Math.min(1, (apx * abx + apz * abz) / lenSq));
  const cx = a.x + abx * t;
  const cz = a.z + abz * t;
  return { dist: Math.hypot(p.x - cx, p.z - cz), t };
}

/**
 * Selects the best teammate to receive a pass given the passer's directional input.
 * When neutral, prefers the closest/most forward-aligned teammate.
 */
export function findPassTarget<T extends PlayerSnapshot>(
  passer: T,
  teammates: readonly T[],
  moveX: number,
  moveZ: number
): T | null {
  const eligible = teammates.filter((t) => t.slotId !== passer.slotId && t.team === passer.team);
  if (eligible.length === 0) return null;
  if (eligible.length === 1) return eligible[0];

  const inputLen = Math.hypot(moveX, moveZ);
  const hasInput = inputLen >= 0.2;
  const dirX = hasInput ? moveX / inputLen : Math.sin(passer.facingYaw);
  const dirZ = hasInput ? moveZ / inputLen : Math.cos(passer.facingYaw);

  let best: T | null = null;
  let bestScore = -Infinity;
  let inConeBest: T | null = null;
  let inConeBestScore = -Infinity;

  for (const mate of eligible) {
    const dx = mate.position.x - passer.position.x;
    const dz = mate.position.z - passer.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) continue;
    const dot = (dx * dirX + dz * dirZ) / dist;
    const distPenalty = dist * 0.03;
    const callBonus = mate.callingForPass ? 0.22 : 0;
    const score = dot * (hasInput ? 2.4 : 0.75) - distPenalty + callBonus;

    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
    if (hasInput && dot >= 0.25 && score > inConeBestScore) {
      inConeBestScore = score;
      inConeBest = mate;
    }
  }

  return inConeBest ?? best;
}

/**
 * Checks whether any defender is positioned tightly inside the passing corridor.
 */
export function isPassingLaneOpen(
  fromPos: Vec3,
  toPos: Vec3,
  defenders: readonly PlayerSnapshot[],
  thresholdMeters = 0.88
): boolean {
  for (const def of defenders) {
    const { dist, t } = distancePointToSegmentXZ(def.position, fromPos, toPos);
    if (t >= 0.12 && t <= 0.92 && dist < thresholdMeters) {
      return false;
    }
  }
  return true;
}

/**
 * Solves a deterministic parabolic pass arc to the receiver's catch height.
 */
export function solvePassArc(
  startPos: Vec3,
  targetPos: Vec3,
  passType: PassType,
  gravity = 9.81,
  isAlleyOop = false
): PassArcSolution {
  const dx = targetPos.x - startPos.x;
  const dz = targetPos.z - startPos.z;
  const distXZ = Math.hypot(dx, dz);

  const catchY =
    passType === 'lob'
      ? isAlleyOop
        ? targetPos.y + 2.28
        : targetPos.y + 1.55
      : targetPos.y + 1.18;

  const targetPoint: Vec3 = { x: targetPos.x, y: catchY, z: targetPos.z };
  const speed = passType === 'lob' ? 8.0 : 13.0;
  const minT = passType === 'lob' ? 0.36 : 0.16;
  const maxT = passType === 'lob' ? 0.92 : 0.56;
  const flightDuration = Math.max(minT, Math.min(maxT, distXZ / speed));

  const vx = dx / flightDuration;
  const vz = dz / flightDuration;
  const dy = catchY - startPos.y;
  const vy = (dy + 0.5 * gravity * flightDuration * flightDuration) / flightDuration;

  return {
    velocity: { x: vx, y: vy, z: vz },
    flightDuration,
    targetPoint,
  };
}

/**
 * Returns the intercepting defender if the ball passes within steal reach at reachable height.
 */
export function checkPassInterception<T extends PlayerSnapshot>(
  prevPos: Vec3,
  ballPos: Vec3,
  defenders: readonly T[],
  passType: PassType,
  passerPos: Vec3,
  targetPos: Vec3
): T | null {
  const seg = distancePointToSegmentXZ(ballPos, passerPos, targetPos);
  if (seg.t < 0.12 || seg.t > 0.88) {
    return null;
  }

  for (const def of defenders) {
    if (passType === 'lob') {
      // High lobs sail over stationary perimeter defenders; require jumping or landing-zone contest.
      const inLandingZone = seg.t >= 0.74 && ballPos.y <= 2.2;
      const jumpingForBall =
        (def.actionState === 'block_jump' || def.jumpY > 0.18) && ballPos.y <= 2.25 + def.jumpY;
      if (!inLandingZone && !jumpingForBall) {
        continue;
      }
    } else {
      const reachY = 2.02 + def.jumpY + (def.actionState === 'steal_swipe' ? 0.18 : 0);
      if (ballPos.y > reachY + 0.25) {
        continue;
      }
    }
    const { dist } = distancePointToSegmentXZ(def.position, prevPos, ballPos);
    const stealReach =
      def.actionState === 'steal_swipe'
        ? 0.86
        : def.actionState === 'block_jump'
          ? 0.78
          : 0.52;
    if (dist <= stealReach) {
      return def;
    }
  }
  return null;
}
