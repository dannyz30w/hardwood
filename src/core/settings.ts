export type QualityTier = 'auto' | 'high' | 'medium' | 'low';
export type CameraPresetId = 'high_arc' | 'sideline_broadcast' | 'low_cinematic';

export interface PlayerKeyBindings {
  up: string;
  down: string;
  left: string;
  right: string;
  actionA: string;
  actionB: string;
  actionC: string;
  sprint: string;
  ability: string;
}

export interface UserSettings {
  quality: QualityTier;
  cameraPreset: CameraPresetId;
  reducedMotion: boolean;
  colorblindMeter: boolean;
  uiScale: number;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  bindings: {
    p1: PlayerKeyBindings;
    p2: PlayerKeyBindings;
  };
}

export const DEFAULT_SETTINGS: UserSettings = {
  quality: 'auto',
  cameraPreset: 'high_arc',
  reducedMotion: false,
  colorblindMeter: false,
  uiScale: 1.0,
  masterVolume: 0.85,
  sfxVolume: 0.9,
  musicVolume: 0.65,
  bindings: {
    p1: {
      up: 'KeyW',
      down: 'KeyS',
      left: 'KeyA',
      right: 'KeyD',
      actionA: 'KeyF',
      actionB: 'KeyG',
      actionC: 'KeyH',
      sprint: 'ShiftLeft',
      ability: 'KeyT',
    },
    p2: {
      up: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      actionA: 'KeyK',
      actionB: 'KeyL',
      actionC: 'KeyO',
      sprint: 'ShiftRight',
      ability: 'KeyP',
    },
  },
};

const STORAGE_KEY = 'hardwood_settings_v1';

export class SettingsStore {
  private settings: UserSettings;

  constructor() {
    this.settings = this.load();
  }

  get(): UserSettings {
    return this.settings;
  }

  update(patch: Partial<UserSettings>): UserSettings {
    this.settings = { ...this.settings, ...patch };
    this.save();
    return this.settings;
  }

  reset(): UserSettings {
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.save();
    return this.settings;
  }

  private load(): UserSettings {
    if (typeof globalThis.localStorage === 'undefined') {
      return structuredClone(DEFAULT_SETTINGS);
    }
    try {
      const raw = globalThis.localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw) as Partial<UserSettings>;
      return {
        ...structuredClone(DEFAULT_SETTINGS),
        ...parsed,
        bindings: {
          p1: { ...DEFAULT_SETTINGS.bindings.p1, ...parsed.bindings?.p1 },
          p2: { ...DEFAULT_SETTINGS.bindings.p2, ...parsed.bindings?.p2 },
        },
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  private save(): void {
    if (typeof globalThis.localStorage === 'undefined') return;
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }
}
