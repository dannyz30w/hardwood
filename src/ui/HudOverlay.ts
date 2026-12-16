import type { LoopMetrics } from '../core/loop';
import type { CameraPresetId } from '../core/settings';
import type { RendererBackendName } from '../render/HardwoodRenderer';

export interface HudOverlayCallbacks {
  onSelectCamera: (preset: CameraPresetId) => void;
  onResetBall: () => void;
}

/**
 * Minimal dark-glass M0 status overlay showing backend, FPS, p95 frame time,
 * and quick camera preset buttons.
 */
export class HudOverlay {
  private readonly root: HTMLDivElement;
  private readonly backendEl: HTMLSpanElement;
  private readonly fpsEl: HTMLSpanElement;
  private readonly p95El: HTMLSpanElement;
  private readonly cameraButtons = new Map<CameraPresetId, HTMLButtonElement>();

  constructor(container: HTMLElement, backend: RendererBackendName, callbacks: HudOverlayCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'm0-hud';

    this.root.innerHTML = `
      <div class="m0-brand-row">
        <span class="m0-logo">HARDWOOD</span>
        <span class="m0-badge">M0 FOUNDATION</span>
        <span class="m0-backend" data-testid="backend-badge">${backend.toUpperCase()}</span>
      </div>
      <div class="m0-metrics-row">
        <span>FPS: <strong data-testid="fps-val">--</strong></span>
        <span>p95: <strong data-testid="p95-val">-- ms</strong></span>
      </div>
      <div class="m0-controls-row">
        <button type="button" class="m0-btn" data-cam="high_arc">1 High Arc</button>
        <button type="button" class="m0-btn" data-cam="sideline_broadcast">2 Sideline</button>
        <button type="button" class="m0-btn" data-cam="low_cinematic">3 Cinematic</button>
        <button type="button" class="m0-btn m0-btn-accent" data-action="reset-ball">Drop Ball</button>
      </div>
    `;

    this.backendEl = this.root.querySelector('.m0-backend')!;
    this.fpsEl = this.root.querySelector('[data-testid="fps-val"]')!;
    this.p95El = this.root.querySelector('[data-testid="p95-val"]')!;

    const camBtns = this.root.querySelectorAll<HTMLButtonElement>('[data-cam]');
    for (const btn of camBtns) {
      const camId = btn.dataset.cam as CameraPresetId;
      this.cameraButtons.set(camId, btn);
      btn.addEventListener('click', () => callbacks.onSelectCamera(camId));
    }

    const resetBtn = this.root.querySelector<HTMLButtonElement>('[data-action="reset-ball"]')!;
    resetBtn.addEventListener('click', () => callbacks.onResetBall());

    container.appendChild(this.root);
    this.backendEl.textContent = backend.toUpperCase();
  }

  setActiveCamera(preset: CameraPresetId): void {
    for (const [id, btn] of this.cameraButtons) {
      btn.classList.toggle('is-active', id === preset);
    }
  }

  updateMetrics(metrics: LoopMetrics): void {
    this.fpsEl.textContent = metrics.fps > 0 ? Math.round(metrics.fps).toString() : '--';
    this.p95El.textContent = metrics.p95FrameMs > 0 ? `${metrics.p95FrameMs.toFixed(1)} ms` : '-- ms';
  }

  dispose(): void {
    this.root.remove();
  }
}
