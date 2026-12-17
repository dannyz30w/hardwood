import rulesetsData from '../data/rulesets.json';
import { isThreePointLocation } from './court';
import type { CourtGeometryConfig, RulesetConfig, TeamId, Vec3 } from './types';

export function resolveRuleset(rulesetId: string, override?: RulesetConfig): RulesetConfig {
  if (override) return override;
  const map = rulesetsData.rulesets as Record<string, RulesetConfig>;
  return map[rulesetId] ?? map[rulesetsData.defaultRulesetId];
}

export function computeShotPoints(
  shooterPos: Vec3,
  geom: CourtGeometryConfig,
  ruleset: RulesetConfig
): { points: number; isThree: boolean } {
  const isThree = isThreePointLocation(shooterPos.x, shooterPos.z, geom);
  return {
    points: isThree ? ruleset.outsidePoints : ruleset.insidePoints,
    isThree,
  };
}

export function checkRulesetWinner(
  scores: readonly [number, number],
  ruleset: RulesetConfig
): TeamId | null {
  const [s0, s1] = scores;
  if (ruleset.targetScore === null) return null;

  if (ruleset.scoreCap !== null) {
    if (s0 >= ruleset.scoreCap && s0 > s1) return 0;
    if (s1 >= ruleset.scoreCap && s1 > s0) return 1;
  }

  const diff = Math.abs(s0 - s1);
  if (s0 >= ruleset.targetScore && diff >= ruleset.winBy) return 0;
  if (s1 >= ruleset.targetScore && diff >= ruleset.winBy) return 1;

  return null;
}

export function getCheckBallPositions(
  geom: CourtGeometryConfig,
  offenseCount: number,
  defenseCount: number
): { offense: Vec3[]; defense: Vec3[] } {
  const topArcZ = geom.threePointRadius + 0.85;
  const defArcZ = geom.threePointRadius - 0.65;

  const spread = (count: number, z: number, zWingDrop: number): Vec3[] => {
    const out: Vec3[] = [];
    for (let i = 0; i < count; i += 1) {
      const centerIndex = (count - 1) * 0.5;
      const dx = i - centerIndex;
      const x = dx * (count >= 3 ? 2.95 : 2.5);
      const wingPull = Math.abs(dx) > 0.25 ? zWingDrop : 0;
      out.push({ x, y: 0, z: z - wingPull });
    }
    return out;
  };

  return {
    offense: spread(offenseCount, topArcZ, 0.75),
    defense: spread(defenseCount, defArcZ, 0.6),
  };
}

/**
 * Checks if a player's feet have cleared beyond the three-point line (with small hysteresis).
 */
export function hasClearedArc(pos: Vec3, geom: CourtGeometryConfig): boolean {
  return isThreePointLocation(pos.x, pos.z, geom);
}
