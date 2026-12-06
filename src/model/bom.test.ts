import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type BomLine, type Door, type Layout, type Point, type RackingRun, addElement, billOfMaterials, bomCsv, createLayout, generateSite, needsPalletSupports,
  openEnds, rackAccessories, SITE_PRESETS, validateSchema,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const EUR = { id: 'eur1', lengthMm: 1200, widthMm: 800 };

/**
 * A small site whose take-off was worked out by hand (the comments give the sums): two pallet racking runs, a run of
 * shelving, two dock doors, a conveyor and a charging area.
 */
function small(): Layout {
  const l = createLayout({ name: 'Take-off' });
  addElement(l, { type: 'building', id: 'bld', outline: rect(0, 0, 40000, 30000), heightMm: 10000, wallThicknessMm: 250 });
  // A: back to back, 3 bays of 3 EUR pallets short side to the aisle, 4 levels from the floor, 8 m frames.
  addElement(l, {
    type: 'racking_run', id: 'A', name: 'Run A', rackingType: 'selective_pallet', position: [5000, 10000], bays: 3, bayWidthMm: 2700, depthMm: 1100,
    uprightHeightMm: 8000, levels: [0, 1800, 3600, 5400], configuration: 'back_to_back', positionsPerLevel: 3, loadWeightKg: 1000,
    pallet: EUR, palletOrientation: 'short_side_to_aisle',
  });
  // B: single, against the west wall, 2 bays of 2 EUR pallets long side to the aisle (800 deep on 1100 frames), mesh decks.
  addElement(l, {
    type: 'racking_run', id: 'B', name: 'Run B', rackingType: 'selective_pallet', position: [300, 20000], bays: 2, bayWidthMm: 2700, depthMm: 1100,
    uprightHeightMm: 6000, levels: [0, 1800, 3600], configuration: 'single', positionsPerLevel: 2, loadWeightKg: 1000,
    pallet: EUR, palletOrientation: 'long_side_to_aisle', accessories: { decking: 'mesh' },
  });
  // C: shelving, 5 bays of 6 shelves.
  addElement(l, { type: 'racking_run', id: 'C', name: 'Shelving', rackingType: 'shelving', position: [20000, 5000], bays: 5 });
  addElement(l, { type: 'door', id: 'd1', buildingId: 'bld', edge: 0, offsetMm: 26000, doorType: 'dock' });
  addElement(l, { type: 'door', id: 'd2', buildingId: 'bld', edge: 0, offsetMm: 30000, doorType: 'dock' });
  addElement(l, { type: 'conveyor', id: 'cv', conveyorType: 'roller', points: [[20000, 15000], [30000, 15000], [30000, 20000]], widthMm: 600 });
  addElement(l, { type: 'area', id: 'chg', areaType: 'mhe_charging', polygon: rect(32000, 20000, 38000, 26000), chargers: 4 });
  return l;
}

const find = (lines: BomLine[], item: string, spec?: string) => lines.filter((l) => l.item === item && (spec === undefined || l.spec === spec));
const qty = (lines: BomLine[], item: string, spec?: string) => find(lines, item, spec).reduce((s, l) => s + l.quantity, 0);

