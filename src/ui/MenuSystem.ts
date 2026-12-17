import archetypesData from '../data/archetypes.json';
import courtsData from '../data/courts.json';
import ladderData from '../data/ladder.json';
import rulesetsData from '../data/rulesets.json';
import skinsData from '../data/skins.json';
import type { CosmeticCategory, EquippedLoadout, PlayerProfileStore } from '../core/profile';
import type { CameraPresetId, PlayerKeyBindings, QualityTier, SettingsStore } from '../core/settings';
import type { MatchedGameInfo, MatchmakingState } from '../net/MatchmakingClient';
import type {
  ArchetypeId,
  BodyType,
  ControlType,
  DifficultyId,
  GameMode,
  MatchSnapshot,
} from '../sim/types';

export type ScreenId =
  | 'home'
  | 'setup'
  | 'online'
  | 'ladder'
  | 'locker'
  | 'playing'
  | 'paused'
  | 'results'
  | 'settings'
  | 'howto';

export interface LadderTierConfig {
  tier: number;
  title: string;
  opponentName: string;
  mode: Exclude<GameMode, 'practice'>;
  courtId: string;
  rulesetId: string;
  difficulty: DifficultyId;
  bodyType: BodyType;
  archetype: ArchetypeId;
  bountyCoins: number;
  isBoss: boolean;
}

export interface SlotSetup {
  control: ControlType;
  archetype: ArchetypeId;
  bodyType: BodyType;
}

export interface MatchSetupState {
  mode: GameMode;
  courtId: string;
  rulesetId: string;
  shotClockSec: number | null;
  difficulty: DifficultyId;
  p0Control: ControlType;
  p0Archetype: ArchetypeId;
  p0BodyType: BodyType;
  p1Control: ControlType;
  p1Archetype: ArchetypeId;
  p1BodyType: BodyType;
  homeSlots: SlotSetup[];
  awaySlots: SlotSetup[];
}

export interface MenuCallbacks {
  onStartMatch: (setup: MatchSetupState) => void;
  onStartLadderMatch: (tier: LadderTierConfig) => void;
  onJoinQueue: (mode: Exclude<GameMode, 'practice'>, courtId: string, archetype: ArchetypeId) => void;
  onCreateOnlineRoom: (mode: Exclude<GameMode, 'practice'>, courtId: string, archetype: ArchetypeId) => string;
  onJoinOnlineRoom: (code: string, archetype: ArchetypeId) => void;
  onCancelOnline: () => void;
  onRequestOnlineRematch: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnHome: () => void;
  onOpenLocker: () => void;
  onCloseLocker: () => void;
  onLoadoutChanged: (loadout: EquippedLoadout) => void;
  onSettingsChanged: () => void;
  onUiClick: () => void;
}

const ARCHETYPES = Object.values(archetypesData.archetypes);
const COURTS = courtsData.courts;
const RULESETS = Object.values(rulesetsData.rulesets);
const LADDER_TIERS = ladderData.tiers as LadderTierConfig[];

function formatKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft') return 'L-Shift';
  if (code === 'ShiftRight') return 'R-Shift';
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowRight') return 'Right';
  return code;
}

/**
 * Editorial athletic menu system:
 * Home, Match Setup (1 screen), Pause, Final Box Score, Settings, and Controls.
 */
export class MenuSystem {
  private readonly root: HTMLDivElement;
  private readonly settings: SettingsStore;
  private readonly profile: PlayerProfileStore;
  private readonly callbacks: MenuCallbacks;

  private screen: ScreenId = 'home';
  private returnScreenFromModal: ScreenId = 'home';
  private lockerTab: 'bodyType' | CosmeticCategory = 'jersey';
  private lockerNotice = '';
  private lastCoinsEarned = 0;
  private lastLadderUnlocked = false;
  private onlineState: MatchmakingState = 'idle';
  private onlineDetail = '';
  private onlineMatch: MatchedGameInfo | null = null;
  private onlineNotice = '';
  private onlineMode: Exclude<GameMode, 'practice'> = '1v1';
  private onlineCourtId = courtsData.defaultCourtId;
  private onlineArchetype: ArchetypeId = 'playmaker';
  private onlineQueueTimerId: number | null = null;
  private onlineSearchStartedAt = 0;
  private lastMatchWasOnline = false;
  private lastOpponentForfeited = false;
  private listeningTarget: { player: 'p1' | 'p2'; key: keyof PlayerKeyBindings } | null = null;
  private activeRebindListener: ((e: KeyboardEvent) => void) | null = null;
  private showMoreOptions = false;
  private setup: MatchSetupState = {
    mode: '1v1',
    courtId: courtsData.defaultCourtId,
    rulesetId: 'street',
    shotClockSec: null,
    difficulty: 'pro',
    p0Control: 'human_kb1',
    p0Archetype: 'playmaker',
    p0BodyType: 'guard',
    p1Control: 'cpu',
    p1Archetype: 'defender',
    p1BodyType: 'wing',
    homeSlots: [
      { control: 'human_kb1', archetype: 'playmaker', bodyType: 'guard' },
      { control: 'cpu', archetype: 'sharpshooter', bodyType: 'wing' },
      { control: 'cpu', archetype: 'big', bodyType: 'big' },
    ],
    awaySlots: [
      { control: 'cpu', archetype: 'defender', bodyType: 'wing' },
      { control: 'cpu', archetype: 'slasher', bodyType: 'guard' },
      { control: 'cpu', archetype: 'big', bodyType: 'big' },
    ],
  };
  private lastResultSnapshot: MatchSnapshot | null = null;

  constructor(
    container: HTMLElement,
    settings: SettingsStore,
    profile: PlayerProfileStore,
    callbacks: MenuCallbacks
  ) {
    this.settings = settings;
    this.profile = profile;
    this.callbacks = callbacks;
    this.setup.p0BodyType = profile.get().loadout.bodyType;
    this.root = document.createElement('div');
    this.root.className = 'ui-overlay-root';
    container.appendChild(this.root);
    this.render();
  }

  getScreen(): ScreenId {
    return this.screen;
  }

  getSetup(): MatchSetupState {
    return { ...this.setup };
  }

