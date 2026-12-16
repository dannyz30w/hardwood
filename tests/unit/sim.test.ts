import { describe, expect, it } from 'vitest';
import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { BallPhysicsWorld } from '../../src/physics/BallPhysicsWorld';
import { Simulation } from '../../src/sim/sim';
import {
  createNeutralCommand,
  type CourtGeometryConfig,
  type MatchConfig,
  type TuningConfig,
} from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;

function makeConfig(seed = 101): MatchConfig {
  return {
    seed,
    mode: '1v1',
    courtId: 'night_park',
    rulesetId: 'street',
    demoMode: true,
    courtGeometry: geom,
    slots: [
      { slotId: 0, team: 0, control: 'human_kb1', bodyType: 'guard', archetype: 'playmaker' },
      { slotId: 1, team: 1, control: 'cpu', bodyType: 'wing', archetype: 'defender' },
    ],
  };
}

describe('Simulation & Rapier BallPhysicsWorld', () => {
  it('replays deterministically for identical seed and commands', () => {
    const simA = new Simulation(makeConfig(42), tuning);
    const simB = new Simulation(makeConfig(42), tuning);

    for (let tick = 0; tick < 300; tick += 1) {
      const cmd0 = { ...createNeutralCommand(0), moveX: Math.sin(tick * 0.05), moveZ: -0.5, sprint: tick % 40 < 20 };
      const cmd1 = createNeutralCommand(1);
      simA.step([cmd0, cmd1]);
      simB.step([cmd0, cmd1]);
    }

    expect(simA.getSnapshot()).toEqual(simB.getSnapshot());
  });

  it('drops and bounces basketball under 9.81 m/s^2 using Rapier3D + rim collider ring', async () => {
    const physics = await BallPhysicsWorld.create(geom, tuning);
    const sim = new Simulation(makeConfig(7), tuning, physics);

    // Drop ball slightly off-rim center so it grazes the 16-segment rim ring and bounces on floor.
    physics.resetBall({ x: 0.21, y: geom.rimHeight + 0.6, z: 0 }, { x: 0, y: 0, z: 0 });

    let sawRimHit = false;
    let sawFloorBounce = false;
    for (let i = 0; i < 240; i += 1) {
      sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
      const snap = sim.getSnapshot();
      expect(Number.isFinite(snap.ball.position.x)).toBe(true);
      expect(Number.isFinite(snap.ball.position.y)).toBe(true);
      expect(Number.isFinite(snap.ball.position.z)).toBe(true);
      expect(snap.ball.position.y).toBeGreaterThanOrEqual(tuning.ballRadius - 0.03);
      for (const ev of snap.events) {
        if (ev.type === 'rim_hit') sawRimHit = true;
        if (ev.type === 'ball_bounce') sawFloorBounce = true;
      }
    }

    expect(sawRimHit).toBe(true);
    expect(sawFloorBounce).toBe(true);
    physics.dispose();
  });
});
