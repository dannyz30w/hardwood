import type { LoopMetrics } from '../core/loop';
import type { CameraPresetId } from '../core/settings';
import type { RendererBackendName } from '../render/HardwoodRenderer';
import type { MatchSnapshot } from '../sim/types';

export interface MatchHudCallbacks {
  onSelectCamera: (preset: CameraPresetId) => void;
  onPauseClick: () => void;
}

function formatClock(sec: number | null): string {
  if (sec === null) return '';
  const total = Math.max(0, Math.ceil(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Broadcast-style in-match scorebug with integrated Heat bars,
 * Clear-Arc callout, Shot Lab telemetry, and clean camera switcher.
 */
export class MatchHud {
  private readonly root: HTMLDivElement;
  private readonly score0El: HTMLSpanElement;
  private readonly score1El: HTMLSpanElement;
  private readonly clockEl: HTMLSpanElement;
  private readonly shotClockEl: HTMLSpanElement;
  private readonly statusPillEl: HTMLSpanElement;
  private readonly bannerEl: HTMLDivElement;
  private readonly heat0Fill: HTMLDivElement;
  private readonly heat1Fill: HTMLDivElement;
  private readonly shotLabCard: HTMLDivElement;
  private readonly labTypeEl: HTMLElement;
  private readonly labGradeEl: HTMLElement;
  private readonly labChanceEl: HTMLElement;
  private readonly labContestEl: HTMLElement;
  private readonly tutorialEl: HTMLDivElement;
  private readonly tutorialTextEl: HTMLSpanElement;
  private readonly onlinePillEl: HTMLDivElement;
  private readonly team0NameEl: HTMLSpanElement;
  private readonly team1NameEl: HTMLSpanElement;
  private readonly cameraButtons = new Map<CameraPresetId, HTMLButtonElement>();

  private toastTimer = 0;
  private tutorialDismissed = false;
  private sawShot = false;
  private sawPass = false;
  private sawDribble = false;

  constructor(container: HTMLElement, _backend: RendererBackendName, callbacks: MatchHudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'match-hud is-hidden';

    this.root.innerHTML = `
      <div class="hud-top-bar">
        <div class="hud-spacer">
          <div class="online-hud-pill is-hidden" data-testid="online-hud-pill">LIVE ONLINE</div>
        </div>

        <div class="scoreboard-wrap">
          <div class="scoreboard-pill" data-testid="scoreboard">
            <div class="team-chip team-0">
              <span class="team-name" data-testid="team-0-name">HOME</span>
              <span class="team-score" data-testid="score-0">0</span>
            </div>
            <div class="score-center">
              <span class="clock-text" data-testid="clock-text">TO 11</span>
              <span class="shot-clock-pill is-hidden" data-testid="shot-clock">12</span>
            </div>
            <div class="team-chip team-1">
              <span class="team-score" data-testid="score-1">0</span>
              <span class="team-name" data-testid="team-1-name">AWAY</span>
            </div>
          </div>

          <div class="heat-strip">
            <div class="heat-track"><div class="heat-fill p1" data-testid="heat-0"></div></div>
            <div class="heat-track"><div class="heat-fill p2" data-testid="heat-1"></div></div>
          </div>

          <span class="status-pill is-hidden" data-testid="status-pill">CLEAR ARC</span>
        </div>

        <div class="hud-actions">
          <button type="button" class="hud-mini-btn" data-cam="high_arc">Cam 1</button>
          <button type="button" class="hud-mini-btn" data-cam="sideline_broadcast">Cam 2</button>
          <button type="button" class="hud-mini-btn" data-cam="low_cinematic">Cam 3</button>
          <button type="button" class="hud-mini-btn" data-action="pause">Pause</button>
        </div>
      </div>

      <div class="callouts-banner is-hidden" data-testid="callout-banner"></div>

      <div class="tutorial-strip" data-testid="tutorial-prompt">
        <span class="tutorial-badge">TIP</span>
        <span class="tutorial-msg">Hold F to Shoot • Release inside GREEN</span>
        <button type="button" class="tutorial-close" data-action="dismiss-tutorial" aria-label="Dismiss tip">×</button>
      </div>

      <div class="shot-lab-card is-hidden" data-testid="shot-lab-panel">
        <div class="shot-lab-title">SHOT LAB TELEMETRY</div>
        <div class="shot-lab-grid">
          <div><span>Shot</span><strong data-testid="lab-type">--</strong></div>
          <div><span>Timing</span><strong data-testid="lab-grade">--</strong></div>
          <div><span>Make %</span><strong data-testid="lab-chance">--</strong></div>
          <div><span>Contest</span><strong data-testid="lab-contest">--</strong></div>
        </div>
      </div>
    `;

    this.score0El = this.root.querySelector('[data-testid="score-0"]')!;
    this.score1El = this.root.querySelector('[data-testid="score-1"]')!;
    this.clockEl = this.root.querySelector('[data-testid="clock-text"]')!;
    this.shotClockEl = this.root.querySelector('[data-testid="shot-clock"]')!;
    this.statusPillEl = this.root.querySelector('[data-testid="status-pill"]')!;
    this.bannerEl = this.root.querySelector('[data-testid="callout-banner"]')!;
    this.heat0Fill = this.root.querySelector('[data-testid="heat-0"]')!;
    this.heat1Fill = this.root.querySelector('[data-testid="heat-1"]')!;
    this.shotLabCard = this.root.querySelector('[data-testid="shot-lab-panel"]')!;
    this.labTypeEl = this.root.querySelector('[data-testid="lab-type"]')!;
    this.labGradeEl = this.root.querySelector('[data-testid="lab-grade"]')!;
    this.labChanceEl = this.root.querySelector('[data-testid="lab-chance"]')!;
    this.labContestEl = this.root.querySelector('[data-testid="lab-contest"]')!;
    this.tutorialEl = this.root.querySelector('[data-testid="tutorial-prompt"]')!;
    this.tutorialTextEl = this.root.querySelector('.tutorial-msg')!;
    this.onlinePillEl = this.root.querySelector('[data-testid="online-hud-pill"]')!;
    this.team0NameEl = this.root.querySelector('[data-testid="team-0-name"]')!;
    this.team1NameEl = this.root.querySelector('[data-testid="team-1-name"]')!;
    this.root.querySelector('[data-action="dismiss-tutorial"]')?.addEventListener('click', () => {
      this.tutorialDismissed = true;
      this.tutorialEl.classList.add('is-hidden');
    });

    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-cam]')) {
      const id = btn.dataset.cam as CameraPresetId;
      this.cameraButtons.set(id, btn);
      btn.addEventListener('click', () => callbacks.onSelectCamera(id));
    }
    this.root.querySelector('[data-action="pause"]')?.addEventListener('click', () => callbacks.onPauseClick());

    container.appendChild(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('is-hidden', !visible);
  }

  setOnlineStatus(active: boolean, opponentName = '', pingMs = 0, homeName = 'HOME', awayName = 'AWAY'): void {
    this.onlinePillEl.classList.toggle('is-hidden', !active);
    if (active) {
      const pingText = pingMs > 0 ? ` • ${pingMs}ms` : '';
      this.onlinePillEl.textContent = `ONLINE${pingText} • VS ${opponentName}`;
      this.team0NameEl.textContent = homeName.slice(0, 10);
      this.team1NameEl.textContent = awayName.slice(0, 10);
    } else {
      this.team0NameEl.textContent = 'HOME';
      this.team1NameEl.textContent = 'AWAY';
    }
  }

  setActiveCamera(preset: CameraPresetId): void {
    for (const [id, btn] of this.cameraButtons) {
      btn.classList.toggle('is-active', id === preset);
    }
  }

  updateMetrics(_metrics: LoopMetrics): void {
    // Metrics remain available via TuningPanel and window.__HARDWOOD_DEBUG__ without cluttering broadcast HUD.
  }

  update(snapshot: MatchSnapshot, dtSec: number): void {
    this.score0El.textContent = String(snapshot.scores[0]);
    this.score1El.textContent = String(snapshot.scores[1]);

    if (snapshot.mode === 'practice') {
      this.clockEl.textContent = 'SHOT LAB';
    } else if (snapshot.clockSec !== null) {
      this.clockEl.textContent = `H${snapshot.half} • ${formatClock(snapshot.clockSec)}`;
    } else if (snapshot.rulesetId === 'sudden_death') {
      this.clockEl.textContent = 'NEXT BASKET';
    } else {
      this.clockEl.textContent = 'GAME TO 11';
    }

    if (snapshot.shotClockEnabled && snapshot.shotClockSec !== null && snapshot.mode !== 'practice') {
      this.shotClockEl.classList.remove('is-hidden');
      this.shotClockEl.textContent = `${Math.ceil(snapshot.shotClockSec)}s`;
    } else {
      this.shotClockEl.classList.add('is-hidden');
    }

    if (snapshot.mustClearArc) {
      this.statusPillEl.classList.remove('is-hidden');
      this.statusPillEl.textContent = 'CLEAR THE ARC';
    } else {
      this.statusPillEl.classList.add('is-hidden');
    }

    const team0 = snapshot.players.filter((p) => p.team === 0);
    const team1 = snapshot.players.filter((p) => p.team === 1);
    const p0 = team0.find((p) => p.hasBall) ?? team0[0];
    if (team0.length > 0) {
      const maxHeat0 = Math.max(...team0.map((p) => p.heat));
      const anyFire0 = team0.some((p) => p.onFire);
      this.heat0Fill.style.width = `${Math.round(maxHeat0 * 100)}%`;
      this.heat0Fill.classList.toggle('on-fire', anyFire0);
    }
    if (team1.length > 0) {
      const maxHeat1 = Math.max(...team1.map((p) => p.heat));
      const anyFire1 = team1.some((p) => p.onFire);
      this.heat1Fill.style.width = `${Math.round(maxHeat1 * 100)}%`;
      this.heat1Fill.classList.toggle('on-fire', anyFire1);
    }

    for (const ev of snapshot.events) {
      if (ev.label) {
        this.bannerEl.textContent = ev.label;
        this.bannerEl.classList.remove('is-hidden');
        this.toastTimer = 1.0;
      }
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dtSec;
      if (this.toastTimer <= 0 && !snapshot.bannerText) {
        this.bannerEl.classList.add('is-hidden');
      }
    } else if (snapshot.bannerText && snapshot.phase !== 'live') {
      this.bannerEl.textContent = snapshot.bannerText;
      this.bannerEl.classList.remove('is-hidden');
    } else if (this.toastTimer <= 0) {
      this.bannerEl.classList.add('is-hidden');
    }

    const showLab = snapshot.mode === 'practice' && p0 !== undefined;
    this.shotLabCard.classList.toggle('is-hidden', !showLab);
    if (showLab && p0) {
      this.labTypeEl.textContent = p0.lastShotType ? p0.lastShotType.replace('_', ' ').toUpperCase() : '--';
      this.labGradeEl.textContent = p0.lastTimingGrade ?? '--';
      this.labChanceEl.textContent =
        p0.lastMakeChance !== null ? `${Math.round(p0.lastMakeChance * 100)}%` : '--';
      this.labContestEl.textContent =
        p0.lastContest !== null ? `${Math.round(p0.lastContest * 100)}%` : '--';
    }

    // Update contextual tutorial strip
    for (const ev of snapshot.events) {
      if (ev.type === 'shot_release') this.sawShot = true;
      if (ev.type === 'pass_thrown') this.sawPass = true;
      if (ev.type === 'dribble_move') this.sawDribble = true;
    }
    const allDone = this.sawShot && this.sawDribble;
    if (this.tutorialDismissed || showLab || snapshot.phase === 'finished' || allDone) {
      this.tutorialEl.classList.add('is-hidden');
    } else {
      this.tutorialEl.classList.remove('is-hidden');
      if (snapshot.mustClearArc) {
        this.tutorialTextEl.textContent = 'Take the ball behind the 3PT arc to clear possession';
      } else if (p0?.hasBall && team0.length > 1 && !this.sawPass) {
        this.tutorialTextEl.textContent = 'Tap G to Pass • Hold G for Alley-Oop • Hold F to Shoot';
      } else if (p0?.hasBall && !this.sawShot) {
        this.tutorialTextEl.textContent = 'Hold F to Rise • Release on GREEN • H + Move for Dribble Move';
      } else if (p0 && !p0.hasBall && snapshot.offenseTeam === 0) {
        this.tutorialTextEl.textContent = 'Cut toward hoop & press G to Call for Pass';
      } else {
        this.tutorialTextEl.textContent = 'On Defense: F to Block • G to Steal • H to Slide';
      }
    }
  }

  dispose(): void {
    this.root.remove();
  }
}