describe('bill of materials, checked by hand against a small site', () => {
  const l = small();
  const { lines, notes } = billOfMaterials(l);

  it('is a valid layout to start with', () => {
    expect(validateSchema(l)).toEqual([]);
  });

  it('counts upright frames by height and depth: a frame at each end of each bay, on each row', () => {
    // A: (3 bays + 1) x 2 rows = 8 frames, 8000 high. B: (2 + 1) x 1 = 3 frames, 6000 high.
    expect(qty(lines, 'Upright frame', '8000 mm high, 1100 mm deep')).toBe(8);
    expect(qty(lines, 'Upright frame', '6000 mm high, 1100 mm deep')).toBe(3);
  });

  it('counts beam pairs by clear length and the load on a level', () => {
    // A: 3 bays x 3 levels above the floor x 2 rows = 18, each level 3 pallets of 1000 kg.
    expect(qty(lines, 'Beam pair', '2600 mm clear, for 3,000 kg a level')).toBe(18);
    // B: 2 bays x 2 levels above the floor = 4, each level 2 pallets.
    expect(qty(lines, 'Beam pair', '2600 mm clear, for 2,000 kg a level')).toBe(4);
  });

  it('adds decking and pallet supports only where the run needs them', () => {
    // B: one mesh panel per position: 2 positions x 2 bays x 2 levels = 8.
    expect(qty(lines, 'Mesh decking panel')).toBe(8);
    // B's pallets are 800 deep on 1100 frames, so two supports per position: 2 x 2 x 2 x 2 = 16. A's are 1200 deep: none.
    expect(find(lines, 'Pallet support').map((x) => x.elementIds)).toEqual([['B']]);
    expect(qty(lines, 'Pallet support')).toBe(16);
    expect(needsPalletSupports(l.elements.find((e) => e.id === 'A') as RackingRun)).toBe(false);
  });

  it('counts row spacers, end barriers and upright guards', () => {
    // A: 4 frame lines x 3 spacers (8 m / 3 m, rounded up) = 12, as long as the 300 mm flue.
    expect(qty(lines, 'Row spacer', '300 mm long')).toBe(12);
    // A: both ends open, 2500 mm (1100 + 300 + 1100). B: its west end is against the building wall, so one.
    expect(qty(lines, 'End-of-aisle barrier', '2500 mm long')).toBe(2);
    expect(qty(lines, 'End-of-aisle barrier', '1100 mm long')).toBe(1);
    // A: 4 uprights x 2 faces = 8. B: 3 x 1 = 3. Shelving has none.
    expect(qty(lines, 'Upright guard')).toBe(11);
    expect(find(lines, 'Upright guard').flatMap((x) => x.elementIds)).not.toContain('C');
  });

  it('counts shelving as starter and add-on bays, and its shelves', () => {
    // 5 bays: 1 starter and 4 add-ons; 5 bays x 6 shelves = 30, each 900 clear by 500 deep.
    expect(qty(lines, 'Shelving starter bay')).toBe(1);
    expect(qty(lines, 'Shelving add-on bay')).toBe(4);
    expect(qty(lines, 'Shelf', '900 mm by 500 mm')).toBe(30);
  });

  it('counts doors, levellers and shelters, conveyors by length and chargers', () => {
    expect(qty(lines, 'Dock door', '3000 mm wide, 3000 mm high')).toBe(2);
    expect(qty(lines, 'Dock leveller')).toBe(2);
    expect(qty(lines, 'Dock shelter or seal')).toBe(2);
    // 10 m east and 5 m north.
    expect(find(lines, 'Roller conveyor')).toEqual([expect.objectContaining({ quantity: 15, unit: 'm', spec: '600 mm wide' })]);
    expect(qty(lines, 'Battery charger')).toBe(4);
  });

  it('says what it doesn\'t count', () => {
    expect(notes.join(' ')).toMatch(/Not counted/);
  });

  it('writes CSV with a header and quotes fields with commas', () => {
    const csv = bomCsv(l);
    const rows = csv.trim().split('\r\n');
    expect(rows[0]).toBe('Group,Item,Specification,Quantity,Unit,From,Note,Sources,Part number');
    expect(rows).toContain('Racking,Upright frame,"8000 mm high, 1100 mm deep",8,each,Run A,,,');
    // A line counted with figures from somewhere names them, and says which aren't confirmed.
    expect(rows.find((r) => r.startsWith('Racking,Shim'))).toMatch(/Planning allowance.*\[not confirmed\].*BITO shims.*shop\.bito\.com/);
    expect(rows.length).toBe(lines.length + 1);
  });
});

