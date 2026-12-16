import { describe, expect, it } from 'vitest';
import courtsData from '../../src/data/courts.json';
import {
  clampToCourt,
  distanceToRim2D,
  getBackboardFrontZ,
  getFreeThrowLineZ,
  getHalfCourtLineZ,
  getRimCenter,
  isInsideBounds,
  isThreePointLocation,
} from '../../src/sim/court';
import type { CourtGeometryConfig } from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;

describe('Court regulation geometry', () => {
  it('places rim at (0, 3.05, 0) and backboard 4.57 m from free-throw line', () => {
    const rim = getRimCenter(geom);
    expect(rim).toEqual({ x: 0, y: 3.05, z: 0 });
    const ftZ = getFreeThrowLineZ(geom);
    const boardZ = getBackboardFrontZ(geom);
    expect(ftZ - boardZ).toBeCloseTo(4.57, 4);
    expect(getHalfCourtLineZ(geom) - geom.baselineZ).toBeCloseTo(14.3, 4);
  });

  it('classifies 2-point vs 3-point floor coordinates accurately', () => {
    // Inside paint / free throw line -> 2pt
    expect(isThreePointLocation(0, 4.19, geom)).toBe(false);
    expect(distanceToRim2D(0, 4.19)).toBeCloseTo(4.19, 2);

    // Top of key behind 6.75 m arc -> 3pt
    expect(isThreePointLocation(0, 7.0, geom)).toBe(true);

    // Deep corner behind 6.60 m straight corner line -> 3pt
    expect(isThreePointLocation(6.7, -0.5, geom)).toBe(true);
    expect(isThreePointLocation(-6.7, 0.2, geom)).toBe(true);
  });

  it('clamps entities inside court bounds', () => {
    expect(isInsideBounds(0, 4, geom)).toBe(true);
    expect(isInsideBounds(20, 4, geom)).toBe(false);
    const clamped = clampToCourt(20, -10, 0.34, geom);
    expect(clamped.x).toBeLessThanOrEqual(geom.width * 0.5);
    expect(clamped.z).toBeGreaterThanOrEqual(geom.baselineZ);
  });
});
