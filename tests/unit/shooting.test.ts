import { describe, expect, it } from 'vitest';
import archetypesData from '../../src/data/archetypes.json';
import courtsData from '../../src/data/courts.json';
import tuningData from '../../src/data/tuning.json';
import { SeededRng } from '../../src/core/rng';
import {
  computeContest,
  computeGreenWindow,
  computeMakeChance,
  evaluateTimingGrade,
  solveShotArc,
} from '../../src/sim/shooting';
import type { ArchetypeRatings, CourtGeometryConfig, TuningConfig } from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;
const tuning = tuningData as TuningConfig;
const sharpRatings = archetypesData.archetypes.sharpshooter.ratings as ArchetypeRatings;

describe('Shooting math & ballistic arc solver', () => {
  it('shrinks green window under heavy contest and widens it when On Fire', () => {
    const open = computeGreenWindow(sharpRatings, 'jumper', 0.0, false, tuning);
    const contested = computeGreenWindow(sharpRatings, 'jumper', 0.9, false, tuning);
    const onFire = computeGreenWindow(sharpRatings, 'jumper', 0.0, true, tuning);

    expect(contested.end - contested.start).toBeLessThan(open.end - open.start);
    expect(onFire.end - onFire.start).toBeGreaterThan(open.end - open.start);
  });

  it('classifies timing grades accurately and scores open Perfect higher than contested Late', () => {
    const win = { center: 0.72, start: 0.64, end: 0.80 };
    expect(evaluateTimingGrade(0.72, win)).toBe('Perfect');
    expect(evaluateTimingGrade(0.60, win)).toBe('Good');
    expect(evaluateTimingGrade(0.30, win)).toBe('Early');
    expect(evaluateTimingGrade(0.96, win)).toBe('Late');

    const openPerfect = computeMakeChance({
      distanceMeters: 5.0,
      shotType: 'jumper',
      ratings: sharpRatings,
      grade: 'Perfect',
      contest: 0,
      onFire: false,
      speedAtRelease: 0,
    });
    const contestedLate = computeMakeChance({
      distanceMeters: 5.0,
      shotType: 'jumper',
      ratings: sharpRatings,
      grade: 'Late',
      contest: 0.85,
      onFire: false,
      speedAtRelease: 4.5,
    });
    expect(openPerfect).toBeGreaterThan(contestedLate);
  });

  it('computes higher contest when defender is close and jumping in front of shooter', () => {
    const shooter = {
      slotId: 0,
      position: { x: 0, y: 0, z: 6.0 },
      velocity: { x: 0, y: 0, z: 0 },
      facingYaw: Math.PI,
      jumpY: 0.3,
      actionState: 'shoot_gather',
      actionTimer: 0,
      onFire: false,
      ratings: sharpRatings,
    };
    const closeJumpDef = {
      ...shooter,
      slotId: 1,
      position: { x: 0, y: 0, z: 5.0 },
      jumpY: 0.5,
      actionState: 'block_jump',
    };
    const farDef = {
      ...shooter,
      slotId: 1,
      position: { x: 4, y: 0, z: 4 },
      jumpY: 0,
      actionState: 'idle',
    };

    expect(computeContest(shooter, [closeJumpDef], geom, tuning)).toBeGreaterThan(
      computeContest(shooter, [farDef], geom, tuning)
    );
  });

  it('solves parabolic make arc landing at rim center (0, 3.05, 0)', () => {
    const rng = new SeededRng(12);
    const start = { x: -2.4, y: 2.2, z: 6.2 };
    const solved = solveShotArc(start, 'make', 'jumper', geom, rng, tuning.gravity);
    const t = solved.flightTimeSec;
    const endX = start.x + solved.velocity.x * t;
    const endY = start.y + solved.velocity.y * t - 0.5 * tuning.gravity * t * t;
    const endZ = start.z + solved.velocity.z * t;

    expect(Math.hypot(endX - 0, endZ - 0)).toBeLessThan(0.08);
    expect(Math.abs(endY - geom.rimHeight)).toBeLessThan(0.08);
  });
});
