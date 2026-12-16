import archetypesData from '../data/archetypes.json';
import courtsData from '../data/courts.json';
import rulesetsData from '../data/rulesets.json';
import type { CameraPresetId, SettingsStore } from '../core/settings';
import type {
  ArchetypeId,
  BodyType,
  ControlType,
  DifficultyId,
  GameMode,
  MatchSnapshot,
} from '../sim/types';

export type ScreenId = 'home' | 'setup' | 'playing' | 'paused' | 'results' | 'settings' | 'howto';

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
}

export interface MenuCallbacks {
  onStartMatch: (setup: MatchSetupState) => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnHome: () => void;
  onSettingsChanged: () => void;
  onUiClick: () => void;
}

const ARCHETYPES = Object.values(archetypesData.archetypes);
const COURTS = courtsData.courts;
const RULESETS = Object.values(rulesetsData.rulesets);

/**
 * Editorial athletic menu system:
 * Home, Match Setup (1 screen), Pause, Final Box Score, Settings, and Controls.
 */
export class MenuSystem {
  private readonly root: HTMLDivElement;
  private readonly settings: SettingsStore;
  private readonly callbacks: MenuCallbacks;

  private screen: ScreenId = 'home';
  private returnScreenFromModal: ScreenId = 'home';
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
  };
  private lastResultSnapshot: MatchSnapshot | null = null;

  constructor(container: HTMLElement, settings: SettingsStore, callbacks: MenuCallbacks) {
    this.settings = settings;
    this.callbacks = callbacks;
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

  setScreen(screen: ScreenId, resultSnapshot?: MatchSnapshot): void {
    this.screen = screen;
    if (resultSnapshot) {
      this.lastResultSnapshot = resultSnapshot;
    }
    this.render();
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
            <button type="button" class="menu-btn" data-action="shotlab" data-testid="btn-home-shotlab">
              <span>SHOT LAB</span>
            </button>
            <button type="button" class="menu-btn" data-action="settings" data-testid="btn-home-settings">
              <span>SETTINGS</span>
            </button>
          </div>

          <div class="home-links">
            <button type="button" class="link-btn" data-action="howto">Controls &amp; Rules</button>
            <span>1v1 • Local 2P • Practice</span>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="play"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('setup');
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
    const presetActive =
      isPractice
        ? 'practice'
        : this.setup.p1Control === 'human_kb2'
          ? 'versus'
          : 'me_cpu';

    const slotOptions = (selected: ControlType, allowCpu: boolean) => `
      <option value="human_kb1" ${selected === 'human_kb1' ? 'selected' : ''}>Player 1 (WASD)</option>
      <option value="human_kb2" ${selected === 'human_kb2' ? 'selected' : ''}>Player 2 (Arrows)</option>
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

    this.root.innerHTML = `
      <div class="glass-modal setup-modal" data-testid="screen-setup">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">MATCHUP</div>
            <h2>1v1 COURT SETUP</h2>
          </div>
          <button type="button" class="icon-close" data-action="back">Back</button>
        </div>

        <div class="preset-chips">
          <button type="button" class="chip ${presetActive === 'me_cpu' ? 'is-active' : ''}" data-preset="me_cpu" data-testid="preset-me-cpu">
            Me vs CPU
          </button>
          <button type="button" class="chip ${presetActive === 'versus' ? 'is-active' : ''}" data-preset="versus" data-testid="preset-versus">
            2P Versus
          </button>
          <button type="button" class="chip ${presetActive === 'practice' ? 'is-active' : ''}" data-preset="practice" data-testid="preset-practice">
            Shot Lab
          </button>
        </div>

        <div class="slots-grid">
          <div class="slot-card home">
            <div class="slot-badge">HOME</div>
            <label>Control
              <select data-field="p0Control">${slotOptions(this.setup.p0Control, true)}</select>
            </label>
            <label>Archetype
              <select data-field="p0Archetype">${archOptions(this.setup.p0Archetype)}</select>
            </label>
            <label>Build
              <select data-field="p0BodyType">${bodyOptions(this.setup.p0BodyType)}</select>
            </label>
          </div>

          <div class="slot-card away ${isPractice ? 'is-dimmed' : ''}">
            <div class="slot-badge">AWAY ${isPractice ? '(OFF)' : ''}</div>
            <label>Control
              <select data-field="p1Control" ${isPractice ? 'disabled' : ''}>${slotOptions(this.setup.p1Control, true)}</select>
            </label>
            <label>Archetype
              <select data-field="p1Archetype" ${isPractice ? 'disabled' : ''}>${archOptions(this.setup.p1Archetype)}</select>
            </label>
            <label>Build
              <select data-field="p1BodyType" ${isPractice ? 'disabled' : ''}>${bodyOptions(this.setup.p1BodyType)}</select>
            </label>
          </div>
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

    this.root.querySelector('[data-action="toggle-more"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.showMoreOptions = !this.showMoreOptions;
      this.render();
    });

    for (const chip of this.root.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
      chip.addEventListener('click', () => {
        this.callbacks.onUiClick();
        const p = chip.dataset.preset;
        if (p === 'me_cpu') {
          this.setup.mode = '1v1';
          this.setup.p0Control = 'human_kb1';
          this.setup.p1Control = 'cpu';
        } else if (p === 'versus') {
          this.setup.mode = '1v1';
          this.setup.p0Control = 'human_kb1';
          this.setup.p1Control = 'human_kb2';
        } else if (p === 'practice') {
          this.setup.mode = 'practice';
          this.setup.p0Control = 'human_kb1';
        }
        this.render();
      });
    }

    const bindSelect = (field: string, apply: (val: string) => void) => {
      this.root.querySelector<HTMLSelectElement>(`[data-field="${field}"]`)?.addEventListener('change', (e) => {
        apply((e.target as HTMLSelectElement).value);
      });
    };
    bindSelect('p0Control', (v) => (this.setup.p0Control = v as ControlType));
    bindSelect('p0Archetype', (v) => (this.setup.p0Archetype = v as ArchetypeId));
    bindSelect('p0BodyType', (v) => (this.setup.p0BodyType = v as BodyType));
    bindSelect('p1Control', (v) => (this.setup.p1Control = v as ControlType));
    bindSelect('p1Archetype', (v) => (this.setup.p1Archetype = v as ArchetypeId));
    bindSelect('p1BodyType', (v) => (this.setup.p1BodyType = v as BodyType));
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
        <td>${p.stats.steals}</td>
        <td>${p.stats.blocks}</td>
        <td>${p.stats.rebounds}</td>
      </tr>
    `
      )
      .join('');

    this.root.innerHTML = `
      <div class="glass-modal results-modal" data-testid="screen-results">
        <div class="modal-kicker">FINAL</div>
        <h2>${winner === 0 ? 'HOME VICTORY' : 'AWAY VICTORY'} — ${s0} : ${s1}</h2>
        <table class="box-score">
          <thead>
            <tr><th>PLAYER</th><th>PTS</th><th>FG</th><th>3PT</th><th>STL</th><th>BLK</th><th>REB</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="results-actions">
          <button type="button" class="menu-btn primary" data-action="rematch" data-testid="btn-rematch" autofocus><span>Rematch</span></button>
          <button type="button" class="menu-btn" data-action="setup"><span>Setup</span></button>
          <button type="button" class="menu-btn" data-action="home"><span>Home</span></button>
        </div>
      </div>
    `;

    this.root.querySelector('[data-action="rematch"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.callbacks.onRestart();
    });
    this.root.querySelector('[data-action="setup"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen('setup');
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
  }

  private renderHowTo(): void {
    this.root.innerHTML = `
      <div class="glass-modal setup-modal" data-testid="screen-howto">
        <div class="modal-header">
          <div>
            <div class="modal-kicker">CONTROLS &amp; RULES</div>
            <h2>HOW TO PLAY</h2>
          </div>
          <button type="button" class="icon-close" data-action="close">Back</button>
        </div>
        <div class="howto-grid">
          <div class="slot-card home">
            <div class="slot-badge">PLAYER 1</div>
            <p><strong>Move:</strong> W A S D &nbsp;|&nbsp; <strong>Sprint:</strong> Left Shift</p>
            <p><strong>F:</strong> Hold to Shoot / Tap to Pump Fake / Block</p>
            <p><strong>G:</strong> Steal Swipe</p>
            <p><strong>H:</strong> Crossover / Step-Back (Back+H) / Spin (Fwd+H) / Slide</p>
          </div>
          <div class="slot-card away">
            <div class="slot-badge">PLAYER 2</div>
            <p><strong>Move:</strong> Arrow Keys &nbsp;|&nbsp; <strong>Sprint:</strong> Right Shift</p>
            <p><strong>K:</strong> Shoot / Pump Fake / Block</p>
            <p><strong>L:</strong> Steal Swipe</p>
            <p><strong>O:</strong> Dribble Move / Slide</p>
          </div>
        </div>
        <p class="howto-foot">After a steal or defensive rebound, take the ball back behind the 3-point arc before shooting.</p>
      </div>
    `;

    this.root.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.callbacks.onUiClick();
      this.setScreen(this.returnScreenFromModal);
    });
  }

  dispose(): void {
    this.root.remove();
  }
}
