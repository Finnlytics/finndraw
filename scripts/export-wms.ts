/**
 * Writes FinnDraw's FinnWMS export for a layout file, without spaces, and the layout as FinnWMS keeps it
 * (without pictures, CAD drawings or study readings): what File, then "Export for FinnWMS" makes, for FinnWMS's tests and anything else that wants
 * the export from the command line.
 *
 *   npm run export:wms -- samples/cold-chain-warehouse.finndraw.json out/dir
 *
 * writes out/dir/cold-chain-warehouse.wms-export.json and out/dir/cold-chain-warehouse.finndraw.json.
 * It stops with the reasons if FinnWMS's import would refuse the export.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { deriveWms } from '../src/model/derive';
import { finnWmsRefusals } from '../src/model/finnwms';
import { layoutText, layoutWithoutExtras } from '../src/model/serialise';
import type { Layout } from '../src/model/types';

const [file, out] = process.argv.slice(2);
if (!file || !out) {
  console.error('Usage: npm run export:wms -- <layout.finndraw.json> <out dir>');
  process.exit(2);
}

const { $schema: _s, ...layout } = JSON.parse(readFileSync(file, 'utf8')) as Layout & { $schema?: string };
const wms = deriveWms(layout);
const refused = finnWmsRefusals(wms, layout);
if (refused.length) {
  console.error(`FinnWMS would refuse ${file}:\n- ${refused.join('\n- ')}`);
  process.exit(1);
}

const name = basename(file).replace(/\.finndraw\.json$|\.json$/, '');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, `${name}.wms-export.json`), `${JSON.stringify(wms)}\n`);
writeFileSync(join(out, `${name}.finndraw.json`), layoutText(layoutWithoutExtras(layout)));
console.log(`${name}: ${wms.zones.length} zones, ${wms.aisles.length} aisles, ${wms.bins.length} bins, ${wms.docks.length} docks, ${wms.yardSlots.length} yard slots`);
