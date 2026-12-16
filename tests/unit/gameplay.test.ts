import { describe, expect, it } from 'vitest';
import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { Simulation } from '../../src/sim/sim';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type MatchConfig,
  type TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;

function makeLiveMatch(seed = 55): MatchConfig {
  return {
    seed,
    mode: '1v1',
    courtId: 'night_park',
    rulesetId: 'street',
    courtGeometry: geom,
    slots: [
      { slotId: 0, team: 0, control: 'human_kb1', bodyType: 'guard', archetype: 'playmaker' },
      { slotId: 1, team: 1, control: 'human_kb2', bodyType: 'wing', archetype: 'defender' },
    ],
  };
}

function advancePastCheckBall(sim: Simulation): void {
  for (let i = 0; i < 45; i += 1) {
    sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
  }
}

describe('M1 Gameplay mechanics (dribble moves, pump fake, steal, block)', () => {
  it('triggers dribble move on Action C and swaps dribble hand', () => {
    const sim = new Simulation(makeLiveMatch(12), tuning);
    advancePastCheckBall(sim);
    const before = sim.getSnapshot().players[0];

    sim.step([
      { ...createNeutralCommand(0), moveX: 1, actionCPressed: true },
      createNeutralCommand(1),
    ]);
    const after = sim.getSnapshot().players[0];
    expect(after.actionState).toBe('dribble_move');
    expect(after.dribbleHand).not.toBe(before.dribbleHand);
  });

  it('triggers pump fake on quick Action A tap and shot on hold+release', () => {
    const sim = new Simulation(makeLiveMatch(19), tuning);
    advancePastCheckBall(sim);

    // Quick tap (2 ticks -> ~0.033 s < pumpFakeMaxHoldSec)
    sim.step([{ ...createNeutralCommand(0), actionAPressed: true, actionAHeld: true }, createNeutralCommand(1)]);
    sim.step([{ ...createNeutralCommand(0), actionAReleased: true, actionAHeld: false }, createNeutralCommand(1)]);
    expect(sim.getSnapshot().players[0].actionState).toBe('pump_fake');

    // Wait out pump fake, then hold Action A for 0.43 s and release.
    for (let i = 0; i < 30; i += 1) {
      sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
    }
    sim.step([{ ...createNeutralCommand(0), actionAPressed: true, actionAHeld: true }, createNeutralCommand(1)]);
    for (let i = 0; i < 25; i += 1) {
      sim.step([{ ...createNeutralCommand(0), actionAHeld: true }, createNeutralCommand(1)]);
    }
    sim.step([{ ...createNeutralCommand(0), actionAReleased: true, actionAHeld: false }, createNeutralCommand(1)]);

    const snap = sim.getSnapshot();
    expect(snap.ball.state).toBe('Shot');
    expect(snap.players[0].lastTimingGrade).not.toBeNull();
    expect(snap.players[0].lastMakeChance).not.toBeNull();
  });

  it('enforces 0.4 s recovery on a missed steal swipe', () => {
    const sim = new Simulation(makeLiveMatch(21), tuning);
    advancePastCheckBall(sim);

    // Back P1 away so defender is out of steal range.
    for (let i = 0; i < 20; i += 1) {
      sim.step([{ ...createNeutralCommand(0), moveZ: 1 }, createNeutralCommand(1)]);
    }
    sim.step([createNeutralCommand(0), { ...createNeutralCommand(1), actionBPressed: true }]);
    const def = sim.getSnapshot().players[1];
    expect(def.actionState).toBe('steal_swipe');
    expect(def.actionTimer).toBeCloseTo(tuning.stealRecoverySec, 2);
  });
});