describe('what holds the racking down and together', () => {
  it('counts base plates, anchors, beam locks and load notices', () => {
    const { lines } = billOfMaterials(small());
    // A: 4 frame lines on 2 rows, two uprights a frame: 16 plates. B: 3 frame lines on 1 row: 6. Shelving has feet.
    expect(qty(lines, 'Base plate', 'for a 8000 mm upright')).toBe(16);
    expect(qty(lines, 'Base plate', 'for a 6000 mm upright')).toBe(6);
    // Two a plate.
    expect(qty(lines, 'Floor anchor')).toBe(44);
    // Four to a beam pair. A: 3 bays, 3 beam levels, 2 rows: 18 pairs. B: 2 bays, 2 levels: 4 pairs.
    expect(qty(lines, 'Beam lock')).toBe(88);
    // One on each row's front of A and B; none on the shelving.
    expect(qty(lines, 'Load notice')).toBe(3);
  });

  it('counts anchors as set, or none', () => {
    const l = small();
    (l.elements.find((e) => e.id === 'A') as RackingRun).accessories = { anchorsPerBasePlate: 1, loadNotices: false };
    (l.elements.find((e) => e.id === 'B') as RackingRun).accessories = { decking: 'mesh', anchorsPerBasePlate: 0 };
    const { lines } = billOfMaterials(l);
    expect(qty(lines, 'Floor anchor')).toBe(16);
    expect(qty(lines, 'Load notice')).toBe(1);
    expect(validateSchema(l)).toEqual([]);
  });

  it('counts lane racking\'s uprights and tie beam locks', () => {
    const l = createLayout({ name: 'Drive-in' });
    // 2 bays, 2400 deep: posts front, back and one between (ceil(2400 / 2500) + 1 = 2 a lane line), 3 lane lines.
    addElement(l, { type: 'racking_run', id: 'DI', rackingType: 'drive_in', position: [0, 0], bays: 2, depthMm: 2400, levels: [0, 1800, 3600], configuration: 'single', uprightHeightMm: 6000 });
    const { lines } = billOfMaterials(l);
    expect(qty(lines, 'Base plate')).toBe(6);
    // Tie beams front and back of each bay (4), back beams on each raised level of each bay (4): 8 beams, two ends each.
    expect(qty(lines, 'Beam lock')).toBe(16);
  });
});

describe('bracing and shims', () => {
  it('allows shims for each base plate, as set, with their sources', () => {
    const l = small();
    // 16 plates on A and 6 on B, two shims each; shelving has feet, not base plates.
    expect(qty(billOfMaterials(l).lines, 'Shim (packing plate)')).toBe(44);
    (l.elements.find((e) => e.id === 'A') as RackingRun).accessories = { shimsPerBasePlate: 3 };
    (l.elements.find((e) => e.id === 'B') as RackingRun).accessories = { shimsPerBasePlate: 0 };
    const { lines } = billOfMaterials(l);
    expect(qty(lines, 'Shim (packing plate)')).toBe(48);
    const shim = find(lines, 'Shim (packing plate)')[0];
    expect(shim.spec).toBe('1.5 mm, for a base plate');
    expect(shim.sources?.some((s) => s.confirmed && /10 mm/.test(s.title))).toBe(true);
    expect(shim.sources?.some((s) => !s.confirmed && /Planning allowance/.test(s.title))).toBe(true);
    expect(validateSchema(l)).toEqual([]);
  });

  it('braces drive-in racking down the aisle by default: spine bracing at the back and plan bracing on top, a bay in five', () => {
    const l = createLayout();
    addElement(l, { type: 'racking_run', id: 'di', rackingType: 'drive_in', position: [0, 0], bays: 12, bayWidthMm: 1500, depthMm: 6000, uprightHeightMm: 7000, levels: [0, 1800, 3600, 5400] });
    // Drive-through is open at the back: plan bracing only.
    addElement(l, { type: 'racking_run', id: 'dt', rackingType: 'drive_through', position: [0, 20000], bays: 4, bayWidthMm: 1600, depthMm: 6000, uprightHeightMm: 7000, levels: [0, 1800] });
    // Selective racking isn't braced unless asked; this one is, back to back.
    addElement(l, { type: 'racking_run', id: 'sp', rackingType: 'selective_pallet', position: [0, 40000], bays: 6, bayWidthMm: 2700, uprightHeightMm: 8000, configuration: 'back_to_back', accessories: { downAisleBracing: true } });
    addElement(l, { type: 'racking_run', id: 'plain', rackingType: 'selective_pallet', position: [0, 60000], bays: 6 });
    const { lines, notes } = billOfMaterials(l);
    const of = (item: string, id: string) => lines.filter((x) => x.item === item && x.elementIds.includes(id)).reduce((s, x) => s + x.quantity, 0);
    // 12 bays: ceil(12 / 5) = 3 braced bays on its one row.
    expect(of('Spine bracing set', 'di')).toBe(3);
    expect(of('Plan bracing set', 'di')).toBe(3);
    expect(of('Spine bracing set', 'dt')).toBe(0);
    expect(of('Plan bracing set', 'dt')).toBe(1);
    // 6 bays on each of two rows: 2 a row.
    expect(of('Spine bracing set', 'sp')).toBe(4);
    expect(of('Plan bracing set', 'plain')).toBe(0);
    expect(find(lines, 'Spine bracing set')[0].spec).toBe('for a bay 1500 mm wide, 7000 mm high, at the back');
    expect(find(lines, 'Spine bracing set')[0].sources?.map((s) => s.confirmed)).toEqual([false, true, true]);
    expect(notes.join(' ')).toMatch(/one braced bay in every five bays/);
    expect(notes.join(' ')).not.toMatch(/Not counted: bracing/);
  });
});

