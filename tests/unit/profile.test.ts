import { describe, expect, it } from 'vitest';
import { PlayerProfileStore } from '../../src/core/profile';

describe('PlayerProfileStore (M6 progression & locker saves)', () => {
  it('unlocks cosmetics with coins, rejects unaffordable buys, and round-trips export codes', () => {
    const store = new PlayerProfileStore();
    store.reset();

    expect(store.get().coins).toBe(600);
    expect(store.isUnlocked('hardwood_classic')).toBe(true);
    expect(store.isUnlocked('gold_rush')).toBe(false);

    // Reject impossible price
    expect(store.unlockItem('gold_rush', 9999)).toBe(false);
    expect(store.isUnlocked('gold_rush')).toBe(false);

    // Purchase affordable item & equip
    expect(store.unlockItem('gold_rush', 280)).toBe(true);
    expect(store.get().coins).toBe(320);
    expect(store.equip('jersey', 'gold_rush')).toBe(true);
    expect(store.get().loadout.jersey).toBe('gold_rush');

    // Match reward increases coins and ladder unlock
    const earned = store.awardMatchCoins(true, 11, 1);
    expect(earned).toBeGreaterThan(150);
    expect(store.get().ladderTierUnlocked).toBe(2);

    // Export & re-import save code
    const code = store.exportCode();
    expect(code.startsWith('HW1:')).toBe(true);
    store.reset();
    expect(store.get().loadout.jersey).toBe('hardwood_classic');
    expect(store.importCode(code)).toBe(true);
    expect(store.get().loadout.jersey).toBe('gold_rush');
    expect(store.get().ladderTierUnlocked).toBe(2);
  });
});
