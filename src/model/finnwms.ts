/**
 * The round trip with FinnWMS, by files only: what to hand FinnWMS (its export and the layout
 * without pictures or readings) and whether FinnWMS will take them, and reading back a layout
 * FinnWMS stored. FinnDraw never calls FinnWMS's API; the person downloads and uploads the files.
 *
 * FinnWMS's limits are from its layout import (WMS-FAC-15, `LayoutRequests.cs` in the logistics
 * repo): a layout of at most 5 MB, a request of at most 25 MiB, and up to 50,000 bins.
 */
import type { WmsExport } from './derive';
import { layoutText, layoutWithoutExtras } from './serialise';
import { BIN_TYPES, type Layout, TEMPERATURE_ZONES, WMS_ZONE_TYPES } from './types';

/** The most a layout FinnWMS keeps can be, in characters of JSON. */
export const FINNWMS_LAYOUT_MAX = 5 * 1024 * 1024;
/** The most FinnWMS's upload takes in one request: the export and the layout together. */
export const FINNWMS_BODY_MAX = 25 * 1024 * 1024;
/** The most bins FinnWMS imports from one design. */
export const FINNWMS_BINS_MAX = 50000;
/** The most zones, aisles and docks FinnWMS imports from one design (`FinnDrawExport` in the logistics repo). */
export const FINNWMS_ZONES_MAX = 1000;
export const FINNWMS_AISLES_MAX = 5000;
export const FINNWMS_DOCKS_MAX = 1000;
/** The most yard slots FinnWMS imports from one design, as yard locations. */
export const FINNWMS_YARD_SLOTS_MAX = 5000;
/** The longest zone, aisle or yard code FinnWMS keeps, and the longest type it keeps for a shelter, restraint, light or sorter. */
export const FINNWMS_CODE_MAX = 40;

/** What FinnWMS keeps about the design it applied, beside the layout. */
export interface FinnWmsApplied {
  importId?: string;
  version?: number;
  layoutId?: string;
  layoutName?: string;
  appliedAt?: string | null;
  appliedBy?: string | null;
}

export type LayoutFile =
  | { ok: true; layout: unknown; from: 'file' }
  | { ok: true; layout: unknown; from: 'finnwms'; applied: FinnWmsApplied }
  | { ok: false; error: string };

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Read an opened file: a FinnDraw layout as it is, or what FinnWMS's
 * `GET /api/v1/facilities/:id/layout` answers (`{ data: { importId, version, layoutId, layoutName,
 * appliedAt, appliedBy, layout } }`), saved to a file. Doesn't check the layout itself; the editor
 * does that when it loads it.
 */
export function readLayoutFile(data: unknown): LayoutFile {
  if (!isObject(data)) return { ok: false, error: 'That isn\'t a FinnDraw layout or a layout from FinnWMS' };
  if (data.format === 'finndraw.layout') return { ok: true, layout: data, from: 'file' };
  if (data.format === 'finndraw.wms-export') {
    return { ok: false, error: 'That\'s FinnDraw\'s export for FinnWMS (zones, aisles and bins), which can\'t be drawn from. Open the layout instead' };
  }
  // FinnWMS's answer, whole ({ data: {...} }) or just its data.
  const body = isObject(data.data) ? data.data : data;
  if ('layout' in body && ('importId' in body || 'layoutId' in body || 'version' in body)) {
    const { layout, ...rest } = body;
    const applied: FinnWmsApplied = {
      importId: typeof rest.importId === 'string' ? rest.importId : undefined,
      version: typeof rest.version === 'number' ? rest.version : undefined,
      layoutId: typeof rest.layoutId === 'string' ? rest.layoutId : undefined,
      layoutName: typeof rest.layoutName === 'string' ? rest.layoutName : undefined,
      appliedAt: typeof rest.appliedAt === 'string' ? rest.appliedAt : null,
      appliedBy: typeof rest.appliedBy === 'string' ? rest.appliedBy : null,
    };
    if (!isObject(layout)) {
      return { ok: false, error: `FinnWMS has version ${applied.version ?? '?'} of ${applied.layoutName ?? 'this design'} without its layout: it was set up from the export alone. Open your own file of the design instead` };
    }
    if (layout.format !== 'finndraw.layout') return { ok: false, error: 'The layout FinnWMS sent isn\'t a FinnDraw layout' };
    return { ok: true, layout, from: 'finnwms', applied };
  }
  if (typeof data.error === 'string') return { ok: false, error: `That's an error from FinnWMS: ${data.error}` };
  return { ok: false, error: 'That isn\'t a FinnDraw layout or a layout from FinnWMS' };
}

