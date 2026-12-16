import type { CourtGeometryConfig, Vec3 } from './types';

export function getBackboardFrontZ(geom: CourtGeometryConfig): number {
  return -(geom.rimRadius + geom.rimOffsetFromBackboard);
}

export function getFreeThrowLineZ(geom: CourtGeometryConfig): number {
  return getBackboardFrontZ(geom) + geom.freeThrowDistanceFromBoard;
}

export function getHalfCourtLineZ(geom: CourtGeometryConfig): number {
  return geom.baselineZ + geom.length;
}

export function getRimCenter(geom: CourtGeometryConfig): Vec3 {
  return { x: 0, y: geom.rimHeight, z: 0 };
}

export function getCheckBallSpot(geom: CourtGeometryConfig): Vec3 {
  return { x: 0, y: 0, z: geom.threePointRadius + 0.85 };
}

export function distanceToRim2D(x: number, z: number): number {
  return Math.hypot(x, z);
}

/**
 * Determines whether floor coordinate (x, z) is behind the 3-point line
 * (handling both the arc centered on (0,0) and the straight corner segments).
 */
export function isThreePointLocation(x: number, z: number, geom: CourtGeometryConfig): boolean {
  const absX = Math.abs(x);
  // Corner Z threshold where the arc intersects x = ±threePointCornerX.
  const cornerArcZ = Math.sqrt(
    Math.max(0, geom.threePointRadius * geom.threePointRadius - geom.threePointCornerX * geom.threePointCornerX)
  );
  if (z <= cornerArcZ) {
    return absX >= geom.threePointCornerX;
  }
  return distanceToRim2D(x, z) >= geom.threePointRadius;
}

export function isInsideBounds(x: number, z: number, geom: CourtGeometryConfig): boolean {
  const halfW = geom.width * 0.5;
  const maxZ = getHalfCourtLineZ(geom);
  return x >= -halfW && x <= halfW && z >= geom.baselineZ && z <= maxZ;
}

export function clampToCourt(
  x: number,
  z: number,
  radius: number,
  geom: CourtGeometryConfig
): { x: number; z: number } {
  const halfW = geom.width * 0.5 - radius;
  const minZ = geom.baselineZ + radius;
  const maxZ = getHalfCourtLineZ(geom) - radius;
  return {
    x: Math.max(-halfW, Math.min(halfW, x)),
    z: Math.max(minZ, Math.min(maxZ, z)),
  };
}
