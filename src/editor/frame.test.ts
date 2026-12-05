import { describe, expect, it } from 'vitest';
import { fitFrame, visibleFrame } from './frame';

describe('keeping the plan framed when its size changes', () => {
  it('shows the same part of the site after going to Split and back', () => {
    const plan = { center: [30000, 20000] as [number, number], zoom: 0.02, width: 1200, height: 800 };
    const frame = visibleFrame(plan);
    expect(frame).toEqual({ center: [30000, 20000], w: 60000, h: 40000 });
    // Split halves the plan's width: it zooms out to keep the whole frame in view.
    const split = fitFrame(frame, 600, 800);
    expect(split.zoom).toBeCloseTo(0.01);
    expect(split.center).toEqual([30000, 20000]);
    // Back to the plan alone, from the same frame, it's as it was.
    expect(fitFrame(frame, 1200, 800).zoom).toBeCloseTo(0.02);
  });

  it('copes with a plan of no size while it is hidden', () => {
    const cam = fitFrame({ center: [0, 0], w: 50000, h: 40000 }, 0, 0);
    expect(Number.isFinite(cam.zoom)).toBe(true);
    expect(cam.zoom).toBeGreaterThan(0);
  });
});
