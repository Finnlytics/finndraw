import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The drawing colours against the plan's background in both themes. Lines and shapes need 3:1
// against the floor inside a building and the canvas outside it (WCAG 2.2, 1.4.11 non-text
// contrast). Labels drawn in a drawing colour sit on a halo of the canvas colour, so they need
// 4.5:1 against the canvas (1.4.3, text).

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

/** The --fd-* tokens of the theme block that starts at the selector given. */
function theme(selector: string): Record<string, [number, number, number]> {
  const start = css.indexOf(selector);
  const block = css.slice(start, css.indexOf('}', start));
  const out: Record<string, [number, number, number]> = {};
  for (const m of block.matchAll(/--fd-([\w-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/g)) out[m[1]] = [+m[2], +m[3], +m[4]];
  return out;
}

function luminance([h, s, l]: [number, number, number]) {
  // HSL to RGB, then WCAG relative luminance.
  const S = s / 100, L = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
}
export function contrast(a: [number, number, number], b: [number, number, number]) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const ZONES = ['ambient', 'chilled', 'frozen', 'quarantine', 'returns', 'unknown', 'restricted', 'staging', 'crossdock', 'hazardous', 'pick', 'bulk', 'receiving', 'packing', 'dispatch'].map((z) => `zone-${z}`);
/** Drawn as lines or solid shapes on the plan. */
const LINES = ['wall', 'column', 'rack-upright', 'rack-beam', 'door-dock', 'door-roller', 'door-personnel', 'leveller', 'aisle', 'gate', 'select', 'snap-endpoint', 'snap-midpoint', 'snap-edge', 'axis-x', 'axis-y', 'guide', 'logger', 'equipment', 'conveyor', 'mezzanine', 'area', 'kerb', 'swept', 'dimension', 'diff-added', 'diff-removed', 'diff-moved', 'diff-resized', 'diff-changed', ...ZONES];
/** Used for labels on the plan. */
const TEXT = ['aisle', 'area', 'mezzanine', 'logger', 'dimension', ...ZONES];

describe.each([
  ['dark', ":root,\n  [data-theme='dark']"],
  ['light', "[data-theme='light'] {\n    --shadcn"],
])('drawing colours in the %s theme', (_name, selector) => {
  const t = theme(selector);

  it('finds the theme', () => {
    expect(t.canvas).toBeDefined();
    expect(t.floor).toBeDefined();
  });

  it.each(LINES)('%s stands out from the floor and the canvas', (k) => {
    expect(t[k], k).toBeDefined();
    expect(contrast(t[k], t.floor)).toBeGreaterThanOrEqual(3);
    expect(contrast(t[k], t.canvas)).toBeGreaterThanOrEqual(3);
  });

  it.each(TEXT)('%s labels can be read on their canvas halo', (k) => {
    expect(contrast(t[k], t.canvas)).toBeGreaterThanOrEqual(4.5);
  });
});
