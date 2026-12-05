const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * A new element id: a short prefix for the element type and ten random characters, such as
 * `rk_4f9k2m0x7q`. Ids never change once made, so FinnWMS can match records across re-imports.
 */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `${prefix}_${s}`;
}

export const ID_PREFIX = {
  layout: 'lay',
  site: 'site',
  building: 'bld',
  wall: 'wal',
  column: 'col',
  column_grid: 'cgr',
  door: 'dor',
  zone: 'zon',
  racking_run: 'rk',
  aisle: 'ais',
  gate: 'gat',
  parking: 'prk',
  trailer_bays: 'trb',
  marshalling_lanes: 'mar',
  road: 'rd',
  mapping_study: 'map',
  mezzanine: 'mez',
  conveyor: 'cnv',
  equipment: 'eqp',
  area: 'are',
  underlay: 'pic',
  cad_underlay: 'cad',
  kerb: 'krb',
  swept_path: 'swp',
  dimension: 'dim',
  sheet: 'sht',
  logger: 'lg',
} as const;
