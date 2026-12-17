import { describe, expect, it } from 'vitest';
import { SeededRng } from '../../src/core/rng';
import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { CpuBrain } from '../../src/sim/ai';
import {
  findPassTarget,
  isPassingLaneOpen,
  solvePassArc,
} from '../../src/sim/passing';
import { Simulation } from '../../src/sim/sim';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type MatchConfig,
  type PlayerSnapshot,
  type TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;

function makeMockPlayer(
  slotId: number,
  team: 0 | 1,
  x: number,
  z: number,
  callingForPass = false
): PlayerSnapshot {
  return {
    slotId,
    team,
    control: 'cpu',
    bodyType: 'wing',
    archetype: 'playmaker',
    position: { x, y: 0, z },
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
    shotMeterGreenEnd: 0.8,
    lastTimingGrade: null,
    lastMakeChance: null,
    lastContest: null,
    lastShotType: null,
    passTargetSlotId: null,
    callingForPass,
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
  };
}

describe('Passing & Team Play (M4)', () => {
  it('selects directional teammate inside input cone', () => {
    const passer = makeMockPlayer(0, 0, 0, 7.6);
    const leftMate = makeMockPlayer(1, 0, -4.5, 5.5);
    const rightMate = makeMockPlayer(2, 0, 4.5, 5.5);

    const pickLeft = findPassTarget(passer, [leftMate, rightMate], -1, 0);
    const pickRight = findPassTarget(passer, [leftMate, rightMate], 1, 0);
    expect(pickLeft?.slotId).toBe(1);
    expect(pickRight?.slotId).toBe(2);
  });

  it('detects blocked vs open passing lanes and solves parabolic pass arcs', () => {
    const from = { x: -3, y: 0, z: 6 };
    const to = { x: 3, y: 0, z: 6 };
    const defenderInLane = makeMockPlayer(3, 1, 0, 6.1);
    const defenderFar = makeMockPlayer(3, 1, 0, 2.5);

    expect(isPassingLaneOpen(from, to, [defenderInLane])).toBe(false);
    expect(isPassingLaneOpen(from, to, [defenderFar])).toBe(true);

    const chest = solvePassArc({ x: -3, y: 1.3, z: 6 }, to, 'chest');
    const lob = solvePassArc({ x: -3, y: 1.3, z: 6 }, to, 'lob', 9.81, true);
    expect(lob.flightDuration).toBeGreaterThan(chest.flightDuration);
    expect(lob.velocity.y).toBeGreaterThan(chest.velocity.y);
  });

  it('completes chest pass in 2v2 and credits assist when teammate scores', () => {
    const cfg: MatchConfig = {
      seed: 77,
      mode: '2v2',
      courtId: 'night_park',
      rulesetId: 'street',
      courtGeometry: geom,
      slots: [
        { slotId: 0, team: 0, control: 'human_kb1', bodyType: 'guard', archetype: 'playmaker' },
        { slotId: 1, team: 0, control: 'human_kb2', bodyType: 'wing', archetype: 'sharpshooter' },
        { slotId: 2, team: 1, control: 'cpu', bodyType: 'guard', archetype: 'defender' },
        { slotId: 3, team: 1, control: 'cpu', bodyType: 'big', archetype: 'big' },
      ],
    };
    const sim = new Simulation(cfg, tuning);

    // Advance past check_ball phase (~1.0s)
    for (let i = 0; i < 65; i += 1) {
      sim.step(cfg.slots.map((s) => createNeutralCommand(s.slotId)));
    }
    expect(sim.getSnapshot().phase).toBe('live');

    // Off-ball slot 1 calls for pass; slot 0 fires chest pass toward slot 1 (to the right).
    let sawPassThrown = false;
    let sawPassCaught = false;
    for (let i = 0; i < 50; i += 1) {
      const cmds = cfg.slots.map((s) => {
        const c = createNeutralCommand(s.slotId);
        if (i === 0 && s.slotId === 1) c.actionBPressed = true;
        if (i === 2 && s.slotId === 0) {
          c.moveX = 1;
          c.actionBPressed = true;
        }
        return c;
      });
      sim.step(cmds);
      const snap = sim.getSnapshot();
      if (snap.events.some((e) => e.type === 'pass_thrown')) sawPassThrown = true;
      if (snap.events.some((e) => e.type === 'pass_caught')) sawPassCaught = true;
    }

    expect(sawPassThrown).toBe(true);
    expect(sawPassCaught).toBe(true);
    expect(sim.getSnapshot().ball.ownerSlotId).toBe(1);
  });

  it('triggers alley-oop flush on lob pass to rim cutter', () => {
    const cfg: MatchConfig = {
      seed: 88,
      mode: '2v2',
      courtId: 'night_park',
      rulesetId: 'street',
      courtGeometry: geom,
      slots: [
        { slotId: 0, team: 0, control: 'human_kb1', bodyType: 'guard', archetype: 'playmaker' },
        { slotId: 1, team: 0, control: 'human_kb2', bodyType: 'big', archetype: 'slasher' },
        { slotId: 2, team: 1, control: 'cpu', bodyType: 'guard', archetype: 'defender' },
        { slotId: 3, team: 1, control: 'cpu', bodyType: 'big', archetype: 'big' },
      ],
    };
    const sim = new Simulation(cfg, tuning);
    for (let i = 0; i < 65; i += 1) {
      sim.step(cfg.slots.map((s) => createNeutralCommand(s.slotId)));
    }

    // Move teammate 1 around the right wing and cut backdoor into the open paint for an alley-oop
    let sawOop = false;
    let sawLob = false;
    for (let i = 0; i < 200; i += 1) {
      const cmds = cfg.slots.map((s) => {
        const c = createNeutralCommand(s.slotId);
        if (s.slotId === 1) {
          if (i < 24) {
            c.moveX = 1;
            c.moveZ = -0.25;
            c.sprint = true;
          } else if (i < 82) {
            c.moveX = -0.42;
            c.moveZ = -0.9;
            c.sprint = true;
          }
        }
        if (s.slotId === 0) {
          if (i < 30) {
            c.moveX = -0.5;
          } else if (i >= 70 && i <= 90) {
            // Hold B >= 0.20s to launch lob toward rim cutter
            c.moveX = 0.5;
            c.moveZ = -1;
            if (i === 70) c.actionBPressed = true;
            c.actionBHeld = i < 88;
            if (i === 88) c.actionBReleased = true;
          }
        }
        return c;
      });
      sim.step(cmds);
      const snap = sim.getSnapshot();
      if (snap.events.some((e) => e.type === 'pass_thrown')) sawLob = true;
      if (snap.events.some((e) => e.type === 'alley_oop')) {
        sawOop = true;
        break;
      }
    }

    expect(sawLob).toBe(true);
    expect(sawOop).toBe(true);
  });

  it('keeps CPU teammates moving off-ball (< 2.0s stationary) in 3v3', () => {
    const cfg: MatchConfig = {
      seed: 404,
      mode: '3v3',
      courtId: 'night_park',
      rulesetId: 'classic',
      difficulty: 'pro',
      courtGeometry: geom,
      slots: [
        { slotId: 0, team: 0, control: 'cpu', bodyType: 'guard', archetype: 'playmaker' },
        { slotId: 1, team: 0, control: 'cpu', bodyType: 'wing', archetype: 'sharpshooter' },
        { slotId: 2, team: 0, control: 'cpu', bodyType: 'big', archetype: 'big' },
        { slotId: 3, team: 1, control: 'cpu', bodyType: 'guard', archetype: 'slasher' },
        { slotId: 4, team: 1, control: 'cpu', bodyType: 'wing', archetype: 'defender' },
        { slotId: 5, team: 1, control: 'cpu', bodyType: 'big', archetype: 'big' },
      ],
    };
    const sim = new Simulation(cfg, tuning);
    const brain = new CpuBrain();
    const rng = new SeededRng(404);
    const stillStreaks = new Map<number, number>();
    const maxStillStreak = new Map<number, number>();
    let prevPositions = sim.getSnapshot().players.map((p) => ({ ...p.position }));
    let totalPasses = 0;

    for (let t = 0; t < 1800; t += 1) {
      const snap = sim.getSnapshot();
      const cmds = cfg.slots.map((s) => brain.decideCommand(s.slotId, snap, 'pro', geom, rng));
      sim.step(cmds);
      const nextSnap = sim.getSnapshot();
      if (nextSnap.events.some((e) => e.type === 'pass_thrown')) totalPasses += 1;

      if (nextSnap.phase === 'live') {
        nextSnap.players.forEach((p, idx) => {
          if (!p.hasBall && p.team === nextSnap.offenseTeam) {
            const moved = Math.hypot(
              p.position.x - prevPositions[idx].x,
              p.position.z - prevPositions[idx].z
            );
            const cur = moved < 0.002 ? (stillStreaks.get(p.slotId) ?? 0) + 1 : 0;
            stillStreaks.set(p.slotId, cur);
            maxStillStreak.set(p.slotId, Math.max(maxStillStreak.get(p.slotId) ?? 0, cur));
          } else {
            stillStreaks.set(p.slotId, 0);
          }
        });
      }
      prevPositions = nextSnap.players.map((p) => ({ ...p.position }));
    }

    expect(totalPasses).toBeGreaterThan(2);
    for (const [slotId, streak] of maxStillStreak) {
      expect(streak, `Slot ${slotId} stood still >= 120 ticks`).toBeLessThan(120);
    }
  });
});
