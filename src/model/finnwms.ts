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
import type { Layout } from './types';

/** The most a layout FinnWMS keeps can be, in characters of JSON. */
export const FINNWMS_LAYOUT_MAX = 5 * 1024 * 1024;
/** The most FinnWMS's upload takes in one request: the export and the layout together. */
export const FINNWMS_BODY_MAX = 25 * 1024 * 1024;
/** The most bins FinnWMS imports from one design. */
export const FINNWMS_BINS_MAX = 50000;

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
  /** What's left out of the layout for FinnWMS. */
  leftOut: { pictures: number; drawings: number; readings: number };
}

/** Whether FinnWMS will take this design: its size and bins against FinnWMS's limits. */
export function finnWmsReadiness(layout: Layout, wms: WmsExport): FinnWmsReadiness {
  const lean = layoutWithoutExtras(layout);
  const layoutBytes = layoutText(lean).length;
  const exportBytes = `${JSON.stringify(wms, null, 2)}\n`.length;
  const exportCompactBytes = JSON.stringify(wms).length;
  const mb = (b: number) => `${(b / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 })} MB`;
  const problems: string[] = [];
  if (wms.bins.length > FINNWMS_BINS_MAX) problems.push(`${wms.bins.length.toLocaleString('en-GB')} bins, more than the ${FINNWMS_BINS_MAX.toLocaleString('en-GB')} FinnWMS imports from one design`);
  if (layoutBytes > FINNWMS_LAYOUT_MAX) problems.push(`The layout for FinnWMS is ${mb(layoutBytes)}, over the ${mb(FINNWMS_LAYOUT_MAX)} FinnWMS keeps: upload the export without it (FinnWMS sets up the site, but can't draw it)`);
  if (exportCompactBytes + Math.min(layoutBytes, FINNWMS_LAYOUT_MAX) > FINNWMS_BODY_MAX) problems.push(`The export and layout together are over the ${mb(FINNWMS_BODY_MAX)} FinnWMS takes in one upload`);
  return {
    bins: wms.bins.length,
    layoutBytes,
    exportBytes,
    exportCompactBytes,
    warnings: wms.warnings,
    problems,
    leftOut: {
      pictures: layout.elements.filter((e) => e.type === 'underlay').length,
      drawings: layout.elements.filter((e) => e.type === 'cad_underlay').length,
      readings: layout.elements.filter((e) => e.type === 'mapping_study' && e.results).length,
    },
  };
}
