import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDef, ComponentLibrary } from '../../src/model/components';

/** Every *.json file under dir, recursively. */
export function jsonFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...jsonFiles(p));
    else if (name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}

/**
 * The repo's components folder. The server runs from mcp/src (in tests) or mcp/dist (built),
 * both two levels below the repo root. FINNDRAW_COMPONENTS overrides it.
 */
export function componentsDir(): string {
  if (process.env.FINNDRAW_COMPONENTS) return resolve(process.env.FINNDRAW_COMPONENTS);
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', '..', 'components');
}

export function loadLibrary(dir = componentsDir()): ComponentLibrary {
  return jsonFiles(dir).map((f) => {
    const { $schema: _s, ...def } = JSON.parse(readFileSync(f, 'utf8'));
    return def as ComponentDef;
  });
}
