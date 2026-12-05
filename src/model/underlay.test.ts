import { describe, expect, it } from 'vitest';
import {
  type Underlay, addElement, checkLayout, createLayout, deriveWms, dist, outlines, scaleUnderlay, sceneSolids, straightenUnderlay,
  turnUnderlay, underlayCentre, underlayCorners, validateSchema,
} from './index';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

function withPicture(extra: Partial<Underlay> = {}) {
  const l = createLayout({ name: 'Trace' });
  const u = addElement(l, {
    type: 'underlay', image: { fileName: 'site.png', mediaType: 'image/png', widthPx: 2000, heightPx: 1000, dataUrl: PNG },
    position: [1000, 2000], mmPerPx: 50, ...extra,
  }) as Underlay;
  return { l, u };
}

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

describe('pictures to trace over', () => {
  it('is a valid layout element with defaults, drawn from its bottom left corner', () => {
    const { l, u } = withPicture();
    expect(validateSchema(l)).toEqual([]);
    expect(u).toMatchObject({ rotationDeg: 0, opacity: 0.5, name: 'Picture' });
    expect(u.id).toMatch(/^pic_/);
    close(underlayCorners(u).flat(), [1000, 2000, 101000, 2000, 101000, 52000, 1000, 52000]);
    close(underlayCentre(u), [51000, 27000]);
    expect(outlines(l, u)).toHaveLength(1);
  });

  it('can leave the picture out of the file, but only a picture can go in it', () => {
    const { l, u } = withPicture();
    const { dataUrl: _d, ...rest } = u.image;
    u.image = rest;
    expect(validateSchema(l)).toEqual([]);
    u.image = { ...rest, dataUrl: 'data:text/html;base64,PHA+' };
    expect(validateSchema(l).length).toBeGreaterThan(0);
  });

  it('sets the scale from two points and a real distance, keeping the first point still', () => {
    const { u } = withPicture();
    const a: [number, number] = [11000, 12000], b: [number, number] = [31000, 12000];
    const change = scaleUnderlay(u, a, b, 40000)!;
    expect(change.mmPerPx).toBeCloseTo(100);
    // The point under `a` on the picture is (10000, 10000) mm in, 200 px by 200 px; it stays at a.
    const scaled = { ...u, ...change };
    close([scaled.position[0] + 200 * scaled.mmPerPx, scaled.position[1] + 200 * scaled.mmPerPx], a);
    expect(scaleUnderlay(u, a, a, 1000)).toBeNull();
    expect(scaleUnderlay(u, a, b, 0)).toBeNull();
  });

  it('straightens a line in the picture onto the nearest axis', () => {
    const { u } = withPicture();
    const a: [number, number] = [0, 0], b: [number, number] = [10000, 1000];
    const change = straightenUnderlay(u, a, b)!;
    const turned = (Math.atan2(1000, 10000) * 180) / Math.PI;
    expect(change.rotationDeg).toBeCloseTo(-turned, 2);
    // The bottom left corner swings about a.
    expect(dist(change.position, a)).toBeCloseTo(dist(u.position, a), 6);
  });

  it('turns about its middle', () => {
    const { u } = withPicture();
    const t = { ...u, ...turnUnderlay(u, 90) };
    expect(t.rotationDeg).toBe(90);
    close(underlayCentre(t), underlayCentre(u));
  });

  it('is left out of the checks, the 3D view and the FinnWMS export', () => {
    const { l, u } = withPicture();
    expect(sceneSolids(l).some((s) => s.elementId === u.id)).toBe(false);
    expect(JSON.stringify(deriveWms(l))).not.toContain(u.id);
    expect(checkLayout(l).issues.filter((i) => i.elementId === u.id)).toEqual([]);
  });
});