describe('racking accessories', () => {
  it('fills in each default and takes an override', () => {
    const l = small();
    const a = l.elements.find((e) => e.id === 'A') as RackingRun;
    expect(rackAccessories(a)).toEqual({ decking: 'none', palletSupports: false, rowSpacers: true, endProtection: true, uprightGuards: true, anchorsPerBasePlate: 2, loadNotices: true, shimsPerBasePlate: 2, downAisleBracing: false, framesInParts: false });
    a.accessories = { endProtection: false, uprightGuards: false, rowSpacers: false };
    const { lines } = billOfMaterials(l);
    expect(find(lines, 'Row spacer')).toEqual([]);
    expect(qty(lines, 'Upright guard')).toBe(3);
    expect(validateSchema(l)).toEqual([]);
  });

  it('lists the uprights and bracing members of frames bought in parts instead of the frames', () => {
    const l = small();
    const a = l.elements.find((e) => e.id === 'A') as RackingRun;
    a.accessories = { framesInParts: true };
    const { lines, notes } = billOfMaterials(l);
    // A: 8 frames (4 frame lines x 2 rows), now in parts. B keeps its 3 frames.
    expect(qty(lines, 'Upright frame', '8000 mm high, 1100 mm deep')).toBe(0);
    expect(qty(lines, 'Upright frame', '6000 mm high, 1100 mm deep')).toBe(3);
    // Two uprights a frame: 16.
    expect(qty(lines, 'Upright (frame column)', '8000 mm high')).toBe(16);
    // A horizontal at the foot and the head of each frame: 16.
    expect(qty(lines, 'Frame horizontal brace', 'for a 1100 mm deep frame')).toBe(16);
    // Panels about as high as the frame is deep: ceil(8000 / 1100) = 8 panels of 1000 mm, a diagonal each, so 64;
    // each diagonal about sqrt(1000² + 1100²) = 1487 mm long.
    const diagonal = find(lines, 'Frame diagonal brace')[0];
    expect(diagonal.quantity).toBe(64);
    expect(diagonal.spec).toBe('for a 1100 mm deep frame, 1000 mm panels, about 1487 mm long');
    expect(diagonal.sources?.some((s) => !s.confirmed)).toBe(true);
    expect(diagonal.sources?.some((s) => s.confirmed && s.url)).toBe(true);
    // Base plates are still one an upright.
    expect(qty(lines, 'Base plate', 'for a 8000 mm upright')).toBe(16);
    expect(notes.join(' ')).toMatch(/frames bought in parts braced in panels/);
    expect(validateSchema(l)).toEqual([]);
  });

  it('counts two bumpers a dock door with a dock height, unless it says it has none', () => {
    const l = small();
    const before = billOfMaterials(l).lines;
    const docks = l.elements.filter((e) => e.type === 'door' && e.doorType === 'dock' && (e.sillHeightMm ?? 0) > 0).length;
    expect(docks).toBe(2);
    expect(qty(before, 'Dock bumper', '250 mm wide, 500 mm high, 102 mm deep')).toBe(4);
    expect(find(before, 'Dock bumper')[0].sources?.map((s) => s.confirmed)).toEqual([true, false]);
    (l.elements.find((e) => e.id === 'd1') as Door).bumpers = false;
    expect(qty(billOfMaterials(l).lines, 'Dock bumper')).toBe(2);
  });

  it('calls an end closed against another run or a wall', () => {
    const l = small();
    addElement(l, { type: 'racking_run', id: 'D', rackingType: 'selective_pallet', position: [5000 + 8100 + 100, 10000], bays: 2, configuration: 'back_to_back' });
    expect(openEnds(l, l.elements.find((e) => e.id === 'A') as RackingRun)).toEqual({ left: true, right: false });
    addElement(l, { type: 'wall', id: 'w', start: [4800, 5000], end: [4800, 15000], thicknessMm: 200 });
    expect(openEnds(l, l.elements.find((e) => e.id === 'A') as RackingRun)).toEqual({ left: false, right: false });
  });
});

