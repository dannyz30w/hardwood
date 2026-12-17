import difficultyData from '../data/difficulty.json';
import type { SeededRng } from '../core/rng';
import { distanceToRim2D, getRimCenter } from './court';
import { isPassingLaneOpen } from './passing';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type DifficultyConfig,
  type DifficultyId,
  type MatchSnapshot,
  type PlayerCommand,
  type PlayerSnapshot,
  type Vec3,
} from './types';

interface SlotAiMemory {
  nextDecisionTick: number;
  intent:
    | 'drive'
    | 'shoot'
    | 'step_back'
    | 'pass'
    | 'lob'
    | 'clear_arc'
    | 'space'
    | 'cut'
    | 'screen'
    | 'guard'
    | 'chase_ball';
  moveX: number;
  moveZ: number;
  sprint: boolean;
  holdingShot: boolean;
  lobHoldTicks: number;
  targetReleaseProgress: number;
  driveLaneSign: number;
  offenseElapsedTicks: number;
  stationaryTicks: number;
  cutTicksRemaining: number;
  relocateSeed: number;
  lastPos: Vec3;
}

const PERIMETER_SPOTS: readonly Vec3[] = [
  { x: 0.0, y: 0, z: 7.75 },
  { x: -4.8, y: 0, z: 5.9 },
  { x: 4.8, y: 0, z: 5.9 },
  { x: -5.8, y: 0, z: 2.0 },
  { x: 5.8, y: 0, z: 2.0 },
];

export function resolveDifficulty(id: DifficultyId): DifficultyConfig {
  const table = difficultyData.difficulties as Record<DifficultyId, DifficultyConfig>;
  return table[id] ?? table.pro;
}

