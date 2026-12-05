/**
 * Writing a layout as text: indented JSON, with lists of numbers (points, logger readings) kept on
 * one line so a study's readings don't take a line each.
 */
import type { Layout } from './types';

const NUM = '-?\\d[\\d.eE+-]*';
const NUMBERS = new RegExp(`\\[\\s*(${NUM}(?:\\s*,\\s*${NUM})*)\\s*\\]`, 'g');
/** A list of lists of numbers, once those are on one line: points, outlines. */
const POINTS = new RegExp(`\\[\\s*(\\[${NUM}(?:,${NUM})*\\](?:\\s*,\\s*\\[${NUM}(?:,${NUM})*\\])*)\\s*\\]`, 'g');

export function layoutText(layout: Layout, schemaUrl?: string): string {
  const data = schemaUrl ? { $schema: schemaUrl, ...layout } : layout;
  const flat = (_: string, inner: string) => `[${inner.replace(/\s+/g, '')}]`;
  return `${JSON.stringify(data, null, 2).replace(NUMBERS, flat).replace(POINTS, flat)}\n`;
}

/**
 * The layout without what only FinnDraw uses and that makes files big: pictures and CAD drawings to
 * trace over and mapping study readings. For handing a layout to FinnWMS, which keeps layouts up to 5 MB.
 */
export function layoutWithoutExtras(layout: Layout): Layout {
  return {
    ...layout,
    elements: layout.elements
      .filter((e) => e.type !== 'underlay' && e.type !== 'cad_underlay')
      .map((e) => {
        if (e.type !== 'mapping_study' || !e.results) return e;
        const { results: _r, ...rest } = e;
        return rest;
      }),
  };
}