/** A file name for a layout read back from FinnWMS. */
export function finnWmsFileName(name: string, version?: number) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'layout';
  return `${slug}${version ? `.finnwms-v${version}` : '.finnwms'}.finndraw.json`;
}

export interface FinnWmsReadiness {
  bins: number;
  /** The layout for FinnWMS (without pictures or readings) as FinnDraw writes it, in characters. */
  layoutBytes: number;
  /** The export as FinnDraw writes it, and as FinnWMS's screen sends it (without spaces). */
  exportBytes: number;
  exportCompactBytes: number;
  /** The export's own warnings: things FinnWMS would refuse or that need a look. */
  warnings: string[];
  /** Reasons FinnWMS won't take it as it is. */
  problems: string[];
  /** Things FinnWMS takes but handles in a way worth knowing before the import. */
  notes: string[];
  /** What's left out of the layout for FinnWMS. */
  leftOut: { pictures: number; drawings: number; readings: number };
}

/** Whether FinnWMS will take this design: its size and bins against FinnWMS's limits. */
export function finnWmsReadiness(layout: Layout, wms: WmsExport): FinnWmsReadiness {
  const lean = layoutWithoutExtras(layout);
  const leanText = layoutText(lean);
  const layoutBytes = leanText.length;
  const exportBytes = `${JSON.stringify(wms, null, 2)}\n`.length;
  const exportCompactBytes = JSON.stringify(wms).length;
  const mb = (b: number) => `${(b / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 })} MB`;
  const problems: string[] = [];
  if (wms.bins.length > FINNWMS_BINS_MAX) problems.push(`${wms.bins.length.toLocaleString('en-GB')} bins, more than the ${FINNWMS_BINS_MAX.toLocaleString('en-GB')} FinnWMS imports from one design`);
  if (layoutBytes > FINNWMS_LAYOUT_MAX) problems.push(`The layout for FinnWMS is ${mb(layoutBytes)}, over the ${mb(FINNWMS_LAYOUT_MAX)} FinnWMS keeps: upload the export without it (FinnWMS sets up the site, but can't draw it)`);
  if (exportCompactBytes + Math.min(layoutBytes, FINNWMS_LAYOUT_MAX) > FINNWMS_BODY_MAX) problems.push(`The export and layout together are over the ${mb(FINNWMS_BODY_MAX)} FinnWMS takes in one upload`);
  problems.push(...finnWmsRefusals(wms, lean));
  if (!problems.includes(NUL_PROBLEM) && leanText.includes('\\u0000')) problems.push(NUL_PROBLEM);
  return {
    bins: wms.bins.length,
    layoutBytes,
    exportBytes,
    exportCompactBytes,
    warnings: wms.warnings,
    problems,
    notes: finnWmsNotes(wms),
    leftOut: {
      pictures: layout.elements.filter((e) => e.type === 'underlay').length + (layout.titleBlock?.logo ? 1 : 0),
      drawings: layout.elements.filter((e) => e.type === 'cad_underlay').length,
      readings: layout.elements.filter((e) => e.type === 'mapping_study' && e.results).length,
    },
  };
}

/** Problems gathered by kind, so 40,000 bins with the same fault make one line with a count and a few examples. */
class Refusals {
  private kinds = new Map<string, { n: number; examples: string[]; say: (n: number, examples: string[]) => string }>();

  add(kind: string, example: string, say: (n: number, examples: string[]) => string) {
    const k = this.kinds.get(kind) ?? { n: 0, examples: [], say };
    k.n++;
    if (k.examples.length < 3) k.examples.push(example);
    this.kinds.set(kind, k);
  }

  list() {
    return [...this.kinds.values()].map((k) => k.say(k.n, k.examples));
  }
}