/**
 * Deterministic CPU utility AI driven by difficulty.json and SeededRng.
 * Supports 1v1, 2v2, and 3v3 offense spacing, cuts, screens, passing, alley-oops, and help defense.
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
        lobHoldTicks: 0,
        targetReleaseProgress: 0.72,
        driveLaneSign: rng.chance(0.5) ? 1 : -1,
        offenseElapsedTicks: 0,
        stationaryTicks: 0,
        cutTicksRemaining: 0,
        relocateSeed: slotId,
        lastPos: { ...player.position },
      };
      this.memory.set(slotId, mem);
    }

    const cmd = createNeutralCommand(slotId);

    if (snapshot.phase !== 'live') {
      mem.holdingShot = false;
      mem.lobHoldTicks = 0;
      mem.offenseElapsedTicks = 0;
      mem.stationaryTicks = 0;
      mem.cutTicksRemaining = 0;
      mem.lastPos = { ...player.position };
      return cmd;
    }

    // Track movement delta to ensure off-ball CPU teammates never stand idle >= 2 seconds.
    const movedDist = Math.hypot(
      player.position.x - mem.lastPos.x,
      player.position.z - mem.lastPos.z
    );
    mem.lastPos = { ...player.position };
    if (movedDist < 0.004) {
      mem.stationaryTicks += 1;
    } else {
      mem.stationaryTicks = 0;
    }

    if (mem.cutTicksRemaining > 0) {
      mem.cutTicksRemaining -= 1;
    }

    if (player.hasBall) {
      mem.offenseElapsedTicks += 1;
    } else {
      mem.offenseElapsedTicks = 0;
    }

    // Active lob hold (13 ticks -> triggers lob/alley-oop pass).
    if (mem.lobHoldTicks > 0 && player.hasBall) {
      mem.lobHoldTicks -= 1;
      cmd.moveX = mem.moveX;
      cmd.moveZ = mem.moveZ;
      if (mem.lobHoldTicks === 0) {
        cmd.actionBHeld = false;
        cmd.actionBReleased = true;
      } else {
        cmd.actionBHeld = true;
      }
      return cmd;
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
      const teammates = snapshot.players.filter(
        (p) => p.team === player.team && p.slotId !== player.slotId
      );
      const nearestOpp = this.findNearest(player, opponents);

      if (
        snapshot.ball.state === 'Pass' &&
        snapshot.ball.targetSlotId === player.slotId
      ) {
        const dx = snapshot.ball.position.x - player.position.x;
        const dz = snapshot.ball.position.z - player.position.z;
        const len = Math.max(0.001, Math.hypot(dx, dz));
        mem.intent = 'chase_ball';
        mem.moveX = dx / len;
        mem.moveZ = dz / len;
        mem.sprint = len > 1.0;
      } else if (snapshot.ball.state === 'Free') {
        mem.intent = 'chase_ball';
        const dx = snapshot.ball.position.x - player.position.x;
        const dz = snapshot.ball.position.z - player.position.z;
        const len = Math.max(0.001, Math.hypot(dx, dz));
        mem.moveX = dx / len;
        mem.moveZ = dz / len;
        mem.sprint = len > 1.2;
        if (len < 1.3 && snapshot.ball.position.y > 1.4 && rng.chance(0.45)) {
          cmd.actionAPressed = true;
        }
      } else if (player.hasBall) {
        if (snapshot.mustClearArc) {
          mem.intent = 'clear_arc';
          const clearedMate = teammates.find(
            (m) =>
              m.position.z > geom.threePointRadius + 0.3 &&
              isPassingLaneOpen(player.position, m.position, opponents, 0.85)
          );
          if (clearedMate && rng.chance(0.65)) {
            const dx = clearedMate.position.x - player.position.x;
            const dz = clearedMate.position.z - player.position.z;
            const dLen = Math.max(0.001, Math.hypot(dx, dz));
            mem.moveX = dx / dLen;
            mem.moveZ = dz / dLen;
            cmd.actionBPressed = true;
          } else {
            mem.moveX = Math.sin(snapshot.tick * 0.09) * 0.85;
            mem.moveZ = 1.0;
            mem.sprint = true;
          }
        } else {
          const distRim = distanceToRim2D(player.position.x, player.position.z);
          const oppDist = nearestOpp
            ? Math.hypot(nearestOpp.position.x - player.position.x, nearestOpp.position.z - player.position.z)
            : 4.0;
          const isOpen = oppDist >= 1.85;
          const forceAttack = mem.offenseElapsedTicks > 190;
          const shotClockUrgent =
            snapshot.shotClockSec !== null && snapshot.shotClockSec < 3.0;

          const passCandidate = this.pickBestPassCandidate(
            player,
            teammates,
            opponents,
            oppDist
          );

          if (
            shotClockUrgent ||
            forceAttack ||
            (distRim <= 2.35 && rng.chance(0.66)) ||
            (isOpen && distRim <= 7.5 && rng.chance(0.36 + diff.shotSelectionQuality * 0.25))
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
          } else if (
            passCandidate &&
            (passCandidate.forcedByCall ||
              rng.chance(0.34 + diff.shotSelectionQuality * 0.24))
          ) {
            const dx = passCandidate.mate.position.x - player.position.x;
            const dz = passCandidate.mate.position.z - player.position.z;
            const dLen = Math.max(0.001, Math.hypot(dx, dz));
            mem.moveX = dx / dLen;
            mem.moveZ = dz / dLen;
            mem.sprint = false;
            if (passCandidate.isLob) {
              mem.intent = 'lob';
              mem.lobHoldTicks = 13;
              cmd.actionBPressed = true;
              cmd.actionBHeld = true;
            } else {
              mem.intent = 'pass';
              cmd.actionBPressed = true;
            }
          } else {
            mem.intent = 'drive';
            const toRimX = rim.x - player.position.x;
            const toRimZ = rim.z - player.position.z;
            const len = Math.max(0.001, Math.hypot(toRimX, toRimZ));
            const dirX = toRimX / len;
            const dirZ = toRimZ / len;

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
              cmd.actionCPressed = true;
            }
          }
        }
      } else if (player.team === snapshot.offenseTeam) {
        this.decideOffBallOffense(player, mem, snapshot, teammates, opponents, rim, rng, cmd);
      } else {
        this.decideDefense(player, mem, snapshot, opponents, diff, rim, rng, cmd);
      }
    }

    cmd.moveX = mem.moveX;
    cmd.moveZ = mem.moveZ;
    cmd.sprint = mem.sprint;
    return cmd;
  }

  private pickBestPassCandidate(
    passer: PlayerSnapshot,
    teammates: readonly PlayerSnapshot[],
    opponents: readonly PlayerSnapshot[],
    passerOppDist: number
  ): { mate: PlayerSnapshot; isLob: boolean; forcedByCall: boolean } | null {
    if (teammates.length === 0) return null;

    let best: { mate: PlayerSnapshot; score: number; isLob: boolean; forcedByCall: boolean } | null = null;
    for (const mate of teammates) {
      const laneOpen = isPassingLaneOpen(passer.position, mate.position, opponents, 0.85);
      if (!laneOpen && !mate.callingForPass) continue;

      const mateNearestOpp = this.findNearest(mate, opponents);
      const mateOppDist = mateNearestOpp
        ? Math.hypot(mateNearestOpp.position.x - mate.position.x, mateNearestOpp.position.z - mate.position.z)
        : 4.5;
      const mateDistRim = distanceToRim2D(mate.position.x, mate.position.z);

      if (mate.callingForPass && laneOpen) {
        return { mate, isLob: mateDistRim < 3.2 && mateOppDist > 1.3, forcedByCall: true };
      }

      if (!laneOpen) continue;

      const rimCutBonus = mateDistRim < 3.3 && mateOppDist >= 1.5 ? 2.1 : 0;
      const opennessAdvantage = mateOppDist - passerOppDist;
      const isOpenLook = mateOppDist >= 1.9 && mateDistRim <= 7.6 ? 1.2 : 0;
      const score = opennessAdvantage + rimCutBonus + isOpenLook;

      if (score > 0.7 && (!best || score > best.score)) {
        best = {
          mate,
          score,
          isLob: mateDistRim < 3.3 && mateOppDist >= 1.5,
          forcedByCall: false,
        };
      }
    }

    return best ? { mate: best.mate, isLob: best.isLob, forcedByCall: best.forcedByCall } : null;
  }

  private decideOffBallOffense(
    player: PlayerSnapshot,
    mem: SlotAiMemory,
    snapshot: MatchSnapshot,
    teammates: readonly PlayerSnapshot[],
    opponents: readonly PlayerSnapshot[],
    rim: Vec3,
    rng: SeededRng,
    cmd: PlayerCommand
  ): void {
    const handler = teammates.find((m) => m.hasBall) ?? teammates[0];
    const nearestOpp = this.findNearest(player, opponents);
    const oppDist = nearestOpp
      ? Math.hypot(nearestOpp.position.x - player.position.x, nearestOpp.position.z - player.position.z)
      : 4.0;

    const needsMovementReset = mem.stationaryTicks >= 65;

    if (
      mem.cutTicksRemaining <= 0 &&
      (needsMovementReset || (oppDist < 1.9 && rng.chance(0.28)) || rng.chance(0.14))
    ) {
      if (rng.chance(0.55)) {
        mem.intent = 'cut';
        mem.cutTicksRemaining = 70;
      } else {
        mem.intent = rng.chance(0.25) && handler ? 'screen' : 'space';
        mem.relocateSeed = (mem.relocateSeed + 1) % PERIMETER_SPOTS.length;
      }
    }

    let target: Vec3;
    if (mem.cutTicksRemaining > 0) {
      mem.intent = 'cut';
      const side = player.position.x >= 0 ? 1.15 : -1.15;
      target = { x: side, y: 0, z: rim.z + 1.6 };
      if (oppDist >= 1.7 && distanceToRim2D(player.position.x, player.position.z) < 4.5 && rng.chance(0.35)) {
        cmd.actionBPressed = true;
      }
    } else if (mem.intent === 'screen' && handler) {
      const handlerOpp = this.findNearest(handler, opponents);
      const screenBase = handlerOpp ?? handler;
      const sideX = handler.position.x >= 0 ? -0.95 : 0.95;
      target = { x: screenBase.position.x + sideX, y: 0, z: screenBase.position.z + 0.35 };
    } else {
      mem.intent = 'space';
      let bestSpot = PERIMETER_SPOTS[mem.relocateSeed % PERIMETER_SPOTS.length];
      let bestScore = -Infinity;
      for (let i = 0; i < PERIMETER_SPOTS.length; i += 1) {
        const idx = (i + mem.relocateSeed) % PERIMETER_SPOTS.length;
        const spot = PERIMETER_SPOTS[idx];
        let minMateDist = Infinity;
        for (const m of teammates) {
          const d = Math.hypot(m.position.x - spot.x, m.position.z - spot.z);
          if (d < minMateDist) minMateDist = d;
        }
        const travel = Math.hypot(player.position.x - spot.x, player.position.z - spot.z);
        const s = minMateDist - travel * 0.12 + (snapshot.mustClearArc && spot.z > 6.8 ? 2.5 : 0);
        if (s > bestScore) {
          bestScore = s;
          bestSpot = spot;
        }
      }
      const sway = Math.sin(snapshot.tick * 0.045 + player.slotId * 1.9) * 0.55;
      target = { x: bestSpot.x + sway, y: 0, z: bestSpot.z };
    }

    const dx = target.x - player.position.x;
    const dz = target.z - player.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.18) {
      mem.moveX = dx / dist;
      mem.moveZ = dz / dist;
      mem.sprint = mem.intent === 'cut' || dist > 2.2;
    } else {
      const driftAngle = snapshot.tick * 0.08 + player.slotId;
      mem.moveX = Math.cos(driftAngle) * 0.45;
      mem.moveZ = Math.sin(driftAngle) * 0.45;
      mem.sprint = false;
    }
  }

  private decideDefense(
    player: PlayerSnapshot,
    mem: SlotAiMemory,
    snapshot: MatchSnapshot,
    opponents: readonly PlayerSnapshot[],
    diff: DifficultyConfig,
    rim: Vec3,
    rng: SeededRng,
    cmd: PlayerCommand
  ): void {
    mem.intent = 'guard';
    const defTeam = snapshot.players
      .filter((p) => p.team === player.team)
      .sort((a, b) => a.slotId - b.slotId);
    const offTeam = [...opponents].sort((a, b) => a.slotId - b.slotId);
    const myIdx = Math.max(0, defTeam.findIndex((p) => p.slotId === player.slotId));
    const assignment = offTeam[myIdx % Math.max(1, offTeam.length)] ?? opponents[0];
    if (!assignment) return;

    const handler = opponents.find((o) => o.hasBall);

    const toManX = assignment.position.x - rim.x;
    const toManZ = assignment.position.z - rim.z;
    const hDist = Math.max(0.2, Math.hypot(toManX, toManZ));

    const baseGap = assignment.hasBall
      ? diff.defenderGapMeters
      : diff.defenderGapMeters + 0.95;
    const desiredDist = Math.max(0.8, hDist - baseGap);
    let targetX = rim.x + (toManX / hDist) * desiredDist;
    let targetZ = rim.z + (toManZ / hDist) * desiredDist;

    if (handler && !assignment.hasBall) {
      const handlerRimDist = distanceToRim2D(handler.position.x, handler.position.z);
      if (handlerRimDist < 3.4) {
        const helpWeight = Math.min(0.6, diff.helpSpeed * 0.55);
        targetX = targetX * (1 - helpWeight) + (rim.x + handler.position.x) * 0.5 * helpWeight;
        targetZ = targetZ * (1 - helpWeight) + (rim.z + handler.position.z) * 0.5 * helpWeight;
      }
    }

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

    const contestTarget =
      handler &&
      Math.hypot(handler.position.x - player.position.x, handler.position.z - player.position.z) < 2.35
        ? handler
        : assignment;
    const distToTarget = Math.hypot(
      contestTarget.position.x - player.position.x,
      contestTarget.position.z - player.position.z
    );

    if (contestTarget.actionState === 'shoot_gather' && distToTarget < 2.3) {
      if (rng.chance(0.55 + diff.helpSpeed * 0.35)) {
        cmd.actionAPressed = true;
      }
    } else if (
      contestTarget.hasBall &&
      distToTarget < 1.32 &&
      rng.chance(diff.stealAggression * 0.25)
    ) {
      cmd.actionBPressed = true;
    }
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
