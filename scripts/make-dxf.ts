/**
 * Writes the small DXF files in samples/dxf/, made for FinnDraw's tests and for trying the import:
 *
 * - small-warehouse.dxf: millimetres ($INSUNITS 4). A 48 by 30 m building drawn as the two faces of
 *   its walls on A-WALL, a partition, a column block inserted as a 4 by 3 array on S-COLS, door
 *   swings (arcs), a room name, a dimension and the title block on a layer that's switched off.
 * - yard-in-metres.dxf: no units in the header, drawn in metres. An old style POLYLINE with a bulge,
 *   an ellipse, a spline, MTEXT, and dimensions whose figures are in millimetres.
 * - store-in-feet.dxf: feet ($INSUNITS 2), with a mirrored arc (extrusion pointing down) and a
 *   nested block.
 *
 * `npm run sample` writes them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

type G = [number, string | number];

class Dxf {
  private header: G[] = [];
  private layers: { name: string; colour: number }[] = [];
  private blocks: G[] = [];
  private ents: G[] = [];

  constructor(units?: number, measurement?: number) {
    this.header.push([9, '$ACADVER'], [1, 'AC1015']);
    if (units !== undefined) this.header.push([9, '$INSUNITS'], [70, units]);
    if (measurement !== undefined) this.header.push([9, '$MEASUREMENT'], [70, measurement]);
  }

  layer(name: string, colour = 7) { this.layers.push({ name, colour }); return this; }

  block(name: string, base: [number, number], body: (d: Dxf) => void) {
    const inner = new Dxf();
    body(inner);
    this.blocks.push([0, 'BLOCK'], [8, '0'], [2, name], [70, 0], [10, base[0]], [20, base[1]], [30, 0], [3, name], ...inner.ents, [0, 'ENDBLK'], [8, '0']);
    return this;
  }

  line(layer: string, a: [number, number], b: [number, number]) {
    this.ents.push([0, 'LINE'], [8, layer], [10, a[0]], [20, a[1]], [30, 0], [11, b[0]], [21, b[1]], [31, 0]);
    return this;
  }

  lwpolyline(layer: string, pts: [number, number][], closed: boolean, bulges: number[] = []) {
    this.ents.push([0, 'LWPOLYLINE'], [8, layer], [90, pts.length], [70, closed ? 1 : 0]);
    pts.forEach((p, i) => {
      this.ents.push([10, p[0]], [20, p[1]]);
      if (bulges[i]) this.ents.push([42, bulges[i]]);
    });
    return this;
  }

  polyline(layer: string, pts: [number, number][], closed: boolean, bulges: number[] = []) {
    this.ents.push([0, 'POLYLINE'], [8, layer], [66, 1], [10, 0], [20, 0], [30, 0], [70, closed ? 1 : 0]);
    pts.forEach((p, i) => {
      this.ents.push([0, 'VERTEX'], [8, layer], [10, p[0]], [20, p[1]], [30, 0]);
      if (bulges[i]) this.ents.push([42, bulges[i]]);
    });
    this.ents.push([0, 'SEQEND'], [8, layer]);
    return this;
  }

  circle(layer: string, c: [number, number], r: number) {
    this.ents.push([0, 'CIRCLE'], [8, layer], [10, c[0]], [20, c[1]], [30, 0], [40, r]);
    return this;
  }

  arc(layer: string, c: [number, number], r: number, a0: number, a1: number, mirrored = false) {
    this.ents.push([0, 'ARC'], [8, layer], [10, c[0]], [20, c[1]], [30, 0], [40, r], [50, a0], [51, a1]);
    if (mirrored) this.ents.push([210, 0], [220, 0], [230, -1]);
    return this;
  }

  ellipse(layer: string, c: [number, number], major: [number, number], ratio: number) {
    this.ents.push([0, 'ELLIPSE'], [8, layer], [10, c[0]], [20, c[1]], [30, 0], [11, major[0]], [21, major[1]], [31, 0], [40, ratio], [41, 0], [42, Math.PI * 2]);
    return this;
  }

  spline(layer: string, ctrl: [number, number][]) {
    const n = ctrl.length, p = 3;
    const knots = [...Array(p + 1).fill(0), ...Array.from({ length: n - p - 1 }, (_, i) => i + 1), ...Array(p + 1).fill(n - p)];
    this.ents.push([0, 'SPLINE'], [8, layer], [70, 8], [71, p], [72, knots.length], [73, n], [74, 0]);
    for (const k of knots) this.ents.push([40, k]);
    for (const c of ctrl) this.ents.push([10, c[0]], [20, c[1]], [30, 0]);
    return this;
  }

  text(layer: string, at: [number, number], h: number, s: string, rot = 0) {
    this.ents.push([0, 'TEXT'], [8, layer], [10, at[0]], [20, at[1]], [30, 0], [40, h], [1, s], [50, rot]);
    return this;
  }

  mtext(layer: string, at: [number, number], h: number, s: string) {
    this.ents.push([0, 'MTEXT'], [8, layer], [10, at[0]], [20, at[1]], [30, 0], [40, h], [71, 7], [1, s]);
    return this;
  }

  insert(layer: string, name: string, at: [number, number], o: { rot?: number; sx?: number; sy?: number; cols?: number; rows?: number; dx?: number; dy?: number } = {}) {
    this.ents.push([0, 'INSERT'], [8, layer], [2, name], [10, at[0]], [20, at[1]], [30, 0], [41, o.sx ?? 1], [42, o.sy ?? 1], [50, o.rot ?? 0]);
    if (o.cols) this.ents.push([70, o.cols], [44, o.dx ?? 0]);
    if (o.rows) this.ents.push([71, o.rows], [45, o.dy ?? 0]);
    return this;
  }

  /** An aligned dimension between a and b, with its picture left out (FinnDraw reads it for the scale). */
  dimension(layer: string, a: [number, number], b: [number, number], text?: string) {
    const m = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.ents.push([0, 'DIMENSION'], [8, layer], [2, '*D0'], [10, b[0]], [20, b[1] + 1], [30, 0], [70, 1], [1, text ?? '<>'], [13, a[0]], [23, a[1]], [33, 0], [14, b[0]], [24, b[1]], [34, 0], [42, m]);
    return this;
  }

  paperSpaceLine(layer: string, a: [number, number], b: [number, number]) {
    this.ents.push([0, 'LINE'], [8, layer], [67, 1], [10, a[0]], [20, a[1]], [30, 0], [11, b[0]], [21, b[1]], [31, 0]);
    return this;
  }

  hatch(layer: string) {
    this.ents.push([0, 'HATCH'], [8, layer], [2, 'SOLID'], [70, 1]);
    return this;
  }

  toString(): string {
    const out: G[] = [];
    out.push([0, 'SECTION'], [2, 'HEADER'], ...this.header, [0, 'ENDSEC']);
    out.push([0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'], [70, this.layers.length]);
    for (const l of this.layers) out.push([0, 'LAYER'], [2, l.name], [70, 0], [62, l.colour], [6, 'CONTINUOUS']);
    out.push([0, 'ENDTAB'], [0, 'ENDSEC']);
    out.push([0, 'SECTION'], [2, 'BLOCKS'], ...this.blocks, [0, 'ENDSEC']);
    out.push([0, 'SECTION'], [2, 'ENTITIES'], ...this.ents, [0, 'ENDSEC'], [0, 'EOF']);
    return out.map(([c, v]) => `${String(c).padStart(3)}\r\n${typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6) : v}`).join('\r\n') + '\r\n';
  }
}

export function smallWarehouse(): string {
  const d = new Dxf(4, 1)
    .layer('A-WALL').layer('A-WALL-PART').layer('S-COLS', 3).layer('A-DOOR', 2).layer('A-TEXT').layer('A-DIMS').layer('TITLE', -7)
    .block('COL400', [0, 0], (b) => b.lwpolyline('0', [[-200, -200], [200, -200], [200, 200], [-200, 200]], true).line('0', [-200, -200], [200, 200]));
  // The building's two wall faces, 250 mm apart.
  d.lwpolyline('A-WALL', [[0, 0], [48000, 0], [48000, 30000], [0, 30000]], true);
  d.lwpolyline('A-WALL', [[250, 250], [47750, 250], [47750, 29750], [250, 29750]], true);
  // A partition 150 thick across the north end, drawn as two lines.
  d.line('A-WALL-PART', [250, 22000], [30000, 22000]).line('A-WALL-PART', [250, 22150], [30000, 22150]);
  // Columns on a 12 by 10 m grid inside.
  d.insert('S-COLS', 'COL400', [12000, 10000], { cols: 3, dx: 12000, rows: 2, dy: 10000 });
  // A personnel door swing in the partition.
  d.arc('A-DOOR', [20000, 22150], 1000, 0, 90).line('A-DOOR', [20000, 22150], [20000, 23150]);
  d.text('A-TEXT', [10000, 26000], 500, 'OFFICES').text('A-TEXT', [24000, 11000], 500, 'WAREHOUSE');
  d.dimension('A-DIMS', [0, -2000], [48000, -2000]).dimension('A-DIMS', [-2000, 0], [-2000, 30000], '30000');
  d.lwpolyline('TITLE', [[-5000, -8000], [53000, -8000], [53000, 35000], [-5000, 35000]], true);
  d.paperSpaceLine('A-WALL', [0, 0], [420, 297]);
  d.hatch('A-WALL');
  return d.toString();
}

export function yardInMetres(): string {
  const d = new Dxf(undefined, 1).layer('YARD').layer('KERBS').layer('NOTES').layer('DIMS');
  // The yard edge with a rounded corner (a bulge of tan 22.5° is a quarter circle).
  d.polyline('YARD', [[0, 0], [80, 0], [80, 40], [70, 50], [0, 50]], true, [0, 0, Math.tan(Math.PI / 8), 0, 0]);
  d.ellipse('KERBS', [40, 25], [8, 0], 0.5);
  d.spline('KERBS', [[10, 10], [15, 20], [25, 5], [30, 15]]);
  d.mtext('NOTES', [5, 45], 1.2, '{\\fArial|b0;YARD}\\PGATE IN');
  // Figures in millimetres on a drawing in metres.
  d.dimension('DIMS', [0, -3], [80, -3], '80000').dimension('DIMS', [-3, 0], [-3, 50], '50000');
  return d.toString();
}

export function storeInFeet(): string {
  const d = new Dxf(2, 0).layer('WALLS').layer('FIXTURES');
  d.block('SHELF', [0, 0], (b) => b.lwpolyline('0', [[0, 0], [4, 0], [4, 1.5], [0, 1.5]], true));
  d.block('BAY', [0, 0], (b) => b.insert('0', 'SHELF', [0, 0]).insert('0', 'SHELF', [4, 0]));
  d.lwpolyline('WALLS', [[0, 0], [100, 0], [100, 60], [0, 60]], true);
  d.arc('WALLS', [10, 0], 3, 0, 90, true);
  d.insert('FIXTURES', 'BAY', [20, 20], { rot: 90 });
  return d.toString();
}

/** Write the three files into samples/dxf (paths relative to the repo, where npm runs). */
export function writeDxfSamples() {
  mkdirSync('samples/dxf', { recursive: true });
  writeFileSync('samples/dxf/small-warehouse.dxf', smallWarehouse());
  writeFileSync('samples/dxf/yard-in-metres.dxf', yardInMetres());
  writeFileSync('samples/dxf/store-in-feet.dxf', storeInFeet());
  console.log('samples/dxf: wrote three DXF files');
}
