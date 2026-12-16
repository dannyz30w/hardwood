import { describe, expect, it } from 'vitest';
import { SeededRng } from '../../src/core/rng';

describe('SeededRng', () => {
  it('produces identical sequences for identical seeds', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('restores exact sequence from saved state', () => {
    const rng = new SeededRng(991);
    for (let i = 0; i < 10; i += 1) rng.next();
    const saved = rng.getState();
    const expected = [rng.next(), rng.next(), rng.next()];

    const restored = new SeededRng(1);
    restored.setState(saved);
    expect([restored.next(), restored.next(), restored.next()]).toEqual(expected);
  });

  it('respects range, int, and chance bounds', () => {
    const rng = new SeededRng(7);
    for (let i = 0; i < 200; i += 1) {
      const f = rng.range(-5, 3);
      expect(f).toBeGreaterThanOrEqual(-5);
      expect(f).toBeLessThan(3);

      const n = rng.int(2, 6);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(6);
    }
    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(1)).toBe(true);
  });
});
