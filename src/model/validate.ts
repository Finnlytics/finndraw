import Ajv2020, { type ErrorObject } from 'ajv/dist/2020.js';
import componentSchema from '../../schema/component.v1.schema.json';
import layoutSchema from '../../schema/layout.v1.schema.json';
import wmsExportSchema from '../../schema/wms-export.v1.schema.json';
import { checkPattern } from './address';
import { deriveWms, type WmsExport } from './derive';
import { buildingEdge, doorPlace, findElement, ofType } from './geometry';
import { levelClearHeights } from './racking';
import { type CheckSummary, standardsChecks } from './checks';
import type { ComponentLibrary } from './components';
import type { CheckRef } from './standards';
import { isTimeZone } from './timezones';
import type { Layout } from './types';
import { area } from './vec2';
import { faceElevation } from './views';

export interface Issue {
  level: 'error' | 'warning';
  message: string;
  elementId?: string;
  /** JSON pointer into the layout, for schema errors. */
  path?: string;
  /** The standards check that found it, for problems from standardsChecks. */
  check?: string;
  /** The figure the check used: its source and whether it's confirmed. */
  ref?: CheckRef;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
const layoutValidator = ajv.compile(layoutSchema);
const componentValidator = ajv.compile(componentSchema);
const wmsExportValidator = ajv.compile(wmsExportSchema);

function schemaIssues(errors: ErrorObject[] | null | undefined, data: unknown): Issue[] {
  if (!errors) return [];
  // if/then on the element type repeats each error with an "if" failure; keep the real ones.
  return errors
    .filter((e) => e.keyword !== 'if')
    .map((e) => {
      const m = e.instancePath.match(/^\/elements\/(\d+)/);
      const el = m ? (data as Layout).elements?.[+m[1]] : undefined;
      const extra = e.keyword === 'additionalProperties' ? ` (${(e.params as { additionalProperty: string }).additionalProperty})` : '';
      return { level: 'error' as const, message: `${e.instancePath || '/'} ${e.message}${extra}`, path: e.instancePath, elementId: el?.id };
    });
}

/** Check a layout against the JSON Schema only. */
export function validateSchema(data: unknown): Issue[] {
  return layoutValidator(data) ? [] : schemaIssues(layoutValidator.errors, data);
}

/**
 * Check a FinnWMS export (what deriveWms makes) against schema/wms-export.v1.schema.json. Pass the
 * parsed JSON, as FinnWMS would read it from a file.
 */
export function validateWmsExport(data: unknown): Issue[] {
  return wmsExportValidator(data) ? [] : schemaIssues(wmsExportValidator.errors, data);
}

export function validateComponent(data: unknown): Issue[] {
  return componentValidator(data) ? [] : schemaIssues(componentValidator.errors, data);
}

/**
 * Check a layout: the schema, then links, fits and labels, then the standards checks. `checked`
 * lists what the standards checks looked at. None of it says the layout complies with anything.
 */
export function checkLayout(data: unknown, library: ComponentLibrary = [], wms?: () => WmsExport): { issues: Issue[]; checked: CheckSummary[] } {
  const issues = validateLayout(data, wms);
  if (hasErrors(issues) && validateSchema(data).length) return { issues, checked: [] };
  const r = standardsChecks(data as Layout, library);
  return { issues: [...issues, ...r.issues], checked: r.checked };
}

/**
 * Check a layout: the schema first, then the things a schema can't say (links, fits, labels). The
 * FinnWMS export's warnings are among them; an editor that already has the export passes it in
 * (`wms`) rather than have a big site's 40,000 bins worked out twice.
 */
export function validateLayout(data: unknown, wms: () => WmsExport = () => deriveWms(data as Layout)): Issue[] {
  const issues = validateSchema(data);
  if (issues.length) return issues;
  const layout = data as Layout;
  const err = (message: string, elementId?: string) => issues.push({ level: 'error', message, elementId });
  const warn = (message: string, elementId?: string) => issues.push({ level: 'warning', message, elementId });

  const seen = new Set<string>();
  for (const el of layout.elements) {
    if (seen.has(el.id)) err(`The id ${el.id} is used more than once`, el.id);
    seen.add(el.id);
  }
  for (const p of checkPattern(layout.addressing.pattern)) err(p);
  if (layout.site.timeZone && !isTimeZone(layout.site.timeZone)) warn(`The site's time zone ${layout.site.timeZone} isn't one FinnDraw knows (use an IANA name such as Europe/London)`);

  const label = (el: { id: string; name?: string }) => el.name ?? el.id;
  const linked = (id: string | undefined, type: Parameters<typeof findElement>[2], what: string, owner: { id: string; name?: string }) => {
    if (id && !findElement(layout, id, type)) err(`${label(owner)}: its ${what} ${id} isn't in the layout`, owner.id);
  };

  for (const el of layout.elements) {
    switch (el.type) {
      case 'building':
        if (area(el.outline) < 1) err(`${label(el)}: the outline has no area`, el.id);
        break;
      case 'zone':
        if (area(el.polygon) < 1) err(`${label(el)}: the zone has no area`, el.id);
        if (el.temperatureRangeC && el.temperatureRangeC.minC > el.temperatureRangeC.maxC) err(`${label(el)}: the lowest temperature is above the highest`, el.id);
        break;
      case 'door': {
        if (el.wallId) {
          if (!findElement(layout, el.wallId, 'wall')) { err(`${label(el)}: its wall ${el.wallId} isn't in the layout`, el.id); break; }
        } else {
          const b = findElement(layout, el.buildingId, 'building');
          if (!b) { err(`${label(el)}: its building ${el.buildingId} isn't in the layout`, el.id); break; }
          if (!buildingEdge(b, el.edge ?? -1)) { err(`${label(el)}: ${label(b)} has no edge ${el.edge}`, el.id); break; }
        }
        const place = doorPlace(layout, el)!;
        if (el.offsetMm - el.widthMm / 2 < -1 || el.offsetMm + el.widthMm / 2 > place.edge.length + 1) {
          err(`${label(el)}: the door runs off the end of its wall`, el.id);
        }
        if (el.heightMm + (el.sillHeightMm ?? 0) > place.wallHeightMm) warn(`${label(el)}: the door is taller than its wall`, el.id);
        linked(el.opensOntoZoneId, 'zone', 'zone', el);
        break;
      }
      case 'racking_run': {
        linked(el.aisleId, 'aisle', 'aisle', el);
        linked(el.backAisleId, 'aisle', 'back aisle', el);
        linked(el.zoneId, 'zone', 'zone', el);
        linked(el.mezzanineId, 'mezzanine', 'mezzanine', el);
        const hs = el.levels.map((l) => l.heightMm);
        if (hs.some((h, i) => i > 0 && h <= hs[i - 1])) err(`${label(el)}: level heights must go up`, el.id);
        if (hs[hs.length - 1] >= el.uprightHeightMm) warn(`${label(el)}: the top level is at or above the top of the uprights`, el.id);
        if (el.loadHeightMm) {
          const clear = levelClearHeights(el);
          const tight = clear.findIndex((c) => c < el.loadHeightMm!);
          if (tight >= 0) warn(`${label(el)}: level ${tight + 1} has ${Math.round(clear[tight])} mm clear, less than the ${el.loadHeightMm} mm load`, el.id);
        }
        if (el.configuration === 'single' && el.backAisleId) warn(`${label(el)}: a single run has no back face, so its back aisle isn't used`, el.id);
        break;
      }
      case 'aisle':
        linked(el.zoneId, 'zone', 'zone', el);
        break;
      case 'marshalling_lanes':
        linked(el.doorId, 'door', 'door', el);
        break;
      case 'cad_underlay': {
        const n = el.layers.length;
        const bad = [...el.paths, ...(el.circles ?? []), ...(el.texts ?? [])].filter((x) => x.layer >= n).length;
        if (bad) err(`${label(el)}: ${bad} lines or texts are on a layer it doesn't have`, el.id);
        if (el.paths.some((x) => x.points.length % 2)) err(`${label(el)}: a line has an odd number of coordinates`, el.id);
        break;
      }
      case 'mapping_study': {
        linked(el.zoneId, 'zone', 'zone', el);
        const ids = new Set<string>();
        for (const lg of el.loggers) {
          if (ids.has(lg.id)) err(`${label(el)}: the logger id ${lg.id} is used more than once`, el.id);
          ids.add(lg.id);
        }
        const labels = el.loggers.map((lg) => lg.label);
        const dupes = labels.filter((x, i) => labels.indexOf(x) !== i);
        if (dupes.length) warn(`${label(el)}: logger labels used more than once (${[...new Set(dupes)].slice(0, 5).join(', ')})`, el.id);
        if (el.results?.timeZone && !isTimeZone(el.results.timeZone)) err(`${label(el)}: its times are in ${el.results.timeZone}, which isn't a time zone FinnDraw knows`, el.id);
        for (const s of el.results?.series ?? []) {
          if (!ids.has(s.loggerId)) err(`${label(el)}: it has readings for the logger ${s.loggerId}, which isn't in the study`, el.id);
          if (s.t.length !== s.c.length) err(`${label(el)}: the readings for ${s.loggerId} have ${s.t.length} times and ${s.c.length} temperatures`, el.id);
        }
        break;
      }
      default:
        break;
    }
  }

  // A sheet's elevation of a run that's gone draws nothing.
  for (const sh of layout.sheets ?? []) {
    for (const p of sh.panels ?? []) {
      if (p.kind === 'elevation' && !ofType(layout, 'racking_run').some((r) => r.id === p.runId)) {
        warn(`Sheet ${sh.title || sh.id}: its elevation is of a racking run that isn't in the layout${p.runId ? ` (${p.runId})` : ''}`);
      }
      if (p.kind === 'face' && !faceElevation(layout, p)) {
        warn(`Sheet ${sh.title || sh.id}: its face elevation is of a building face or wall that isn't in the layout`);
      }
      if (p.kind === 'section' && !(p.from && p.to)) warn(`Sheet ${sh.title || sh.id}: a section needs a line to cut along`);
      if (p.kind === 'results') {
        const st = layout.elements.find((e) => e.id === p.studyId && e.type === 'mapping_study');
        if (!st) warn(`Sheet ${sh.title || sh.id}: its results are of a mapping study that isn't in the layout${p.studyId ? ` (${p.studyId})` : ''}`);
      }
    }
  }

  const buildings = ofType(layout, 'building');
  if (!buildings.length && layout.elements.length) warn('There is no building yet');
  for (const w of wms().warnings) warn(w);
  return issues;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === 'error');