const NUL_PROBLEM = 'A name or note has the character U+0000 in it, which FinnWMS can\'t keep';
const some = (n: number, examples: string[]) => `${examples.join(', ')}${n > examples.length ? ` and ${(n - examples.length).toLocaleString('en-GB')} more` : ''}`;
const ZONE_TYPE_SET = new Set<string>(WMS_ZONE_TYPES);
const BIN_TYPE_SET = new Set<string>(BIN_TYPES);
const TEMPERATURE_SET = new Set<string>(TEMPERATURE_ZONES);
const DIRECTIONS = new Set(['inbound', 'outbound', 'both']);
const idOk = (id: unknown) => typeof id === 'string' && id.length >= 1 && id.length <= 200;
const positive = (v: number | null | undefined) => v === null || v === undefined || v > 0;
const codeOk = (code: string | undefined) => code === undefined || code.length <= FINNWMS_CODE_MAX;
const typeOk = (type: unknown) => typeof type === 'string' && type.length >= 1 && type.length <= FINNWMS_CODE_MAX;
const sizeOk = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * What FinnWMS's layout import would refuse in this export and layout, checked here so the design is put right in
 * FinnDraw rather than found out at the upload. The rules are FinnWMS's (WMS-FAC-15): `ExportChecks` in
 * `FinnDrawExport.cs`, the zone and bin request checks it reuses (`CreateZoneRequest`, `CreateBinRequest`,
 * `WmsVocabulary`) and `LayoutUpload.Read` in `LayoutRequests.cs`, in the logistics repo. FinnWMS refuses the whole
 * upload for any one of them, so each is a problem, not a warning.
 */
