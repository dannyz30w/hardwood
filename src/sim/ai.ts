import difficultyData from '../data/difficulty.json';
import type { SeededRng } from '../core/rng';
import { distanceToRim2D, getRimCenter } from './court';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type DifficultyConfig,
  type DifficultyId,
  type MatchSnapshot,
  type PlayerCommand,
  type PlayerSnapshot,
} from './types';

interface SlotAiMemory {
  nextDecisionTick: number;
  intent: 'drive' | 'shoot' | 'step_back' | 'clear_arc' | 'guard' | 'chase_ball';
  moveX: number;
  moveZ: number;
  sprint: boolean;
  holdingShot: boolean;
  targetReleaseProgress: number;
  driveLaneSign: number;
  offenseElapsedTicks: number;
}

export function resolveDifficulty(id: DifficultyId): DifficultyConfig {
  const table = difficultyData.difficulties as Record<DifficultyId, DifficultyConfig>;
  return table[id] ?? table.pro;
}

/**
 * Deterministic CPU utility AI driven by difficulty.json and SeededRng.
 * Produces the exact same PlayerCommand structure as human controllers.
 */
export class CpuBrain {
  private readonly memory = new Map<number, SlotAiMemory>();

  reset(): void {
    this.memory.clear();
  }

  decideCommand(
    slotId: number,
    snapshot: MatchSnapshot,
    difficultyId: DifficultyId,
    geom: CourtGeometryConfig,
    rng: SeededRng
  ): PlayerCommand {
    const player = snapshot.players.find((p) => p.slotId === slotId);
    if (!player) return createNeutralCommand(slotId);

    const diff = resolveDifficulty(difficultyId);
    let mem = this.memory.get(slotId);
    if (!mem) {
      mem = {
        nextDecisionTick: 0,
        intent: 'guard',
        moveX: 0,
        moveZ: 0,
        sprint: false,
        holdingShot: false,
        targetReleaseProgress: 0.72,
        driveLaneSign: rng.chance(0.5) ? 1 : -1,
        offenseElapsedTicks: 0,
      };
      this.memory.set(slotId, mem);
    }

    const cmd = createNeutralCommand(slotId);

    if (snapshot.phase !== 'live') {
      mem.holdingShot = false;
      mem.offenseElapsedTicks = 0;
      return cmd;
    }

    // Track offense possession duration to guarantee no AI match ever stalls.
    if (player.hasBall) {
      mem.offenseElapsedTicks += 1;
    } else {
      mem.offenseElapsedTicks = 0;
    }

    // Handle active shot release timing every tick so releases stay crisp.
    if (mem.holdingShot && player.hasBall) {
      if (player.actionState === 'shoot_gather' && player.shotMeterProgress !== null) {
        if (player.shotMeterProgress >= mem.targetReleaseProgress) {
          cmd.actionAReleased = true;
          cmd.actionAHeld = false;
          mem.holdingShot = false;
          return cmd;
        }
        cmd.actionAHeld = true;
        return cmd;
      }
      // Still waiting to enter shoot_gather (e.g., finishing dribble_move or check_ball); keep pressing A.
      cmd.actionAPressed = true;
      cmd.actionAHeld = true;
      return cmd;
    }
    mem.holdingShot = false;

    // Re-evaluate tactical utility every ~100 ms + reaction delay.
    if (snapshot.tick >= mem.nextDecisionTick) {
      const baseTicks = 6; // 100 ms at 60 Hz
      const delayTicks = Math.round((diff.reactionDelayMs / 1000) * 60);
      mem.nextDecisionTick = snapshot.tick + Math.max(baseTicks, Math.round(delayTicks * 0.5));

      const rim = getRimCenter(geom);
      const opponents = snapshot.players.filter((p) => p.team !== player.team);
      const nearestOpp = this.findNearest(player, opponents);

      if (snapshot.ball.state === 'Free') {
        mem.intent = 'chase_ball';
        const dx = snapshot.ball.position.x - player.position.x;
        const dz = snapshot.ball.position.z - player.position.z;
        const len = Math.max(0.001, Math.hypot(dx, dz));
        mem.moveX = dx / len;
        mem.moveZ = dz / len;
        mem.sprint = len > 1.2;
        if (len < 1.3 && snapshot.ball.position.y > 1.4 && rng.chance(0.45)) {
          cmd.actionAPressed = true; // Rebound jump
        }
      } else if (player.hasBall) {
        // Must clear the 3pt arc first after a steal or defensive rebound.
        if (snapshot.mustClearArc) {
          mem.intent = 'clear_arc';
          const weaveX = Math.sin(snapshot.tick * 0.09) * 0.85;
          mem.moveX = weaveX;
          mem.moveZ = 1.0; // Move decisively toward +Z beyond 6.75 m arc
          mem.sprint = true;
        } else {
          const distRim = distanceToRim2D(player.position.x, player.position.z);
          const oppDist = nearestOpp
            ? Math.hypot(nearestOpp.position.x - player.position.x, nearestOpp.position.z - player.position.z)
            : 4.0;
          const isOpen = oppDist >= 1.85;
          const forceAttack = mem.offenseElapsedTicks > 190; // ~3.2 s max before forcing action
          const shotClockUrgent =
            snapshot.shotClockSec !== null && snapshot.shotClockSec < 3.0;

          if (
            shotClockUrgent ||
            forceAttack ||
            (distRim <= 2.3 && rng.chance(0.62)) ||
            (isOpen && distRim <= 7.5 && rng.chance(0.22 + diff.shotSelectionQuality * 0.26))
          ) {
            mem.intent = 'shoot';
            mem.moveX = 0;
            mem.moveZ = 0;
            mem.sprint = false;
            mem.holdingShot = true;

            const center =
              (player.shotMeterGreenStart + player.shotMeterGreenEnd) * 0.5 || 0.72;
            const hitPerfect = rng.chance(diff.perfectTimingRate);
            mem.targetReleaseProgress = hitPerfect
              ? center + rng.range(-0.025, 0.025)
              : center + rng.range(-0.18, 0.16);
            cmd.actionAPressed = true;
            cmd.actionAHeld = true;
          } else {
            // Drive toward the rim with an angled lane + occasional dribble move.
            mem.intent = 'drive';
            const toRimX = rim.x - player.position.x;
            const toRimZ = rim.z - player.position.z;
            const len = Math.max(0.001, Math.hypot(toRimX, toRimZ));
            const dirX = toRimX / len;
            const dirZ = toRimZ / len;

            // Angle slightly laterally around the defender.
            if (rng.chance(0.25)) mem.driveLaneSign *= -1;
            const sideX = -dirZ * mem.driveLaneSign;
            const sideZ = dirX * mem.driveLaneSign;
            const latWeight = oppDist < 2.2 ? 0.65 : 0.2;

            const vx = dirX + sideX * latWeight;
            const vz = dirZ + sideZ * latWeight;
            const vLen = Math.max(0.001, Math.hypot(vx, vz));
            mem.moveX = vx / vLen;
            mem.moveZ = vz / vLen;
            mem.sprint = true;

            if (oppDist < 1.9 && distRim > 2.6 && rng.chance(0.32)) {
              cmd.actionCPressed = true; // Crossover / step-back / spin
            }
          }
        }
      } else {
        // Defense (or off-ball teammate)
        mem.intent = 'guard';
        const handler =
          snapshot.players.find((p) => p.slotId === snapshot.ball.ownerSlotId) ?? nearestOpp;
        if (handler) {
          const rim = getRimCenter(geom);
          const toHandlerX = handler.position.x - rim.x;
          const toHandlerZ = handler.position.z - rim.z;
          const hDist = Math.max(0.2, Math.hypot(toHandlerX, toHandlerZ));

          // Stand between the ball handler and the hoop at difficulty's gap size.
          const desiredDist = Math.max(0.8, hDist - diff.defenderGapMeters);
          const targetX = rim.x + (toHandlerX / hDist) * desiredDist;
          const targetZ = rim.z + (toHandlerZ / hDist) * desiredDist;

          const dx = targetX - player.position.x;
          const dz = targetZ - player.position.z;
          const distToSpot = Math.hypot(dx, dz);

          if (distToSpot > 0.16) {
            mem.moveX = dx / distToSpot;
            mem.moveZ = dz / distToSpot;
            mem.sprint = distToSpot > 1.3;
          } else {
            mem.moveX = 0;
            mem.moveZ = 0;
            mem.sprint = false;
          }

          const distToHandler = Math.hypot(
            handler.position.x - player.position.x,
            handler.position.z - player.position.z
          );
          if (handler.actionState === 'shoot_gather' && distToHandler < 2.2) {
            if (rng.chance(0.55 + diff.helpSpeed * 0.35)) {
              cmd.actionAPressed = true; // Contest / block jump
            }
          } else if (
            handler.hasBall &&
            distToHandler < 1.32 &&
            rng.chance(diff.stealAggression * 0.25)
          ) {
            cmd.actionBPressed = true; // Steal swipe
          }
        }
      }
    }

    cmd.moveX = mem.moveX;
    cmd.moveZ = mem.moveZ;
    cmd.sprint = mem.sprint;
    return cmd;
  }

  private findNearest(
    origin: PlayerSnapshot,
    candidates: readonly PlayerSnapshot[]
  ): PlayerSnapshot | null {
    let best: PlayerSnapshot | null = null;
    let bestD = Infinity;
    for (const c of candidates) {
      const d = Math.hypot(c.position.x - origin.position.x, c.position.z - origin.position.z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }
}
