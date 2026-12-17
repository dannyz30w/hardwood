export const FIXED_HZ = 60;
export const FIXED_DT = 1 / FIXED_HZ;
export const MAX_FRAME_DELTA_SEC = 0.1;

export interface LoopMetrics {
  fps: number;
  p95FrameMs: number;
  framesRendered: number;
  ticksExecuted: number;
}

export interface FixedStepLoopCallbacks {
  onFixedStep: (dtSec: number) => void;
  onRender: (alpha: number, frameDeltaMs: number) => void;
}

/**
 * Fixed 60 Hz simulation loop with clamped accumulator and p95 frame-time tracking.
 * Supports deterministic manual advance(dtSec) for unit tests.
 */
export class FixedStepLoop {
  private readonly callbacks: FixedStepLoopCallbacks;
  private accumulatorSec = 0;
  private running = false;
  private rafId: number | null = null;
  private bgTimerId: ReturnType<typeof setInterval> | null = null;
  private backgroundStepEnabled = false;
  private lastTimestampMs: number | null = null;
  private timeScale = 1.0;

  private framesRendered = 0;
  private ticksExecuted = 0;
  private readonly frameTimesMs: number[] = [];
  private readonly maxSampleWindow = 120;

  constructor(callbacks: FixedStepLoopCallbacks) {
    this.callbacks = callbacks;
  }

  setTimeScale(scale: number): void {
    this.timeScale = Math.max(0.05, Math.min(4.0, scale));
  }

  getTimeScale(): number {
    return this.timeScale;
  }

  setBackgroundStepEnabled(enabled: boolean): void {
    this.backgroundStepEnabled = enabled;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimestampMs = null;

    const stepNow = (nowMs: number) => {
      if (!this.running) return;
      if (this.lastTimestampMs === null) {
        this.lastTimestampMs = nowMs;
      }
      const rawDeltaMs = Math.max(0, nowMs - this.lastTimestampMs);
      this.lastTimestampMs = nowMs;
      this.recordFrameTime(rawDeltaMs);
      this.advance(rawDeltaMs / 1000, rawDeltaMs);
    };

    const tick = (nowMs: number) => {
      if (!this.running) return;
      stepNow(nowMs);
      this.rafId = globalThis.requestAnimationFrame(tick);
    };

    this.rafId = globalThis.requestAnimationFrame(tick);

    if (typeof globalThis.setInterval === 'function') {
      this.bgTimerId = globalThis.setInterval(() => {
        if (!this.running || !this.backgroundStepEnabled) return;
        if (typeof document !== 'undefined' && document.hidden && typeof performance !== 'undefined') {
          stepNow(performance.now());
        }
      }, 33);
    }
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(this.rafId);
    }
    if (this.bgTimerId !== null && typeof globalThis.clearInterval === 'function') {
      globalThis.clearInterval(this.bgTimerId);
    }
    this.rafId = null;
    this.bgTimerId = null;
    this.lastTimestampMs = null;
  }

  /**
   * Advances simulation and rendering for a given frame delta (clamped to MAX_FRAME_DELTA_SEC).
   */
  advance(deltaSec: number, rawDeltaMs = deltaSec * 1000): number {
    const clampedSec = Math.min(Math.max(0, deltaSec), MAX_FRAME_DELTA_SEC) * this.timeScale;
    this.accumulatorSec += clampedSec;

    let stepsThisFrame = 0;
    while (this.accumulatorSec >= FIXED_DT - 1e-9) {
      this.callbacks.onFixedStep(FIXED_DT);
      this.accumulatorSec -= FIXED_DT;
      this.ticksExecuted += 1;
      stepsThisFrame += 1;
    }

    if (this.accumulatorSec < 0) {
      this.accumulatorSec = 0;
    }

    const alpha = Math.max(0, Math.min(1, this.accumulatorSec / FIXED_DT));
    this.framesRendered += 1;
    this.callbacks.onRender(alpha, rawDeltaMs);
    return alpha;
  }

  getAlpha(): number {
    return Math.max(0, Math.min(1, this.accumulatorSec / FIXED_DT));
  }

  getMetrics(): LoopMetrics {
    if (this.frameTimesMs.length === 0) {
      return {
        fps: 0,
        p95FrameMs: 0,
        framesRendered: this.framesRendered,
        ticksExecuted: this.ticksExecuted,
      };
    }

    const sum = this.frameTimesMs.reduce((acc, v) => acc + v, 0);
    const avgMs = sum / this.frameTimesMs.length;
    const sorted = [...this.frameTimesMs].sort((a, b) => a - b);
    const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));

    return {
      fps: avgMs > 0.001 ? 1000 / avgMs : 0,
      p95FrameMs: sorted[p95Index],
      framesRendered: this.framesRendered,
      ticksExecuted: this.ticksExecuted,
    };
  }

  private recordFrameTime(deltaMs: number): void {
    if (deltaMs <= 0) return;
    this.frameTimesMs.push(deltaMs);
    if (this.frameTimesMs.length > this.maxSampleWindow) {
      this.frameTimesMs.shift();
    }
  }
}
