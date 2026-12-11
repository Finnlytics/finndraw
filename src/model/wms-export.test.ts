import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import schema from '../../schema/wms-export.v1.schema.json';
import { type Layout, deriveWms, validateWmsExport } from './index';

/** The schema with every object closed, so a field deriveWms makes but the schema doesn't name fails. */
function strict(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(strict);
  if (!s || typeof s !== 'object') return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) out[k] = strict(v);
  if (out.properties && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

const strictValidator = new Ajv2020({ allErrors: true, strict: false }).compile(strict(schema) as object);
const roundTrip = (x: unknown) => JSON.parse(JSON.stringify(x));

const samples = ['samples/cold-chain-warehouse.finndraw.json', 'samples/sawley-rdc.finndraw.json', 'samples/cross-dock.finndraw.json', 'samples/hospital-store.finndraw.json',
  'samples/fulfilment-centre.finndraw.json'];

describe('the FinnWMS export contract (wms-export.v1)', () => {
  it.each(samples)('%s exports valid against the schema, naming no field the schema does not', (file) => {
    const layout = JSON.parse(readFileSync(file, 'utf8')) as Layout;
    const exp = roundTrip(deriveWms(layout));
    expect(validateWmsExport(exp)).toEqual([]);
    const ok = strictValidator(exp);
    expect(strictValidator.errors ?? [], 'the export has a field the schema does not describe').toEqual([]);
    expect(ok).toBe(true);
    expect(exp.bins.length).toBeGreaterThan(0);
  });

  it('refuses an export that breaks the contract', () => {
    const layout = JSON.parse(readFileSync(samples[0], 'utf8')) as Layout;
    const exp = roundTrip(deriveWms(layout));
    delete exp.bins[0].label;
    exp.zones[0].zoneType = 'cold_store';
    const issues = validateWmsExport(exp);
    expect(issues.map((i) => i.path)).toEqual(expect.arrayContaining(['/bins/0', '/zones/0/zoneType']));
  });
});
