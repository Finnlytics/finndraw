// A racking run's elevation for a printed sheet, checked by hand against the run's figures.
import { describe, expect, it } from 'vitest';
import { BEAM_MM, UPRIGHT_MM, addElement, createLayout, dimensionValues, runElevation, type RackingRun } from './index';

function run(o: Record<string, unknown> = {}): RackingRun {
  const l = createLayout({ name: 'e' });
  return addElement(l, {
    type: 'racking_run', rackingType: 'selective_pallet', position: [0, 0], rotationDeg: 0, bays: 3, bayWidthMm: 2700, depthMm: 1100,
    uprightHeightMm: 8000, levels: [0, 1800, 3600, 5400], configuration: 'single', positionsPerLevel: 3, loadHeightMm: 1500, ...o,
  }) as RackingRun;
}
const of = (e: ReturnType<typeof runElevation>, kind: string) => e.parts.filter((p) => p.kind === kind);

describe('a racking run\'s elevation', () => {
  it('shows a frame at each frame line and a beam on each bay of each level above the floor', () => {
    const e = runElevation(run());
    expect(e.widthMm).toBe(8100);
    expect(of(e, 'upright')).toHaveLength(4);
    for (const u of of(e, 'upright')) {
      expect(u.w).toBe(UPRIGHT_MM);
      expect(u.h).toBe(8000);
      expect(u.x).toBeGreaterThanOrEqual(0);
      expect(u.x + u.w).toBeLessThanOrEqual(8100);
    }
    expect(of(e, 'beam')).toHaveLength(9);
    expect(of(e, 'beam').map((b) => b.z + b.h).sort((a, b) => a - b)).toEqual([1800, 1800, 1800, 3600, 3600, 3600, 5400, 5400, 5400]);
    expect(of(e, 'beam')[0].h).toBe(BEAM_MM);
    // Three pallets on each of four levels in each of three bays, each with its load.
    expect(of(e, 'pallet')).toHaveLength(36);
    expect(of(e, 'load')).toHaveLength(36);
  });

  it('dimensions the bays, the length, the level heights and the height', () => {
    const e = runElevation(run());
    const by = (id: string) => dimensionValues(e.dimensions.find((d) => d.id === id)!).map(Math.round);
    expect(by('elev_bays')).toEqual([2700, 2700, 2700]);
    expect(by('elev_length')).toEqual([8100]);
    expect(by('elev_levels')).toEqual([1800, 3600, 5400]);
    expect(by('elev_height')).toEqual([8000]);
  });

  it('swaps left and right from the back', () => {
    const r = run({ bays: 2, bayWidthMm: 3000 });
    // A shorter first bay shows on the left from the front and the right from the back.
    const front = runElevation(r, 'front', { loads: false });
    const back = runElevation(r, 'back', { loads: false });
    const xs = (e: typeof front) => of(e, 'beam').map((b) => Math.round(b.x)).sort((a, b) => a - b);
    expect(xs(back)).toEqual(xs(front).map((x) => 6000 - x - (3000 - UPRIGHT_MM)).sort((a, b) => a - b));
  });

  it('draws shelving as decks, drive-in as rails end on, and a mobile run on its base', () => {
    const shelves = runElevation(run({ rackingType: 'shelving', levels: [0, 600, 1200], uprightHeightMm: 2000 }), 'front', { loads: false });
    expect(of(shelves, 'deck')).toHaveLength(6);
    const lanes = runElevation(run({ rackingType: 'drive_in', positionsPerLevel: 1, depthMm: 5000 }), 'front', { loads: false });
    // Two rails a lane on each of three raised levels in three bays, and a tie beam across the top of each bay.
    expect(of(lanes, 'rail')).toHaveLength(18);
    expect(of(lanes, 'beam')).toHaveLength(3);
    const mobile = runElevation(run({ rackingType: 'mobile', levels: [150, 1800] }), 'front', { loads: false });
    expect(of(mobile, 'base')).toHaveLength(1);
    expect(of(mobile, 'upright')[0].z).toBe(150);
  });
});

describe('a sheet\'s elevation of a run that has gone', () => {
  it('is flagged, and the layout stays valid', async () => {
    const { validateLayout, validateSchema, newSheet } = await import('./index');
    const l = createLayout({ name: 'gone' });
    l.sheets = [newSheet({ title: 'Racking', panels: [{ kind: 'elevation', runId: 'rk_missing', face: 'front' }, { kind: '3d', yawDeg: -120, pitchDeg: 30 }] })];
    expect(validateSchema(l)).toEqual([]);
    expect(validateLayout(l).some((i) => i.message.includes('isn\'t in the layout'))).toBe(true);
  });
});
