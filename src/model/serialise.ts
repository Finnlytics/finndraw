/**
 * Writing a layout as text: indented JSON, with lists of numbers (points, logger readings) kept on
 * one line so a study's readings don't take a line each.
 */
import type { Layout } from './types';

const NUM = '-?\\d[\\d.eE+-]*';
// Each list must open with a line break, as JSON.stringify writes a list over several lines. Text
// in a string never has a line break in it (it's written as \n), so "Bays [1, 2]" in a name is left as it is.
const NUMBERS = new RegExp(`\\[\\n\\s*(${NUM}(?:,\\n\\s*${NUM})*)\\n\\s*\\]`, 'g');
/** A list of lists of numbers, once those are on one line: points, outlines. */
const POINTS = new RegExp(`\\[\\n\\s*(\\[${NUM}(?:,${NUM})*\\](?:,\\n\\s*\\[${NUM}(?:,${NUM})*\\])*)\\n\\s*\\]`, 'g');

export function layoutText(layout: Layout, schemaUrl?: string): string {
  const data = schemaUrl ? { $schema: schemaUrl, ...layout } : layout;
  const flat = (_: string, inner: string) => `[${inner.replace(/\s+/g, '')}]`;
  return `${JSON.stringify(data, null, 2).replace(NUMBERS, flat).replace(POINTS, flat)}\n`;
}

/**
 * The layout without what only FinnDraw uses and that makes files big: pictures and CAD drawings to
 * trace over, mapping study readings and the title block's logo. For handing a layout to FinnWMS, which keeps layouts up to 5 MB.
 */
export function layoutWithoutExtras(layout: Layout): Layout {
  // The company's logo is a picture too, and FinnWMS doesn't print sheets.
  const titleBlock = layout.titleBlock?.logo ? (({ logo: _l, ...rest }) => rest)(layout.titleBlock) : layout.titleBlock;
  return {
    ...layout,
    ...(titleBlock && { titleBlock }),
    elements: layout.elements
      .filter((e) => e.type !== 'underlay' && e.type !== 'cad_underlay')
      .map((e) => {
        if (e.type !== 'mapping_study' || !e.results) return e;
        const { results: _r, ...rest } = e;
        return rest;
      }),
  };
}
