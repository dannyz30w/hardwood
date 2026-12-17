import { describe, expect, it } from 'vitest';
import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { BallPhysicsWorld } from '../../src/physics/BallPhysicsWorld';
import { SeededRng } from '../../src/core/rng';
import { Simulation } from '../../src/sim/sim';
import { solveShotArc } from '../../src/sim/shooting';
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

  it('never leaves missed shots wedged on the rim across 60 varied court angles in Rapier3D', async () => {
    const physics = await BallPhysicsWorld.create(geom, tuning);
    const sim = new Simulation(makeConfig(313), tuning, physics);
    const rng = new SeededRng(909);

    for (let i = 0; i < 60; i += 1) {
      const ang = (i / 60) * Math.PI - Math.PI * 0.5;
      const dist = 2.0 + (i % 5) * 1.25;
      const releasePos = {
        x: Math.sin(ang) * dist,
        y: 2.35,
        z: Math.cos(ang) * dist + 0.5,
      };
      const solved = solveShotArc(releasePos, 'miss', 'jumper', geom, rng, tuning.gravity);
      const vx = solved.velocity.x;
      const vy = solved.velocity.y - tuning.gravity * solved.flightTimeSec;
      const vz = solved.velocity.z;
      physics.resetBall(solved.targetPos, { x: vx, y: vy, z: vz }, { x: 12, y: 0, z: 0 });
      sim.resetDemoBallDrop();
      physics.resetBall(solved.targetPos, { x: vx, y: Math.min(-1.2, vy), z: vz }, { x: 12, y: 0, z: 0 });

      for (let tick = 0; tick < 150; tick += 1) {
        sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
      }
      const endY = sim.getSnapshot().ball.position.y;
      expect(endY, `Shot ${i} stayed stuck near rim (y=${endY})`).toBeLessThan(2.2);
    }

    // Explicitly place a dead-stop ball right behind the rim pocket and verify watchdog/bracket clears it
    physics.resetBall({ x: 0, y: geom.rimHeight + 0.13, z: -0.26 }, { x: 0, y: 0, z: 0 });
    for (let tick = 0; tick < 90; tick += 1) {
      sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
    }
    expect(sim.getSnapshot().ball.position.y).toBeLessThan(2.2);
    physics.dispose();
  });

  it('keeps shooter airborne during shoot_release before smooth landing', () => {
    const cfg: MatchConfig = { ...makeConfig(19), mode: 'practice', demoMode: false };
    const sim = new Simulation(cfg, tuning);

    // Hold Action A (shoot_gather) until shot release
    for (let i = 0; i < 38; i += 1) {
      const cmd0 = { ...createNeutralCommand(0), actionAHeld: true, actionAPressed: i === 0 };
      sim.step([cmd0, createNeutralCommand(1)]);
    }
    // Release Action A
    sim.step([{ ...createNeutralCommand(0), actionAHeld: false, actionAReleased: true }, createNeutralCommand(1)]);
    const afterRelease = sim.getSnapshot().players[0];
    expect(afterRelease.actionState).toBe('shoot_release');
    expect(afterRelease.jumpY).toBeGreaterThan(0.2);

    // Step 45 more ticks (0.75s) -> shooter lands smoothly at jumpY === 0
    for (let i = 0; i < 45; i += 1) {
      sim.step([createNeutralCommand(0), createNeutralCommand(1)]);
    }
    const landed = sim.getSnapshot().players[0];
    expect(landed.jumpY).toBe(0);
  });
});
