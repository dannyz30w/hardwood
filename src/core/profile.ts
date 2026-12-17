import skinsData from '../data/skins.json';
import type { BodyType } from '../sim/types';

export interface EquippedLoadout {
  bodyType: BodyType;
  hair: string;
  jersey: string;
  shoes: string;
  accessory: string;
  ball: string;
  celebration: string;
}

export interface PlayerProfile {
  displayName: string;
  coins: number;
  unlockedIds: string[];
  loadout: EquippedLoadout;
  wins: number;
  losses: number;
  pointsScored: number;
  ladderTierUnlocked: number;
  ladderBeatenTiers: number[];
}

export type CosmeticCategory = 'hair' | 'jersey' | 'shoes' | 'accessory' | 'ball' | 'celebration';

const PROFILE_STORAGE_KEY = 'hardwood_profile_v1';

function buildDefaultProfile(): PlayerProfile {
  const d = skinsData.defaultLoadout;
  const freeIds = new Set<string>();
  for (const cat of ['hair', 'jersey', 'shoes', 'accessory', 'ball', 'celebration'] as const) {
    for (const item of skinsData[cat]) {
      if (item.price === 0) freeIds.add(item.id);
    }
  }
  return {
    displayName: `HOOPER_${Math.floor(10 + Math.random() * 89)}`,
    coins: 600,
    unlockedIds: [...freeIds],
    loadout: {
      bodyType: (d.bodyType as BodyType) ?? 'wing',
      hair: d.hair,
      jersey: d.jersey,
      shoes: d.shoes,
      accessory: d.accessory,
      ball: d.ball,
      celebration: d.celebration,
    },
    wins: 0,
    losses: 0,
    pointsScored: 0,
    ladderTierUnlocked: 1,
    ladderBeatenTiers: [],
  };
}

export class PlayerProfileStore {
  private profile: PlayerProfile;

  constructor() {
    this.profile = this.load();
  }

  get(): PlayerProfile {
    return this.profile;
  }

  setDisplayName(name: string): void {
    const clean = name.trim().toUpperCase().replace(/[^A-Z0-9_ -]/g, '').slice(0, 14);
    this.profile.displayName = clean || 'HOOPER_01';
    this.save();
  }

  isUnlocked(id: string): boolean {
    return this.profile.unlockedIds.includes(id);
  }

  unlockItem(id: string, price: number): boolean {
    if (this.isUnlocked(id)) return true;
    if (this.profile.coins < price || price < 0) return false;
    this.profile.coins -= price;
    this.profile.unlockedIds.push(id);
    this.save();
    return true;
  }

  equip(category: CosmeticCategory | 'bodyType', id: string): boolean {
    if (category === 'bodyType') {
      if (id === 'guard' || id === 'wing' || id === 'big') {
        this.profile.loadout.bodyType = id;
        this.save();
        return true;
      }
      return false;
    }
    if (!this.isUnlocked(id)) return false;
    this.profile.loadout[category] = id;
    this.save();
    return true;
  }

  awardMatchCoins(
    won: boolean,
    playerPoints: number,
    ladderTier?: number,
    bonusCoins = 0
  ): number {
    const reward =
      (won ? 120 : 45) +
      Math.min(80, playerPoints * 4) +
      (ladderTier && won ? ladderTier * 20 : 0) +
      (won ? Math.max(0, bonusCoins) : 0);
    this.profile.coins += reward;
    this.profile.pointsScored += playerPoints;
    if (won) {
      this.profile.wins += 1;
      if (ladderTier !== undefined) {
        if (!this.profile.ladderBeatenTiers.includes(ladderTier)) {
          this.profile.ladderBeatenTiers.push(ladderTier);
        }
        this.profile.ladderTierUnlocked = Math.min(
          10,
          Math.max(this.profile.ladderTierUnlocked, ladderTier + 1)
        );
      }
    } else {
      this.profile.losses += 1;
    }
    this.save();
    return reward;
  }

  exportCode(): string {
    const json = JSON.stringify(this.profile);
    if (typeof btoa === 'function') {
      return `HW1:${btoa(json)}`;
    }
    return `HW1:${Buffer.from(json, 'utf8').toString('base64')}`;
  }

  importCode(code: string): boolean {
    try {
      const clean = code.trim();
      if (!clean.startsWith('HW1:')) return false;
      const b64 = clean.slice(4);
      const json =
        typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('utf8');
      const parsed = JSON.parse(json) as Partial<PlayerProfile>;
      if (
        typeof parsed.coins !== 'number' ||
        !Array.isArray(parsed.unlockedIds) ||
        !parsed.loadout
      ) {
        return false;
      }
      const base = buildDefaultProfile();
      this.profile = {
        ...base,
        ...parsed,
        loadout: { ...base.loadout, ...parsed.loadout },
      };
      this.save();
      return true;
    } catch {
      return false;
    }
  }

  reset(): PlayerProfile {
    this.profile = buildDefaultProfile();
    this.save();
    return this.profile;
  }

  private load(): PlayerProfile {
    const base = buildDefaultProfile();
    if (typeof globalThis.localStorage === 'undefined') return base;
    try {
      const raw = globalThis.localStorage.getItem(PROFILE_STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
      return {
        ...base,
        ...parsed,
        unlockedIds: Array.from(new Set([...base.unlockedIds, ...(parsed.unlockedIds ?? [])])),
        loadout: { ...base.loadout, ...(parsed.loadout ?? {}) },
      };
    } catch {
      return base;
    }
  }

  private save(): void {
    if (typeof globalThis.localStorage === 'undefined') return;
    try {
      globalThis.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(this.profile));
    } catch {
      // Ignore storage quota errors
    }
  }
}