export function finnWmsRefusals(wms: WmsExport, layout?: Layout): string[] {
  const r = new Refusals();
  const problems: string[] = [];
  if (!wms.zones.length) problems.push('No zones: FinnWMS needs at least one, and every bin in one');
  if (wms.zones.length > FINNWMS_ZONES_MAX) problems.push(`${wms.zones.length.toLocaleString('en-GB')} zones, more than the ${FINNWMS_ZONES_MAX.toLocaleString('en-GB')} FinnWMS imports`);
  if (wms.aisles.length > FINNWMS_AISLES_MAX) problems.push(`${wms.aisles.length.toLocaleString('en-GB')} aisles, more than the ${FINNWMS_AISLES_MAX.toLocaleString('en-GB')} FinnWMS imports`);
  if (wms.docks.length > FINNWMS_DOCKS_MAX) problems.push(`${wms.docks.length.toLocaleString('en-GB')} dock doors, more than the ${FINNWMS_DOCKS_MAX.toLocaleString('en-GB')} FinnWMS imports`);
  if (wms.yardSlots.length > FINNWMS_YARD_SLOTS_MAX) problems.push(`${wms.yardSlots.length.toLocaleString('en-GB')} yard slots, more than the ${FINNWMS_YARD_SLOTS_MAX.toLocaleString('en-GB')} FinnWMS imports`);

  const zones = new Map<string, WmsExport['zones'][number]>();
  for (const z of wms.zones) {
    if (!idOk(z.id) || zones.has(z.id)) r.add('zone-id', z.name, (n, e) => `Zones with a missing, too long or repeated id: ${some(n, e)}`);
    zones.set(z.id, z);
    if (z.name.length < 1 || z.name.length > 100) r.add('zone-name', z.name || z.id, (n, e) => `Zone names must be 1 to 100 characters: ${some(n, e)}`);
    if (!ZONE_TYPE_SET.has(z.zoneType)) r.add('zone-type', `${z.name} (${z.zoneType})`, (n, e) => `Zone types FinnWMS doesn't have: ${some(n, e)}`);
    if (z.temperatureZone !== null && !TEMPERATURE_SET.has(z.temperatureZone)) r.add('zone-temp', z.name, (n, e) => `Zones whose temperature isn't ambient, refrigerated or frozen: ${some(n, e)}`);
    if (!positive(z.maxWeightKg) || !positive(z.maxVolumeCbm)) r.add('zone-limit', z.name, (n, e) => `Zones with a weight or volume limit of nothing: ${some(n, e)}`);
    if (!codeOk(z.code)) r.add('zone-code', z.name, (n, e) => `Zone codes must be at most ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
  }

  const aisles = new Map<string, WmsExport['aisles'][number]>();
  for (const a of wms.aisles) {
    if (!idOk(a.id) || aisles.has(a.id)) r.add('aisle-id', a.code, (n, e) => `Aisles with a missing, too long or repeated id: ${some(n, e)}`);
    aisles.set(a.id, a);
    if (a.name.length < 1 || a.name.length > 100) r.add('aisle-name', a.code, (n, e) => `Aisle names must be 1 to 100 characters: ${some(n, e)}`);
    if (!codeOk(a.code)) r.add('aisle-code', a.code.slice(0, 20), (n, e) => `Aisle codes must be at most ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
    if (!a.zoneId || !zones.has(a.zoneId)) r.add('aisle-zone', a.code, (n, e) => `Aisles not in a zone (FinnWMS needs every aisle in one; draw a zone round it or set its zone): ${some(n, e)}`);
  }

  const bins = new Map<string, WmsExport['bins'][number]>();
  const labels = new Set<string>();
  // Past FinnWMS's limit on bins the upload is refused anyway, and the readiness says so.
  const binsChecked = wms.bins.length <= FINNWMS_BINS_MAX;
  for (const b of binsChecked ? wms.bins : []) {
    if (!idOk(b.id) || bins.has(b.id)) r.add('bin-id', b.label, (n, e) => `Bins with a missing, too long or repeated id: ${some(n, e)}`);
    bins.set(b.id, b);
    if (labels.has(b.label)) r.add('bin-label-twice', b.label, (n, e) => `Bin labels used twice (labels are unique in a FinnWMS facility): ${some(n, e)}`);
    labels.add(b.label);
    if (b.label.length < 1 || b.label.length > 50) r.add('bin-label', b.label || b.id, (n, e) => `Bin labels must be 1 to 50 characters: ${some(n, e)}`);
    if (!b.zoneId || !zones.has(b.zoneId)) r.add('bin-zone', b.label, (n, e) => `Bins not in a zone (FinnWMS needs every bin in one): ${some(n, e)}`);
    else if (b.aisleId) {
      const a = aisles.get(b.aisleId);
      if (!a || a.zoneId !== b.zoneId) {
        r.add(`bin-aisle:${b.aisleId}`, b.label, (n, e) => `${n.toLocaleString('en-GB')} bins on aisle ${a?.code ?? b.aisleId} aren't in the aisle's zone (${a?.zoneId ? zones.get(a.zoneId)?.name ?? a.zoneId : 'none'}), and FinnWMS needs a bin's aisle in its own zone: set the aisle's zone, or the run's (${some(n, e)})`);
      }
    }
    if (!BIN_TYPE_SET.has(b.binType)) r.add('bin-type', `${b.label} (${b.binType})`, (n, e) => `Bin types FinnWMS doesn't have: ${some(n, e)}`);
    if (b.temperatureZone !== null && !TEMPERATURE_SET.has(b.temperatureZone)) r.add('bin-temp', b.label, (n, e) => `Bins whose temperature isn't ambient, refrigerated or frozen: ${some(n, e)}`);
    if (!positive(b.maxWeightKg)) r.add('bin-weight', b.label, (n, e) => `Bins with a weight limit of nothing: ${some(n, e)}`);
    if (!positive(b.maxVolumeCbm)) r.add('bin-volume', b.label, (n, e) => `Bins with a volume limit of nothing: ${some(n, e)}`);
    if (b.maxPalletPositions !== null && !(Number.isInteger(b.maxPalletPositions) && b.maxPalletPositions > 0)) r.add('bin-positions', b.label, (n, e) => `Bins whose pallet positions aren't a whole number above nothing: ${some(n, e)}`);
    if (b.level !== null && !Number.isInteger(b.level)) r.add('bin-level', b.label, (n, e) => `Bins whose level isn't a whole number: ${some(n, e)}`);
    if (![...b.position, ...b.size].every(Number.isFinite)) r.add('bin-place', b.label, (n, e) => `Bins without a place in the layout: ${some(n, e)}`);
    if (b.light !== undefined && !typeOk(b.light)) r.add('bin-light', b.label, (n, e) => `Bins whose light type isn't 1 to ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
    const sort = b.sortDestination;
    if (sort && (!idOk(sort.sorterId) || !Number.isInteger(sort.number) || sort.number < 1 || (sort.side !== 'left' && sort.side !== 'right')
      || (sort.sorterType !== undefined && !typeOk(sort.sorterType)))) {
      r.add('bin-sort', b.label, (n, e) => `Sorter destinations without a sorter, a number from 1 and a side: ${some(n, e)}`);
    }
  }

  const dockBins = new Set<string>();
  const docks = new Set<string>();
  for (const d of wms.docks) {
    if (!idOk(d.id) || docks.has(d.id)) r.add('dock-id', d.doorNumber, (n, e) => `Dock doors with a missing, too long or repeated id: ${some(n, e)}`);
    docks.add(d.id);
    if ((binsChecked && bins.get(d.binId)?.binType !== 'dock_door') || dockBins.has(d.binId)) r.add('dock-bin', d.doorNumber, (n, e) => `Dock doors without a dock bin of their own: ${some(n, e)}`);
    dockBins.add(d.binId);
    if (d.doorNumber.length < 1 || d.doorNumber.length > 50) r.add('dock-number', d.doorNumber || d.id, (n, e) => `Door numbers must be 1 to 50 characters: ${some(n, e)}`);
    if (!DIRECTIONS.has(d.direction)) r.add('dock-direction', d.doorNumber, (n, e) => `Dock doors whose direction isn't inbound, outbound or both: ${some(n, e)}`);
    const s = d.dockShelter;
    if (s && (!typeOk(s.shelterType) || !sizeOk(s.projectionMm) || !sizeOk(s.widthMm) || (s.componentId !== undefined && !idOk(s.componentId)))) {
      r.add('dock-shelter', d.doorNumber, (n, e) => `Dock shelters without a type of 1 to ${FINNWMS_CODE_MAX} characters, or with a size below nothing: ${some(n, e)}`);
    }
    const rs = d.restraint;
    if (rs && (!typeOk(rs.restraintType) || (rs.componentId !== undefined && !idOk(rs.componentId)))) {
      r.add('dock-restraint', d.doorNumber, (n, e) => `Vehicle restraints without a type of 1 to ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
    }
    if (d.sillHeightMm !== undefined && !sizeOk(d.sillHeightMm)) r.add('dock-sill', d.doorNumber, (n, e) => `Dock doors with a sill height below nothing: ${some(n, e)}`);
  }

  // FinnWMS keeps yard slots as yard locations, each code once in a facility's yard.
  const slots = new Set<string>();
  const slotCodes = new Set<string>();
  for (const y of wms.yardSlots) {
    if (!idOk(y.id) || slots.has(y.id)) r.add('yard-id', y.code, (n, e) => `Yard slots with a missing, too long or repeated id: ${some(n, e)}`);
    slots.add(y.id);
    if (y.code.length < 1 || y.code.length > FINNWMS_CODE_MAX) r.add('yard-code', y.code || y.id, (n, e) => `Yard slot codes must be 1 to ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
    if (slotCodes.has(y.code)) r.add('yard-code-twice', y.code, (n, e) => `Yard slot codes used twice (codes are unique in a FinnWMS yard; give the rows codes of their own): ${some(n, e)}`);
    slotCodes.add(y.code);
    if (!typeOk(y.kind)) r.add('yard-kind', y.code, (n, e) => `Yard slots whose kind isn't 1 to ${FINNWMS_CODE_MAX} characters: ${some(n, e)}`);
    if (![...y.position, ...y.size, y.rotationDeg].every(Number.isFinite)) r.add('yard-place', y.code, (n, e) => `Yard slots without a place in the layout: ${some(n, e)}`);
  }

  // FinnWMS refuses documents with the character U+0000 in them (Postgres can't keep it). The export's text is
  // its names, codes, labels and ids; the layout's is checked by the readiness, which has written it already.
  const texts = [wms.facility.name, wms.facility.code ?? '', ...wms.warnings,
    ...wms.zones.flatMap((z) => [z.id, z.name, z.code ?? '']), ...wms.aisles.flatMap((a) => [a.id, a.code, a.name]),
    ...wms.docks.flatMap((d) => [d.id, d.doorNumber]), ...wms.yardSlots.map((y) => y.code)];
  if (texts.some((t) => t.includes('\0')) || (binsChecked && wms.bins.some((b) => b.label.includes('\0') || b.id.includes('\0')))) problems.push(NUL_PROBLEM);
  if (layout && layout.id !== wms.layoutId) problems.push('The layout and the export are of different designs: FinnWMS needs both from the same one');
  return [...problems, ...r.list()];
}

/**
 * What FinnWMS takes but handles in a way worth knowing first. FinnWMS matches records it doesn't know by id by name
 * (a zone) or name in its zone (an aisle), and only when the name is used once (`Matcher` in `LayoutPlanner.cs`), so
 * repeated names import as new records rather than taking over ones set up by hand.
 */
export function finnWmsNotes(wms: WmsExport): string[] {
  const notes: string[] = [];
  const count = (keys: string[]) => {
    const m = new Map<string, number>();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m].filter(([, n]) => n > 1).map(([k]) => k);
  };
  const zoneNames = count(wms.zones.map((z) => z.name.toUpperCase()));
  if (zoneNames.length) notes.push(`More than one zone is called ${zoneNames.slice(0, 3).join(', ')}: FinnWMS takes them, but can't match them by name to zones set up there by hand`);
  const aisleNames = count(wms.aisles.map((a) => `${a.zoneId}/${a.name.toUpperCase()}`));
  if (aisleNames.length) notes.push(`${aisleNames.length} aisle names are used twice in one zone: FinnWMS takes them, but can't match them by name to aisles set up there by hand`);
  return notes;
}