describe('other racking types', () => {
  const lib = loadLibrary('components');

  it('counts lanes for drive-in racking: uprights, rails, tie and back beams', () => {
    const l = createLayout();
    addElement(l, { type: 'racking_run', id: 'di', rackingType: 'drive_in', position: [0, 0], bays: 4, bayWidthMm: 1500, depthMm: 6000, uprightHeightMm: 7000, levels: [0, 1800, 3600, 5400], positionsPerLevel: 1, palletsDeep: 5, loadWeightKg: 1000 });
    const { lines } = billOfMaterials(l);
    // 5 lane lines x (ceil(6000 / 2500) + 1 = 4) uprights.
    expect(qty(lines, 'Upright for drive-in racking')).toBe(20);
    // 2 rails x 4 lanes x 3 levels above the floor.
    expect(qty(lines, 'Pallet rail')).toBe(24);
    expect(qty(lines, 'Top tie beam')).toBe(8);
    expect(qty(lines, 'Back beam')).toBe(12);
    // Only the entry face is worked: 5 guards.
    expect(qty(lines, 'Upright guard')).toBe(5);
  });

  it('counts push-back carts, pallet flow lanes and a mobile base', () => {
    const l = createLayout();
    addElement(l, { type: 'racking_run', rackingType: 'push_back', position: [0, 0], bays: 2, positionsPerLevel: 1, palletsDeep: 3 });
    addElement(l, { type: 'racking_run', rackingType: 'pallet_flow', position: [0, 20000], bays: 2 });
    addElement(l, { type: 'racking_run', rackingType: 'mobile', position: [0, 40000], bays: 4, configuration: 'back_to_back' });
    const { lines } = billOfMaterials(l);
    // 2 lanes x 4 levels.
    expect(find(lines, 'Push-back cart set')).toEqual([expect.objectContaining({ quantity: 8, spec: '2 carts, 3700 mm deep lane' })]);
    // 2 lanes x 3 levels.
    expect(qty(lines, 'Pallet flow roller lane')).toBe(6);
    expect(qty(lines, 'Mobile base')).toBe(1);
    // A mobile run's first level is on its base: 3 beam levels x 4 bays x 2 rows.
    expect(qty(lines, 'Beam pair', '2700 mm clear, for 3,000 kg a level')).toBe(24);
  });

  it('counts very narrow aisle guide rails along each face, and no upright guards', () => {
    const l = createLayout();
    addElement(l, { type: 'racking_run', rackingType: 'very_narrow_aisle', position: [0, 0], bays: 10, configuration: 'back_to_back' });
    const { lines } = billOfMaterials(l);
    expect(find(lines, 'Guide rail')).toEqual([expect.objectContaining({ quantity: 54, unit: 'm' })]);
    expect(qty(lines, 'Upright guard')).toBe(0);
  });

  it('counts sorters, chutes and pick-to-light modules', () => {
    const l = createLayout();
    addElement(l, { type: 'conveyor', componentId: 'conveyor.sorter-sliding-shoe.global', points: [[0, 0], [30000, 0]] }, lib);
    addElement(l, { type: 'racking_run', rackingType: 'carton_flow', position: [0, 10000], bays: 2, pickToLightComponentId: 'picking.pick-to-light.global' }, lib);
    const { lines } = billOfMaterials(l);
    const sorter = find(lines, 'Sliding shoe sorter')[0];
    const chutes = qty(lines, 'Sort chute or spur');
    expect(sorter.spec).toContain(`${chutes} destinations`);
    expect(chutes).toBeGreaterThan(0);
    // Carton flow: 6 lanes x 4 levels x 2 bays lit.
    expect(qty(lines, 'Pick-to-light module')).toBe(48);
    expect(qty(lines, 'Carton flow bed')).toBe(8);
  });

  it('takes off a generated site without throwing, with every line counted from an element', () => {
    const g = generateSite(SITE_PRESETS.find((p) => p.id === 'small-cold-chain-dc')!.brief, lib);
    const { lines } = billOfMaterials(g.layout);
    expect(lines.length).toBeGreaterThan(5);
    const ids = new Set(g.layout.elements.map((e) => e.id));
    for (const line of lines) {
      expect(line.quantity).toBeGreaterThan(0);
      for (const id of line.elementIds) expect(ids.has(id)).toBe(true);
    }
  });
});
