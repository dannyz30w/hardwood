import type { SimEvent } from '../sim/types';

/**
 * Web Audio API scaffold ready for M5 sound effects and dynamic court music.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterVolume = 0.85;
  private sfxVolume = 0.9;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx?.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setVolumes(master: number, sfx: number): void {
    this.masterVolume = master;
    this.sfxVolume = sfx;
  }

  handleSimEvents(events: readonly SimEvent[]): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      if (ev.type === 'ball_bounce') {
        this.playBounceTone(95, 0.06, (ev.intensity ?? 0.5) * 0.12);
      } else if (ev.type === 'rim_hit') {
        this.playBounceTone(240, 0.09, 0.14);
      }
    }
  }

  private playBounceTone(freqHz: number, durationSec: number, gainPeak: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqHz * 0.5), now + durationSec);

    const level = Math.max(0.0001, gainPeak * this.masterVolume * this.sfxVolume);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
