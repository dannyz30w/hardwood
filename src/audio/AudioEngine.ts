import type { SimEvent } from '../sim/types';

/**
 * Procedural Web Audio v1 SFX engine covering dribbles, swish, rim clangs,
 * shoe squeaks, block swats, dunk booms, crowd swells, and UI feedback.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicTimerId: number | null = null;
  private beatStep = 0;
  private masterVolume = 0.85;
  private sfxVolume = 0.9;
  private musicVolume = 0.45;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
    }
    if (this.ctx?.state === 'suspended') {
      void this.ctx.resume();
    }
    this.ensureMusicLoop();
  }

  setVolumes(master: number, sfx: number, music = this.musicVolume): void {
    this.masterVolume = Math.max(0, Math.min(1, master));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.musicVolume = Math.max(0, Math.min(1, music));
  }

  private ensureMusicLoop(): void {
    if (this.musicTimerId !== null || typeof window === 'undefined') return;
    // 92 BPM subtle streetball instrumental groove (16th-note step = 163 ms)
    const bassNotes = [55.0, 0, 55.0, 65.41, 0, 73.42, 65.41, 0, 49.0, 0, 49.0, 61.74, 0, 65.41, 55.0, 0];
    this.musicTimerId = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const musicLevel = this.masterVolume * this.musicVolume;
      if (musicLevel <= 0.01) return;

      const step = this.beatStep % 16;
      this.beatStep += 1;

      const bassHz = bassNotes[step];
      if (bassHz > 0) {
        this.playMusicTone(bassHz, bassHz * 0.98, 0.24, 0.075 * musicLevel, 'triangle');
      }
      if (step === 0 || step === 8 || step === 10) {
        this.playMusicTone(110, 44, 0.14, 0.095 * musicLevel, 'sine'); // Kick
      }
      if (step === 4 || step === 12) {
        this.playMusicNoise(1400, 0.08, 0.045 * musicLevel); // Crisp rim snare
      } else if (step % 2 === 1) {
        this.playMusicNoise(5800, 0.03, 0.018 * musicLevel); // Subtle hat
      }
    }, 163);
  }

  private playMusicTone(
    fStart: number,
    fEnd: number,
    durSec: number,
    peak: number,
    type: OscillatorType
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, fEnd), now + durSec);
    gain.gain.setValueAtTime(Math.max(0.0001, peak), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durSec);
  }

  private playMusicNoise(freq: number, durSec: number, peak: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, peak), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + durSec);
  }

  playUiClick(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.playTone(540, 320, 0.045, 0.08, 'sine');
  }

  handleSimEvents(events: readonly SimEvent[]): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      switch (ev.type) {
        case 'dribble_bounce':
          this.playTone(115, 58, 0.055, 0.14, 'triangle');
          break;
        case 'ball_bounce':
          this.playTone(108, 52, 0.065, (ev.intensity ?? 0.6) * 0.16, 'triangle');
          break;
        case 'dribble_move':
          this.playSqueak(0.08);
          break;
        case 'rim_hit':
        case 'shot_missed':
          this.playTone(285, 195, 0.11, 0.16, 'square');
          break;
        case 'backboard_hit':
          this.playTone(150, 82, 0.08, 0.14, 'sine');
          break;
        case 'swish':
          this.playNoiseSweep(1800, 700, 0.22, 0.22);
          this.playCrowdCheer(0.18);
          break;
        case 'dunk_flush':
          this.playTone(120, 38, 0.22, 0.34, 'sawtooth');
          this.playCrowdCheer(0.28);
          break;
        case 'pass_thrown':
          this.playNoiseSweep(950, 420, 0.08, 0.14);
          break;
        case 'pass_caught':
          this.playTone(135, 72, 0.045, 0.12, 'triangle');
          break;
        case 'alley_oop':
          this.playTone(320, 640, 0.14, 0.16, 'triangle');
          this.playCrowdCheer(0.24);
          break;
        case 'block_swat':
          this.playNoiseSweep(900, 260, 0.12, 0.24);
          break;
        case 'steal_success':
        case 'pass_intercepted':
          this.playTone(480, 720, 0.08, 0.14, 'triangle');
          break;
        case 'check_ball':
          this.playTone(880, 860, 0.11, 0.08, 'sine');
          break;
        case 'match_end':
          this.playTone(220, 185, 0.55, 0.24, 'sawtooth');
          break;
        default:
          break;
      }
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate;
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private gainLevel(peak: number): number {
    return Math.max(0.0001, peak * this.masterVolume * this.sfxVolume);
  }

  private playTone(
    fStart: number,
    fEnd: number,
    durSec: number,
    peak: number,
    type: OscillatorType
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, fEnd), now + durSec);

    gain.gain.setValueAtTime(this.gainLevel(peak), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durSec);
  }

  private playSqueak(peak: number): void {
    if (!this.ctx) return;
    this.playTone(2450, 2980, 0.055, peak, 'sine');
  }

  private playNoiseSweep(fStart: number, fEnd: number, durSec: number, peak: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(fStart, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, fEnd), now + durSec);
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.gainLevel(peak), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + durSec);
  }

  private playCrowdCheer(peak: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(650, now);
    filter.Q.value = 0.7;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(this.gainLevel(peak), now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.85);
  }

  dispose(): void {
    if (this.musicTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimerId);
      this.musicTimerId = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
