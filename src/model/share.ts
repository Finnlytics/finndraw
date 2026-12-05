/**
 * Sharing a read-only view of a layout. A small site travels in the link itself: the layout, without pictures, CAD
 * drawings or logger readings, deflated and written in base64url after `#view=`. Browsers never send the part of a
 * link after # to a server, so opening the link uploads nothing; the page reads the layout in the browser. A bigger
 * site goes as a file, opened in the viewer at `#view`.
 */
import { layoutWithoutExtras } from './serialise';
import type { Layout } from './types';
import { validateSchema } from './validate';

/** The version of the encoding, at the start of what follows `#view=`. */
export const SHARE_PREFIX = 'v1.';

/**
 * The longest layout a link carries, in characters after `#view=`. Browsers take far longer links, but mail and chat
 * apps can cut long ones short, so anything over this goes as a file.
 */
export const SHARE_LINK_LIMIT = 60_000;

/** What a link to a view leaves out, as counts. */
export interface ShareLeftOut { pictures: number; drawings: number; readings: number }

export interface ShareEncoded {
  /** What goes after `#view=`. */
  text: string;
  /** True when it's short enough for a link. */
  fits: boolean;
  /** The layout's JSON before it was deflated, in bytes. */
  jsonBytes: number;
  leftOut: ShareLeftOut;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What a shared view leaves out of a layout. */
export function shareLeftOut(layout: Layout): ShareLeftOut {
  return {
    pictures: layout.elements.filter((e) => e.type === 'underlay').length,
    drawings: layout.elements.filter((e) => e.type === 'cad_underlay').length,
    readings: layout.elements.filter((e) => e.type === 'mapping_study' && e.results).length,
  };
}

/** Encode a layout for a link to a read-only view. Pictures, CAD drawings and readings are left out. */
export async function encodeShare(layout: Layout): Promise<ShareEncoded> {
  const json = JSON.stringify(layoutWithoutExtras(layout));
  const bytes = encoder.encode(json);
  const text = SHARE_PREFIX + toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
  return { text, fits: text.length <= SHARE_LINK_LIMIT, jsonBytes: bytes.length, leftOut: shareLeftOut(layout) };
}

/** Read a layout back from what followed `#view=`. Throws, saying why, when it can't be read. */
export async function decodeShare(text: string): Promise<Layout> {
  if (!text.startsWith(SHARE_PREFIX)) throw new Error('The link was made by a newer FinnDraw, or isn\'t a FinnDraw view');
  let json: string;
  try {
    json = decoder.decode(await pipe(fromBase64Url(text.slice(SHARE_PREFIX.length)), new DecompressionStream('deflate-raw')));
  } catch {
    throw new Error('The layout in the link can\'t be read: the link may have been cut short');
  }
  const layout = JSON.parse(json) as Layout;
  const problems = validateSchema(layout);
  if (problems.length) throw new Error(`The link holds something that isn't a FinnDraw layout: ${problems[0].message}`);
  return layout;
}

/** Whether a link's fragment asks for the viewer, and the layout it carries if any. */
export function parseViewHash(hash: string): { data: string | null } | null {
  const h = hash.replace(/^#/, '');
  if (h === 'view') return { data: null };
  if (h.startsWith('view=')) return { data: h.slice(5) || null };
  return null;
}

/** A link to the viewer at `base` (the app's own address), carrying `data` when given. */
export function viewLink(base: string, data?: string): string {
  return `${base.replace(/#.*$/, '')}#view${data ? `=${data}` : ''}`;
}
