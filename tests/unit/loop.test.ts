import { describe, expect, it } from 'vitest';
import { FIXED_DT, FixedStepLoop, MAX_FRAME_DELTA_SEC } from '../../src/core/loop';

describe('FixedStepLoop', () => {
  it('runs exactly 60 steps over 1.0 second at 60 Hz', () => {
    let steps = 0;
    let renders = 0;
    const loop = new FixedStepLoop({
      onFixedStep: (dt) => {
        expect(dt).toBeCloseTo(FIXED_DT, 6);
        steps += 1;
      },
      onRender: (alpha) => {
        expect(alpha).toBeGreaterThanOrEqual(0);
        expect(alpha).toBeLessThan(1);
        renders += 1;
      },
    });

    for (let i = 0; i < 60; i += 1) {
      loop.advance(1 / 60);
    }
    expect(steps).toBe(60);
    expect(renders).toBe(60);
  });

  it('clamps huge frame spikes to MAX_FRAME_DELTA_SEC (6 ticks)', () => {
    let steps = 0;
    const loop = new FixedStepLoop({
      onFixedStep: () => {
        steps += 1;
      },
      onRender: () => {},
    });

    // 5 second tab-switch spike must clamp to 0.1 s = 6 steps.
    loop.advance(5.0);
    expect(MAX_FRAME_DELTA_SEC).toBe(0.1);
    expect(steps).toBe(6);
  });
});
