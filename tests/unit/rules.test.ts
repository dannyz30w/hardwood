import { describe, expect, it } from 'vitest';
import courtsData from '../../src/data/courts.json';
import rulesetsData from '../../src/data/rulesets.json';
import { checkRulesetWinner, computeShotPoints, resolveRuleset } from '../../src/sim/rules';
import type { CourtGeometryConfig, RulesetConfig } from '../../src/sim/types';

const geom = courtsData.courts[0].geometry as CourtGeometryConfig;

describe('Rulesets & scoring', () => {
  it('enforces Street 1s/2s, win by 2, and score cap 15', () => {
    const street = resolveRuleset('street');
    expect(computeShotPoints({ x: 0, y: 0, z: 3.0 }, geom, street)).toEqual({ points: 1, isThree: false });
    expect(computeShotPoints({ x: 0, y: 0, z: 7.2 }, geom, street)).toEqual({ points: 2, isThree: true });

    expect(checkRulesetWinner([11, 10], street)).toBeNull(); // Must win by 2
    expect(checkRulesetWinner([12, 10], street)).toBe(0);
    expect(checkRulesetWinner([14, 15], street)).toBe(1); // Cap at 15 wins even by 1
  });

  it('enforces Sudden Death first basket wins and Classic 2s/3s scoring', () => {
    const sd = resolveRuleset('sudden_death');
    expect(checkRulesetWinner([0, 0], sd)).toBeNull();
    expect(checkRulesetWinner([1, 0], sd)).toBe(0);

    const classic = rulesetsData.rulesets.classic as RulesetConfig;
    expect(computeShotPoints({ x: 0, y: 0, z: 3.0 }, geom, classic)).toEqual({ points: 2, isThree: false });
    expect(computeShotPoints({ x: 0, y: 0, z: 7.2 }, geom, classic)).toEqual({ points: 3, isThree: true });
  });
});
