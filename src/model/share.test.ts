import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SHARE_LINK_LIMIT, addElement, createLayout, decodeShare, encodeShare, layoutWithoutExtras, parseViewHash, viewLink, type Layout } from './index';

const sample = (name: string) => JSON.parse(readFileSync(new URL(`../../samples/${name}.finndraw.json`, import.meta.url), 'utf8')) as Layout;

describe('sharing a read-only view in a link', () => {
  it('carries a small site in the link and reads it back as it was, without pictures, drawings or readings', async () => {
    const l = sample('cold-chain-warehouse');
    addElement(l, { type: 'underlay', id: 'pic', image: { fileName: 'plan.png', mediaType: 'image/png', widthPx: 2, heightPx: 2, dataUrl: 'data:image/png;base64,AAAA' }, position: [0, 0], rotationDeg: 0, mmPerPx: 10, opacity: 0.5 });
    const s = await encodeShare(l);
    expect(s.text.startsWith('v1.')).toBe(true);
    expect(s.text).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(s.fits).toBe(true);
    expect(s.text.length).toBeLessThan(s.jsonBytes / 4);
    expect(s.leftOut).toEqual({ pictures: 1, drawings: 0, readings: 0 });
    const back = await decodeShare(s.text);
    expect(back).toEqual(JSON.parse(JSON.stringify(layoutWithoutExtras(l))));
  });

  it('says when a site is too big for a link', async () => {
    const big = await encodeShare(sample('sawley-rdc'));
    expect(big.text.length > SHARE_LINK_LIMIT).toBe(!big.fits);
    const small = await encodeShare(createLayout({ name: 'Empty' }));
    expect(small.fits).toBe(true);
  });

  it('refuses a link that was cut short or isn\'t a view', async () => {
    const s = await encodeShare(sample('hospital-store'));
    await expect(decodeShare(s.text.slice(0, s.text.length / 2))).rejects.toThrow(/cut short/);
    await expect(decodeShare('v9.abc')).rejects.toThrow(/newer FinnDraw/);
  });

  it('reads the viewer\'s address', () => {
    expect(parseViewHash('#view')).toEqual({ data: null });
    expect(parseViewHash('#view=v1.abc')).toEqual({ data: 'v1.abc' });
    expect(parseViewHash('#other')).toBeNull();
    expect(parseViewHash('')).toBeNull();
    expect(viewLink('https://finnlytics-draw.web.app/#old', 'v1.x')).toBe('https://finnlytics-draw.web.app/#view=v1.x');
    expect(viewLink('https://finnlytics-draw.web.app/')).toBe('https://finnlytics-draw.web.app/#view');
  });
});