  setScreen(
    screen: ScreenId,
    resultSnapshot?: MatchSnapshot,
    coinsEarned = 0,
    ladderUnlocked = false,
    wasOnline = false,
    opponentForfeited = false
  ): void {
    this.clearRebindListener();
    this.clearOnlineTimer();
    this.listeningTarget = null;
    this.screen = screen;
    if (resultSnapshot) {
      this.lastResultSnapshot = resultSnapshot;
      this.lastCoinsEarned = coinsEarned;
      this.lastLadderUnlocked = ladderUnlocked;
      this.lastMatchWasOnline = wasOnline;
      this.lastOpponentForfeited = opponentForfeited;
    }
    this.render();
  }

  setOnlineStatus(
    state: MatchmakingState,
    detail = '',
    match: MatchedGameInfo | null = null
  ): void {
    this.onlineState = state;
    this.onlineDetail = detail;
    this.onlineMatch = match;
    if (state === 'searching' && this.onlineSearchStartedAt === 0) {
      this.onlineSearchStartedAt = Date.now();
    } else if (state !== 'searching') {
      this.onlineSearchStartedAt = 0;
    }
    if (this.screen === 'online') {
      this.render();
    }
  }

  private clearOnlineTimer(): void {
    if (this.onlineQueueTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.onlineQueueTimerId);
      this.onlineQueueTimerId = null;
    }
  }

  private clearRebindListener(): void {
    if (this.activeRebindListener && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.activeRebindListener, true);
      this.activeRebindListener = null;
    }
  }

  triggerQuickPlay(): void {
    this.callbacks.onUiClick();
    this.callbacks.onStartMatch({ ...this.setup });
  }

  private render(): void {
    if (this.screen === 'playing') {
      this.root.innerHTML = '';
      this.root.classList.add('is-passthrough');
      return;
    }
    this.root.classList.remove('is-passthrough');

    if (this.screen === 'home') {
      this.renderHome();
    } else if (this.screen === 'setup') {
      this.renderSetup();
    } else if (this.screen === 'online') {
      this.renderOnline();
    } else if (this.screen === 'ladder') {
      this.renderLadder();
    } else if (this.screen === 'locker') {
      this.renderLocker();
    } else if (this.screen === 'paused') {
      this.renderPause();
    } else if (this.screen === 'results') {
      this.renderResults();
    } else if (this.screen === 'settings') {
      this.renderSettings();
    } else if (this.screen === 'howto') {
      this.renderHowTo();
    }
  }

  private renderHome(): void {
    this.root.innerHTML = `
      <div class="home-shell" data-testid="screen-home">
        <div class="home-left">
          <div class="brand-kicker">HALF-COURT STREETBALL</div>
          <h1 class="brand-title">HARDWOOD</h1>
          <div class="brand-rule"></div>
          <p class="brand-sub">Green-window jumpers, ankle-breaking handles, and same-keyboard 2P streetball.</p>

          <div class="home-menu">
            <button type="button" class="menu-btn primary" data-action="play" data-testid="btn-home-play">
              <span>PLAY</span>
              <span class="hint">Enter</span>
            </button>
            <button type="button" class="menu-btn online-btn" data-action="online" data-testid="btn-home-online">
              <span><span class="online-dot"></span>ONLINE MATCH</span>
              <span class="hint">vs Real Players</span>
            </button>
            <button type="button" class="menu-btn" data-action="locker" data-testid="btn-home-locker">
              <span>CUSTOMIZE</span>
              <span class="hint">${this.profile.get().coins} HW</span>
            </button>
            <button type="button" class="menu-btn" data-action="ladder" data-testid="btn-home-ladder">
              <span>LADDER</span>
              <span class="hint">Tier ${this.profile.get().ladderTierUnlocked}/10</span>
            </button>
            <button type="button" class="menu-btn" data-action="settings" data-testid="btn-home-settings">
              <span>SETTINGS</span>
            </button>
          </div>

          <div class="home-links">
            <button type="button" class="link-btn" data-action="shotlab" data-testid="btn-home-shotlab">Shot Lab</button>
            <button type="button" class="link-btn" data-action="howto" data-testid="btn-home-howto">Controls &amp; Rebind</button>
            <span>1v1 • 2v2 • 3v3 • Local 2P</span>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="play"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('setup');
    });
    this.root.querySelector('[data-action="online"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.onlineNotice = '';
      this.setScreen('online');
    });
    this.root.querySelector('[data-action="locker"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.lockerNotice = '';
      this.callbacks.onOpenLocker();
      this.setScreen('locker');
    });
    this.root.querySelector('[data-action="ladder"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('ladder');
    });
    this.root.querySelector('[data-action="shotlab"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setup.mode = 'practice';
      this.callbacks.onStartMatch({ ...this.setup });
    });
    this.root.querySelector('[data-action="settings"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.returnScreenFromModal = 'home';
      this.setScreen('settings');
    });
    this.root.querySelector('[data-action="howto"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.returnScreenFromModal = 'home';
      this.setScreen('howto');
    });
  }

  private renderSetup(): void {
    const isPractice = this.setup.mode === 'practice';
    const teamSize =
      this.setup.mode === '3v3' ? 3 : this.setup.mode === '2v2' ? 2 : 1;

    // Keep convenience aliases synchronized.
    this.setup.homeSlots[0] = {
      control: this.setup.p0Control,
      archetype: this.setup.p0Archetype,
      bodyType: this.setup.p0BodyType,
    };
    this.setup.awaySlots[0] = {
      control: this.setup.p1Control,
      archetype: this.setup.p1Archetype,
      bodyType: this.setup.p1BodyType,
    };

    const isCoop =
      !isPractice &&
      teamSize >= 2 &&
      this.setup.homeSlots[0].control === 'human_kb1' &&
      this.setup.homeSlots[1].control === 'human_kb2';

    const presetActive = isPractice
      ? 'practice'
      : isCoop
        ? 'coop'
        : this.setup.p1Control === 'human_kb2'
          ? 'versus'
          : 'me_cpu';

    const slotOptions = (selected: ControlType, allowCpu: boolean) => `
      <option value="human_kb1" ${selected === 'human_kb1' ? 'selected' : ''}>P1 (WASD)</option>
      <option value="human_kb2" ${selected === 'human_kb2' ? 'selected' : ''}>P2 (Arrows)</option>
      <option value="human_pad_0" ${selected === 'human_pad_0' ? 'selected' : ''}>Pad 1</option>
      <option value="human_pad_1" ${selected === 'human_pad_1' ? 'selected' : ''}>Pad 2</option>
      ${allowCpu ? `<option value="cpu" ${selected === 'cpu' ? 'selected' : ''}>CPU</option>` : ''}
    `;

    const archOptions = (selected: ArchetypeId) =>
      ARCHETYPES.map(
        (a) => `<option value="${a.id}" ${selected === a.id ? 'selected' : ''}>${a.name}</option>`
      ).join('');

    const bodyOptions = (selected: BodyType) =>
      (['guard', 'wing', 'big'] as BodyType[])
        .map((b) => `<option value="${b}" ${selected === b ? 'selected' : ''}>${b.toUpperCase()}</option>`)
        .join('');

    const renderTeamCards = (team: 'home' | 'away', slots: SlotSetup[], disabled: boolean) =>
      slots
        .slice(0, teamSize)
        .map(
          (slot, idx) => `
        <div class="slot-card ${team} ${disabled ? 'is-dimmed' : ''}">
          <div class="slot-badge">${team === 'home' ? 'HOME' : 'AWAY'} P${idx + 1} ${disabled ? '(OFF)' : ''}</div>
          <div class="slot-row">
            <label>Control
              <select data-team="${team}" data-idx="${idx}" data-prop="control" ${disabled ? 'disabled' : ''}>${slotOptions(slot.control, true)}</select>
            </label>
            <label>Archetype
              <select data-team="${team}" data-idx="${idx}" data-prop="archetype" ${disabled ? 'disabled' : ''}>${archOptions(slot.archetype)}</select>
            </label>
            <label>Build
              <select data-team="${team}" data-idx="${idx}" data-prop="bodyType" ${disabled ? 'disabled' : ''}>${bodyOptions(slot.bodyType)}</select>
            </label>
          </div>
        </div>
      `
        )
        .join('');

    const modeTitle =
      this.setup.mode === 'practice'
        ? 'SHOT LAB SETUP'
        : `${this.setup.mode.toUpperCase()} COURT SETUP`;

    this.root.innerHTML = `
      <div class="glass-modal setup-modal" data-testid="screen-setup">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">MATCHUP</div>
            <h2>${modeTitle}</h2>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="chip" data-action="go-online" data-testid="btn-setup-online">Online vs Real Player</button>
            <button type="button" class="icon-close" data-action="back">Back</button>
          </div>
        </div>

        <div class="mode-tabs">
          <button type="button" class="chip ${this.setup.mode === '1v1' ? 'is-active' : ''}" data-mode="1v1" data-testid="mode-1v1">1v1</button>
          <button type="button" class="chip ${this.setup.mode === '2v2' ? 'is-active' : ''}" data-mode="2v2" data-testid="mode-2v2">2v2</button>
          <button type="button" class="chip ${this.setup.mode === '3v3' ? 'is-active' : ''}" data-mode="3v3" data-testid="mode-3v3">3v3</button>
          <button type="button" class="chip ${isPractice ? 'is-active' : ''}" data-mode="practice" data-testid="mode-practice">Shot Lab</button>
        </div>

        <div class="preset-chips">
          <button type="button" class="chip ${presetActive === 'me_cpu' ? 'is-active' : ''}" data-preset="me_cpu" data-testid="preset-me-cpu">
            Me vs CPU
          </button>
          <button type="button" class="chip ${presetActive === 'coop' ? 'is-active' : ''}" data-preset="coop" data-testid="preset-coop">
            2P Co-op vs CPU
          </button>
          <button type="button" class="chip ${presetActive === 'versus' ? 'is-active' : ''}" data-preset="versus" data-testid="preset-versus">
            2P Versus
          </button>
          <button type="button" class="chip ${presetActive === 'practice' ? 'is-active' : ''}" data-preset="practice" data-testid="preset-practice">
            Shot Lab
          </button>
        </div>

        <div class="team-columns">
          <div class="team-col">${renderTeamCards('home', this.setup.homeSlots, false)}</div>
          <div class="team-col">${renderTeamCards('away', this.setup.awaySlots, isPractice)}</div>
        </div>

        <div class="more-toggle-row">
          <button type="button" class="link-btn" data-action="toggle-more">
            ${this.showMoreOptions ? '− Hide Court & Rules' : '+ Court, Rules & CPU Difficulty'}
          </button>
        </div>

        ${
          this.showMoreOptions
            ? `
          <div class="more-grid">
            <label>Court
              <select data-field="courtId">
                ${COURTS.map((c) => `<option value="${c.id}" ${this.setup.courtId === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
              </select>
            </label>
            <label>Ruleset
              <select data-field="rulesetId">
                ${RULESETS.map((r) => `<option value="${r.id}" ${this.setup.rulesetId === r.id ? 'selected' : ''}>${r.name}</option>`).join('')}
              </select>
            </label>
            <label>CPU Difficulty
              <select data-field="difficulty">
                <option value="rookie" ${this.setup.difficulty === 'rookie' ? 'selected' : ''}>Rookie</option>
                <option value="pro" ${this.setup.difficulty === 'pro' ? 'selected' : ''}>Pro</option>
                <option value="legend" ${this.setup.difficulty === 'legend' ? 'selected' : ''}>Legend</option>
              </select>
            </label>
            <label>Shot Clock
              <select data-field="shotClockSec">
                <option value="off" ${this.setup.shotClockSec === null ? 'selected' : ''}>Off</option>
                <option value="12" ${this.setup.shotClockSec === 12 ? 'selected' : ''}>12 Seconds</option>
              </select>
            </label>
          </div>
        `
            : ''
        }

        <div class="modal-footer">
          <button type="button" class="menu-btn primary" data-action="tipoff" data-testid="btn-tipoff">
            <span>TIP OFF</span>
            <span class="hint">Start Match</span>
          </button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="back"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('home');
    });
    this.root.querySelector('[data-action="go-online"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      if (this.setup.mode !== 'practice') this.onlineMode = this.setup.mode;
      this.onlineCourtId = this.setup.courtId;
      this.setScreen('online');
    });

    this.root.querySelector('[data-action="toggle-more"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.showMoreOptions = !this.showMoreOptions;
      this.render();
    });

    for (const tab of this.root.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
      tab.addEventListener('click', () => {
        this.callbacks.onUiClick();
        this.setup.mode = tab.dataset.mode as GameMode;
        this.render();
      });
    }

    for (const chip of this.root.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
      chip.addEventListener('click', () => {
        this.callbacks.onUiClick();
        const p = chip.dataset.preset;
        if (p === 'me_cpu') {
          if (this.setup.mode === 'practice') this.setup.mode = '1v1';
          this.setup.p0Control = 'human_kb1';
          this.setup.p1Control = 'cpu';
          this.setup.homeSlots[0].control = 'human_kb1';
          this.setup.homeSlots[1].control = 'cpu';
          this.setup.awaySlots[0].control = 'cpu';
        } else if (p === 'coop') {
          if (this.setup.mode === '1v1' || this.setup.mode === 'practice') this.setup.mode = '2v2';
          this.setup.p0Control = 'human_kb1';
          this.setup.p1Control = 'cpu';
          this.setup.homeSlots[0].control = 'human_kb1';
          this.setup.homeSlots[1].control = 'human_kb2';
          this.setup.awaySlots[0].control = 'cpu';
        } else if (p === 'versus') {
          if (this.setup.mode === 'practice') this.setup.mode = '1v1';
          this.setup.p0Control = 'human_kb1';
          this.setup.p1Control = 'human_kb2';
          this.setup.homeSlots[0].control = 'human_kb1';
          this.setup.homeSlots[1].control = 'cpu';
          this.setup.awaySlots[0].control = 'human_kb2';
        } else if (p === 'practice') {
          this.setup.mode = 'practice';
          this.setup.p0Control = 'human_kb1';
          this.setup.homeSlots[0].control = 'human_kb1';
        }
        this.render();
      });
    }

    for (const sel of this.root.querySelectorAll<HTMLSelectElement>('[data-team][data-idx][data-prop]')) {
      sel.addEventListener('change', () => {
        const team = sel.dataset.team as 'home' | 'away';
        const idx = Number(sel.dataset.idx);
        const prop = sel.dataset.prop as keyof SlotSetup;
        const arr = team === 'home' ? this.setup.homeSlots : this.setup.awaySlots;
        if (arr[idx]) {
          (arr[idx][prop] as string) = sel.value;
          if (team === 'home' && idx === 0) {
            this.setup.p0Control = arr[0].control;
            this.setup.p0Archetype = arr[0].archetype;
            this.setup.p0BodyType = arr[0].bodyType;
          }
          if (team === 'away' && idx === 0) {
            this.setup.p1Control = arr[0].control;
            this.setup.p1Archetype = arr[0].archetype;
            this.setup.p1BodyType = arr[0].bodyType;
          }
        }
      });
    }

    const bindSelect = (field: string, apply: (val: string) => void) => {
      this.root.querySelector<HTMLSelectElement>(`[data-field="${field}"]`)?.addEventListener('change', (e) => {
        apply((e.target as HTMLSelectElement).value);
      });
    };
    bindSelect('courtId', (v) => (this.setup.courtId = v));
    bindSelect('rulesetId', (v) => (this.setup.rulesetId = v));
    bindSelect('difficulty', (v) => (this.setup.difficulty = v as DifficultyId));
    bindSelect('shotClockSec', (v) => (this.setup.shotClockSec = v === '12' ? 12 : null));

    this.root.querySelector('[data-action="tipoff"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onStartMatch({ ...this.setup });
    });
  }

  private renderPause(): void {
    this.root.innerHTML = `
      <div class="glass-modal small-modal" data-testid="screen-pause">
        <div class="modal-kicker">TIMEOUT</div>
        <h2>PAUSED</h2>
        <div class="stack-buttons">
          <button type="button" class="menu-btn primary" data-action="resume" data-testid="btn-resume"><span>Resume</span></button>
          <button type="button" class="menu-btn" data-action="howto"><span>Controls</span></button>
          <button type="button" class="menu-btn" data-action="settings"><span>Settings</span></button>
          <button type="button" class="menu-btn" data-action="restart"><span>Restart</span></button>
          <button type="button" class="menu-btn danger" data-action="quit"><span>Exit to Home</span></button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="resume"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onResume();
    });
    this.root.querySelector('[data-action="howto"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.returnScreenFromModal = 'paused';
      this.setScreen('howto');
    });
    this.root.querySelector('[data-action="settings"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.returnScreenFromModal = 'paused';
      this.setScreen('settings');
    });
    this.root.querySelector('[data-action="restart"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onRestart();
    });
    this.root.querySelector('[data-action="quit"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onReturnHome();
    });
  }

  private renderResults(): void {
    const snap = this.lastResultSnapshot;
    const winner = snap?.winnerTeam ?? 0;
    const s0 = snap?.scores[0] ?? 0;
    const s1 = snap?.scores[1] ?? 0;

    const rows = (snap?.players ?? [])
      .map(
        (p) => `
      <tr>
        <td>${p.team === 0 ? 'HOME' : 'AWAY'} • ${p.archetype.toUpperCase()}</td>
        <td>${p.stats.points}</td>
        <td>${p.stats.fgm}/${p.stats.fga}</td>
        <td>${p.stats.threesMade}/${p.stats.threesAtt}</td>
        <td>${p.stats.assists}</td>
        <td>${p.stats.steals}</td>
        <td>${p.stats.blocks}</td>
        <td>${p.stats.rebounds}</td>
      </tr>
    `
      )
      .join('');

    this.root.innerHTML = `
      <div class="glass-modal results-modal" data-testid="screen-results">
        <div class="modal-kicker">${this.lastMatchWasOnline ? 'ONLINE FINAL' : 'FINAL'}</div>
        <h2>${winner === 0 ? 'HOME VICTORY' : 'AWAY VICTORY'} — ${s0} : ${s1}</h2>
        ${this.lastOpponentForfeited ? `<div class="coin-earned-pill">OPPONENT DISCONNECTED — FORFEIT WIN</div>` : ''}
        ${this.lastCoinsEarned > 0 ? `<div class="coin-earned-pill">+${this.lastCoinsEarned} HW COINS EARNED</div>` : ''}
        ${this.lastLadderUnlocked ? `<div class="coin-earned-pill">NEW LADDER TIER UNLOCKED!</div>` : ''}
        <table class="box-score">
          <thead>
            <tr><th>PLAYER</th><th>PTS</th><th>FG</th><th>3PT</th><th>AST</th><th>STL</th><th>BLK</th><th>REB</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="results-actions">
          <button type="button" class="menu-btn primary" data-action="rematch" data-testid="btn-rematch" autofocus><span>Rematch</span></button>
          <button type="button" class="menu-btn" data-action="setup"><span>${this.lastMatchWasOnline ? 'Find New Match' : 'Setup'}</span></button>
          <button type="button" class="menu-btn" data-action="home"><span>Home</span></button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="rematch"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      if (this.lastMatchWasOnline) {
        this.callbacks.onRequestOnlineRematch();
      } else {
        this.callbacks.onRestart();
      }
    });
    this.root.querySelector('[data-action="setup"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      if (this.lastMatchWasOnline) {
        this.callbacks.onCancelOnline();
        this.setScreen('online');
      } else {
        this.setScreen('setup');
      }
    });
    this.root.querySelector('[data-action="home"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onReturnHome();
    });
  }

  private renderSettings(): void {
    const s = this.settings.get();
    this.root.innerHTML = `
      <div class="glass-modal small-modal" data-testid="screen-settings">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">PREFERENCES</div>
            <h2>SETTINGS</h2>
          </div>
          <button type="button" class="icon-close" data-action="close">Back</button>
        </div>

        <div class="settings-list">
          <label>Camera Angle
            <select data-set="cameraPreset">
              <option value="high_arc" ${s.cameraPreset === 'high_arc' ? 'selected' : ''}>High Arc</option>
              <option value="sideline_broadcast" ${s.cameraPreset === 'sideline_broadcast' ? 'selected' : ''}>Sideline Broadcast</option>
              <option value="low_cinematic" ${s.cameraPreset === 'low_cinematic' ? 'selected' : ''}>Low Cinematic</option>
            </select>
          </label>
          <label>Graphics Quality
            <select data-set="quality" data-testid="select-quality">
              <option value="auto" ${s.quality === 'auto' ? 'selected' : ''}>Auto (60 FPS Target)</option>
              <option value="high" ${s.quality === 'high' ? 'selected' : ''}>High</option>
              <option value="medium" ${s.quality === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Low (Max FPS)</option>
            </select>
          </label>
          <label>UI Scale (${Math.round(s.uiScale * 100)}%)
            <input type="range" min="0.85" max="1.2" step="0.05" value="${s.uiScale}" data-set="uiScale" />
          </label>
          <label class="toggle-row">
            <input type="checkbox" data-set="colorblindMeter" ${s.colorblindMeter ? 'checked' : ''} />
            Colorblind-safe Shot Meter (Cyan / Gold)
          </label>
          <label class="toggle-row">
            <input type="checkbox" data-set="reducedMotion" ${s.reducedMotion ? 'checked' : ''} />
            Reduced Camera Shake &amp; Particles
          </label>
          <label>Master Volume (${Math.round(s.masterVolume * 100)}%)
            <input type="range" min="0" max="1" step="0.05" value="${s.masterVolume}" data-set="masterVolume" />
          </label>
          <label>SFX Volume (${Math.round(s.sfxVolume * 100)}%)
            <input type="range" min="0" max="1" step="0.05" value="${s.sfxVolume}" data-set="sfxVolume" />
          </label>
          <label>Music Volume (${Math.round(s.musicVolume * 100)}%)
            <input type="range" min="0" max="1" step="0.05" value="${s.musicVolume}" data-set="musicVolume" />
          </label>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen(this.returnScreenFromModal);
    });
    this.root.querySelector('[data-set="cameraPreset"]')?.addEventListener('change', (e) => {
      this.settings.update({ cameraPreset: (e.target as HTMLSelectElement).value as CameraPresetId });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="quality"]')?.addEventListener('change', (e) => {
      this.settings.update({ quality: (e.target as HTMLSelectElement).value as QualityTier });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="uiScale"]')?.addEventListener('input', (e) => {
      this.settings.update({ uiScale: Number((e.target as HTMLInputElement).value) });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="colorblindMeter"]')?.addEventListener('change', (e) => {
      this.settings.update({ colorblindMeter: (e.target as HTMLInputElement).checked });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="reducedMotion"]')?.addEventListener('change', (e) => {
      this.settings.update({ reducedMotion: (e.target as HTMLInputElement).checked });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="masterVolume"]')?.addEventListener('input', (e) => {
      this.settings.update({ masterVolume: Number((e.target as HTMLInputElement).value) });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="sfxVolume"]')?.addEventListener('input', (e) => {
      this.settings.update({ sfxVolume: Number((e.target as HTMLInputElement).value) });
      this.callbacks.onSettingsChanged();
    });
    this.root.querySelector('[data-set="musicVolume"]')?.addEventListener('input', (e) => {
      this.settings.update({ musicVolume: Number((e.target as HTMLInputElement).value) });
      this.callbacks.onSettingsChanged();
    });
  }

  private renderHowTo(): void {
    const b = this.settings.get().bindings;
    const renderBindRow = (player: 'p1' | 'p2', action: keyof PlayerKeyBindings, label: string) => {
      const listening =
        this.listeningTarget?.player === player && this.listeningTarget?.key === action;
      const keyName = listening ? 'PRESS KEY...' : formatKeyLabel(b[player][action]);
      return `
        <div class="rebind-row">
          <span>${label}</span>
          <button type="button" class="rebind-btn ${listening ? 'is-listening' : ''}" data-rebind-player="${player}" data-rebind-key="${action}" data-testid="rebind-${player}-${action}">
            ${keyName}
          </button>
        </div>
      `;
    };

    this.root.innerHTML = `
      <div class="glass-modal setup-modal" data-testid="screen-howto">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">CONTROLS, REBINDING &amp; RULES</div>
            <h2>HOW TO PLAY</h2>
          </div>
          <button type="button" class="icon-close" data-action="close">Back</button>
        </div>
        <div class="howto-grid">
          <div class="slot-card home">
            <div class="slot-badge">PLAYER 1 (REBINDABLE)</div>
            ${renderBindRow('p1', 'up', 'Move Up')}
            ${renderBindRow('p1', 'down', 'Move Down')}
            ${renderBindRow('p1', 'left', 'Move Left')}
            ${renderBindRow('p1', 'right', 'Move Right')}
            ${renderBindRow('p1', 'sprint', 'Sprint')}
            ${renderBindRow('p1', 'actionA', 'Shoot / Fake / Block')}
            ${renderBindRow('p1', 'actionB', 'Pass / Call / Steal')}
            ${renderBindRow('p1', 'actionC', 'Dribble Move / Slide')}
            ${renderBindRow('p1', 'ability', 'Heat Ability')}
          </div>
          <div class="slot-card away">
            <div class="slot-badge">PLAYER 2 / GAMEPAD</div>
            ${renderBindRow('p2', 'up', 'Move Up')}
            ${renderBindRow('p2', 'down', 'Move Down')}
            ${renderBindRow('p2', 'left', 'Move Left')}
            ${renderBindRow('p2', 'right', 'Move Right')}
            ${renderBindRow('p2', 'sprint', 'Sprint')}
            ${renderBindRow('p2', 'actionA', 'Shoot / Fake / Block')}
            ${renderBindRow('p2', 'actionB', 'Pass / Call / Steal')}
            ${renderBindRow('p2', 'actionC', 'Dribble Move / Slide')}
            ${renderBindRow('p2', 'ability', 'Heat Ability')}
          </div>
        </div>
        <div class="modal-footer rebind-footer">
          <button type="button" class="icon-close" data-action="reset-bindings" data-testid="btn-reset-bindings">Reset Defaults</button>
          <span class="howto-foot">After a steal or defensive rebound, clear past the 3PT arc before shooting. Hold Pass near a cutter for an alley-oop.</span>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.clearRebindListener();
      this.listeningTarget = null;
      this.setScreen(this.returnScreenFromModal);
    });

    this.root.querySelector('[data-action="reset-bindings"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.clearRebindListener();
      this.listeningTarget = null;
      const def = this.settings.reset();
      this.settings.update({ bindings: def.bindings });
      this.callbacks.onSettingsChanged();
      this.render();
    });

    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-rebind-player]')) {
      btn.addEventListener('click', () => {
        this.callbacks.onUiClick();
        const player = btn.dataset.rebindPlayer as 'p1' | 'p2';
        const key = btn.dataset.rebindKey as keyof PlayerKeyBindings;
        this.listeningTarget = { player, key };
        this.clearRebindListener();

        this.activeRebindListener = (ev: KeyboardEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.code === 'Escape') {
            this.listeningTarget = null;
            this.clearRebindListener();
            this.render();
            return;
          }
          const cur = this.settings.get().bindings;
          const next = {
            ...cur,
            [player]: { ...cur[player], [key]: ev.code },
          };
          this.settings.update({ bindings: next });
          this.callbacks.onSettingsChanged();
          this.listeningTarget = null;
          this.clearRebindListener();
          this.render();
        };
        window.addEventListener('keydown', this.activeRebindListener, true);
        this.render();
      });
    }
  }

  private renderOnline(): void {
    this.clearOnlineTimer();
    const prof = this.profile.get();
    const searching = this.onlineState === 'searching';
    const hosting = this.onlineState === 'hosting_room';
    const joining = this.onlineState === 'joining_room';
    const matched = this.onlineState === 'matched' && this.onlineMatch !== null;
    const elapsedSec =
      searching && this.onlineSearchStartedAt > 0
        ? Math.floor((Date.now() - this.onlineSearchStartedAt) / 1000)
        : 0;

    if (searching && typeof window !== 'undefined') {
      this.onlineQueueTimerId = window.setInterval(() => {
        const el = this.root.querySelector('[data-testid="queue-elapsed"]');
        if (el && this.onlineSearchStartedAt > 0) {
          const s = Math.floor((Date.now() - this.onlineSearchStartedAt) / 1000);
          el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        }
      }, 500);
    }

    this.root.innerHTML = `
      <div class="glass-modal online-modal" data-testid="screen-online">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">PEER-TO-PEER LIVE MULTIPLAYER</div>
            <h2>ONLINE MATCHMAKING</h2>
          </div>
          <button type="button" class="icon-close" data-action="back" data-testid="btn-online-back">Back</button>
        </div>

        <div class="online-handle-bar">
          <label>Your Handle
            <input type="text" maxlength="14" value="${prof.displayName}" data-field="displayName" data-testid="input-player-name" />
          </label>
          <label>Archetype
            <select data-field="onlineArchetype">
              ${ARCHETYPES.map((a) => `<option value="${a.id}" ${this.onlineArchetype === a.id ? 'selected' : ''}>${a.name}</option>`).join('')}
            </select>
          </label>
          <label>Preferred Court
            <select data-field="onlineCourt">
              ${COURTS.map((c) => `<option value="${c.id}" ${this.onlineCourtId === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
            </select>
          </label>
        </div>

        <div class="mode-tabs" style="margin-bottom:14px;">
          <button type="button" class="chip ${this.onlineMode === '1v1' ? 'is-active' : ''}" data-online-mode="1v1" data-testid="online-mode-1v1">1v1 Online</button>
          <button type="button" class="chip ${this.onlineMode === '2v2' ? 'is-active' : ''}" data-online-mode="2v2" data-testid="online-mode-2v2">2v2 + CPU</button>
          <button type="button" class="chip ${this.onlineMode === '3v3' ? 'is-active' : ''}" data-online-mode="3v3" data-testid="online-mode-3v3">3v3 + CPU</button>
          <span class="chip" style="cursor:default;opacity:0.7;">WebRTC P2P</span>
        </div>

        ${
          matched && this.onlineMatch
            ? `
          <div class="queue-box" data-testid="match-found-card">
            <div class="modal-kicker">OPPONENT FOUND • LAUNCHING COURT</div>
            <h3>${this.onlineMatch.localPeer.displayName} VS ${this.onlineMatch.remotePeer.displayName}</h3>
            <div class="locker-item-meta">Role: ${this.onlineMatch.role.toUpperCase()} • ${this.onlineMatch.mode.toUpperCase()} • ${this.onlineMatch.courtId.replace(/_/g, ' ').toUpperCase()}</div>
          </div>
        `
            : `
          <div class="online-cards-grid">
            <div class="online-card">
              <div class="modal-kicker">PUBLIC QUEUE</div>
              <h3>Quick Matchmaking</h3>
              <p class="locker-item-meta" style="margin:0;">Pairs automatically with any real player searching in ${this.onlineMode.toUpperCase()} worldwide or across local tabs.</p>
              ${
                searching
                  ? `
                <div class="queue-box" data-testid="queue-status">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <span><span class="online-dot"></span>Searching for real opponent...</span>
                    <strong data-testid="queue-elapsed">0:${String(elapsedSec % 60).padStart(2, '0')}</strong>
                  </div>
                  <div class="locker-item-meta">${this.onlineDetail || 'Listening on WebRTC matchmaking relay & local bus'}</div>
                  <button type="button" class="menu-btn danger" data-action="cancel-online" data-testid="btn-cancel-search"><span>Cancel Search</span></button>
                </div>
              `
                  : `
                <button type="button" class="menu-btn primary" data-action="find-match" data-testid="btn-find-match">
                  <span>FIND REAL OPPONENT</span>
                  <span class="hint">${this.onlineMode.toUpperCase()}</span>
                </button>
              `
              }
            </div>

            <div class="online-card">
              <div class="modal-kicker">PLAY WITH A FRIEND</div>
              <h3>Private Room</h3>
              ${
                hosting
                  ? `
                <div class="room-code-box" data-testid="room-code-display">${this.onlineDetail}</div>
                <div class="locker-item-meta">Share this code or invite link. Match starts automatically when your friend joins.</div>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="icon-close" data-action="copy-invite" data-testid="btn-copy-invite">Copy Invite Link</button>
                  <button type="button" class="icon-close" data-action="cancel-online">Close Room</button>
                </div>
              `
                  : `
                <button type="button" class="menu-btn" data-action="create-room" data-testid="btn-create-room">
                  <span>Create Private Room</span>
                  <span class="hint">Get Code</span>
                </button>
                <div class="room-join-row">
                  <input type="text" maxlength="8" placeholder="HW-XXXX" data-field="joinCode" data-testid="input-room-code" value="${joining ? this.onlineDetail : ''}" />
                  <button type="button" class="icon-close" data-action="join-room" data-testid="btn-join-room">${joining ? 'Joining...' : 'Join'}</button>
                </div>
              `
              }
            </div>
          </div>
        `
        }

        ${this.onlineNotice ? `<p class="locker-item-meta" style="margin-top:10px;color:var(--brass);">${this.onlineNotice}</p>` : ''}
      </div>
    `;

    this.root.querySelector('[data-action="back"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onCancelOnline();
      this.clearOnlineTimer();
      this.setScreen('home');
    });

    this.root.querySelector<HTMLInputElement>('[data-field="displayName"]')?.addEventListener('change', (e) => {
      this.profile.setDisplayName((e.target as HTMLInputElement).value);
    });
    this.root.querySelector<HTMLSelectElement>('[data-field="onlineArchetype"]')?.addEventListener('change', (e) => {
      this.onlineArchetype = (e.target as HTMLSelectElement).value as ArchetypeId;
    });
    this.root.querySelector<HTMLSelectElement>('[data-field="onlineCourt"]')?.addEventListener('change', (e) => {
      this.onlineCourtId = (e.target as HTMLSelectElement).value;
    });

    for (const tab of this.root.querySelectorAll<HTMLButtonElement>('[data-online-mode]')) {
      tab.addEventListener('click', () => {
        this.callbacks.onUiClick();
        this.onlineMode = tab.dataset.onlineMode as Exclude<GameMode, 'practice'>;
        if (this.onlineState === 'searching') {
          this.callbacks.onCancelOnline();
        }
        this.render();
      });
    }

    this.root.querySelector('[data-action="find-match"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const handleInput = this.root.querySelector<HTMLInputElement>('[data-field="displayName"]')?.value;
      if (handleInput) this.profile.setDisplayName(handleInput);
      this.onlineNotice = '';
      this.callbacks.onJoinQueue(this.onlineMode, this.onlineCourtId, this.onlineArchetype);
    });

    this.root.querySelector('[data-action="cancel-online"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onCancelOnline();
      this.render();
    });

    this.root.querySelector('[data-action="create-room"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const handleInput = this.root.querySelector<HTMLInputElement>('[data-field="displayName"]')?.value;
      if (handleInput) this.profile.setDisplayName(handleInput);
      this.onlineNotice = '';
      this.callbacks.onCreateOnlineRoom(this.onlineMode, this.onlineCourtId, this.onlineArchetype);
    });

    this.root.querySelector('[data-action="copy-invite"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.onlineDetail)}`;
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(url);
      this.onlineNotice = `Copied invite link: ?room=${this.onlineDetail}`;
      this.render();
    });

    this.root.querySelector('[data-action="join-room"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const handleInput = this.root.querySelector<HTMLInputElement>('[data-field="displayName"]')?.value;
      if (handleInput) this.profile.setDisplayName(handleInput);
      const code = this.root.querySelector<HTMLInputElement>('[data-field="joinCode"]')?.value ?? '';
      if (code.trim().length < 4) {
        this.onlineNotice = 'Enter a valid room code (e.g. HW-4K9P).';
        this.render();
        return;
      }
      this.onlineNotice = '';
      this.callbacks.onJoinOnlineRoom(code, this.onlineArchetype);
    });
  }

  private renderLadder(): void {
    const prof = this.profile.get();
    const cards = LADDER_TIERS.map((t) => {
      const unlocked = t.tier <= prof.ladderTierUnlocked;
      const beaten = prof.ladderBeatenTiers.includes(t.tier);
      const courtName = t.courtId.replace(/_/g, ' ').toUpperCase();
      return `
        <div class="ladder-card ${t.isBoss ? 'is-boss' : ''} ${!unlocked ? 'is-locked' : ''}" data-testid="ladder-tier-${t.tier}">
          <div class="ladder-card-head">
            <span class="ladder-num">TIER ${t.tier}</span>
            ${t.isBoss ? '<span class="boss-badge">BOSS</span>' : `<span class="locker-item-meta">${t.mode.toUpperCase()}</span>`}
          </div>
          <div class="ladder-title">${t.title}</div>
          <div class="locker-item-meta">${t.opponentName}</div>
          <div class="ladder-meta-row">
            <span>${courtName} • ${t.difficulty.toUpperCase()}</span>
            <span class="ladder-bounty">+${t.bountyCoins} HW</span>
          </div>
          <button type="button" class="menu-btn ${unlocked ? 'primary' : ''}" data-challenge-tier="${t.tier}" data-testid="btn-challenge-${t.tier}" ${!unlocked ? 'disabled' : ''}>
            <span>${!unlocked ? 'LOCKED' : beaten ? 'REPLAY' : 'CHALLENGE'}</span>
          </button>
        </div>
      `;
    }).join('');

    this.root.innerHTML = `
      <div class="glass-modal setup-modal ladder-modal" data-testid="screen-ladder">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">STREETBALL CIRCUIT • ${prof.ladderBeatenTiers.length}/10 CLEARED</div>
            <h2>10-TIER CPU LADDER</h2>
          </div>
          <button type="button" class="icon-close" data-action="back">Back</button>
        </div>
        <div class="ladder-grid">${cards}</div>
      </div>
    `;

    this.root.querySelector('[data-action="back"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('home');
    });
    this.root.querySelector('[data-action="go-online"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      if (this.setup.mode !== 'practice') this.onlineMode = this.setup.mode;
      this.onlineCourtId = this.setup.courtId;
      this.setScreen('online');
    });

    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-challenge-tier]')) {
      btn.addEventListener('click', () => {
        const tierNum = Number(btn.dataset.challengeTier);
        const tier = LADDER_TIERS.find((x) => x.tier === tierNum);
        if (!tier) return;
        this.callbacks.onUiClick();
        this.callbacks.onStartLadderMatch(tier);
      });
    }
  }

  private renderLocker(): void {
    const prof = this.profile.get();
    const tabs: Array<{ id: 'bodyType' | CosmeticCategory; label: string }> = [
      { id: 'bodyType', label: 'Build' },
      { id: 'hair', label: 'Hair' },
      { id: 'jersey', label: 'Jersey' },
      { id: 'shoes', label: 'Shoes' },
      { id: 'accessory', label: 'Gear' },
      { id: 'ball', label: 'Ball' },
      { id: 'celebration', label: 'Celeb' },
    ];

    let itemsHtml = '';
    if (this.lockerTab === 'bodyType') {
      const bodies = Object.values(skinsData.bodyTypes);
      itemsHtml = bodies
        .map((b) => {
          const equipped = prof.loadout.bodyType === b.id;
          return `
            <button type="button" class="locker-item ${equipped ? 'is-equipped' : ''}" data-locker-id="${b.id}" data-price="0" data-testid="locker-item-${b.id}">
              <div class="locker-swatch-row">
                <span class="locker-item-name">${b.label}</span>
                <span class="locker-item-meta">${b.heightMeters.toFixed(2)}m</span>
              </div>
              <span class="locker-item-meta">${equipped ? 'EQUIPPED' : 'SELECT BUILD'}</span>
            </button>
          `;
        })
        .join('');
    } else {
      const list = skinsData[this.lockerTab] as Array<{
        id: string;
        name: string;
        price: number;
        color?: string;
        primary?: string;
        secondary?: string;
        base?: string;
        sole?: string;
      }>;
      const currentEquipped = prof.loadout[this.lockerTab];
      itemsHtml = list
        .map((item) => {
          const unlocked = this.profile.isUnlocked(item.id);
          const equipped = currentEquipped === item.id;
          const swatchA = item.primary ?? item.base ?? item.color ?? '#e0531f';
          const swatchB = item.secondary ?? item.sole ?? item.color ?? '#1e293b';
          const metaText = equipped
            ? 'EQUIPPED'
            : unlocked
              ? 'OWNED • EQUIP'
              : `${item.price} HW`;
          return `
            <button type="button" class="locker-item ${equipped ? 'is-equipped' : ''}" data-locker-id="${item.id}" data-price="${item.price}" data-testid="locker-item-${item.id}">
              <div class="locker-swatch-row">
                <span class="locker-swatch" style="background:${swatchA}"></span>
                <span class="locker-swatch" style="background:${swatchB}"></span>
              </div>
              <span class="locker-item-name">${item.name}</span>
              <span class="locker-item-meta">${metaText}</span>
            </button>
          `;
        })
        .join('');
    }

    this.root.innerHTML = `
      <div class="glass-modal locker-shell" data-testid="screen-locker">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">PLAYER LOCKER</div>
            <h2>CUSTOMIZE</h2>
          </div>
          <button type="button" class="icon-close" data-action="close-locker" data-testid="btn-locker-back">Done</button>
        </div>

        <div class="locker-top-meta">
          <div class="coin-pill" data-testid="locker-coins">${prof.coins} HW COINS</div>
          <span class="locker-item-meta">Record: ${prof.wins}W - ${prof.losses}L</span>
        </div>

        <div class="locker-tabs">
          ${tabs
            .map(
              (t) =>
                `<button type="button" class="chip ${this.lockerTab === t.id ? 'is-active' : ''}" data-locker-tab="${t.id}" data-testid="locker-tab-${t.id}">${t.label}</button>`
            )
            .join('')}
        </div>

        <div class="locker-grid">${itemsHtml}</div>

        ${this.lockerNotice ? `<div class="locker-item-meta">${this.lockerNotice}</div>` : ''}

        <div class="locker-save-row">
          <button type="button" class="icon-close" data-action="export-save" data-testid="btn-export-save">Copy Save Code</button>
          <button type="button" class="icon-close" data-action="import-save" data-testid="btn-import-save">Import Save Code</button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="close-locker"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onCloseLocker();
      this.setScreen('home');
    });

    for (const tabBtn of this.root.querySelectorAll<HTMLButtonElement>('[data-locker-tab]')) {
      tabBtn.addEventListener('click', () => {
        this.callbacks.onUiClick();
        this.lockerTab = tabBtn.dataset.lockerTab as 'bodyType' | CosmeticCategory;
        this.lockerNotice = '';
        this.render();
      });
    }

    for (const itemBtn of this.root.querySelectorAll<HTMLButtonElement>('[data-locker-id]')) {
      itemBtn.addEventListener('click', () => {
        this.callbacks.onUiClick();
        const id = itemBtn.dataset.lockerId!;
        const price = Number(itemBtn.dataset.price ?? 0);

        if (this.lockerTab === 'bodyType') {
          this.profile.equip('bodyType', id);
          this.setup.p0BodyType = this.profile.get().loadout.bodyType;
          this.lockerNotice = `Body build set to ${id.toUpperCase()}.`;
        } else {
          if (!this.profile.isUnlocked(id)) {
            if (!this.profile.unlockItem(id, price)) {
              this.lockerNotice = `Need ${price} HW coins (earn more in matches!).`;
              this.render();
              return;
            }
          }
          this.profile.equip(this.lockerTab, id);
          this.lockerNotice = `Equipped ${id.replace(/_/g, ' ')}.`;
        }
        this.callbacks.onLoadoutChanged({ ...this.profile.get().loadout });
        this.render();
      });
    }

    this.root.querySelector('[data-action="export-save"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const code = this.profile.exportCode();
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(code);
      }
      this.lockerNotice = `Save code copied (${code.slice(0, 18)}...).`;
      this.render();
    });

    this.root.querySelector('[data-action="import-save"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      const code = typeof prompt === 'function' ? prompt('Paste HARDWOOD save code (HW1:...):') : null;
      if (code && this.profile.importCode(code)) {
        this.setup.p0BodyType = this.profile.get().loadout.bodyType;
        this.callbacks.onLoadoutChanged({ ...this.profile.get().loadout });
        this.lockerNotice = 'Save profile imported cleanly!';
      } else if (code) {
        this.lockerNotice = 'Invalid save code.';
      }
      this.render();
    });
  }

  dispose(): void {
    this.root.remove();
  }
}
