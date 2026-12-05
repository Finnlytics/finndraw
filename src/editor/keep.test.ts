import { describe, expect, it } from 'vitest';
import { createLayout } from '@/model/ops';
import { KEEP_LIMIT_BYTES, Keep, LEGACY_KEY, RECENT_MAX, keepProblem, keyOf, memoryBackend } from './keep';

const storage = (items: Record<string, string>) => ({
  getItem: (k: string) => items[k] ?? null,
  removeItem: (k: string) => { delete items[k]; },
});

describe('keeping work in the browser', () => {
  it('keeps the working copy and reads it back', async () => {
    const keep = new Keep(memoryBackend());
    const layout = createLayout({ name: 'Leeds DC' });
    const r = await keep.keep(layout, { fileName: 'leeds.finndraw.json', unsaved: true });
    expect(r.state).toBe('kept');
    const w = await keep.working();
    expect(w?.fileName).toBe('leeds.finndraw.json');
    expect(w?.unsaved).toBe(true);
    expect(JSON.parse(w!.text!).name).toBe('Leeds DC');
  });

  it('lists a site too big to keep without its text, and says to save it', async () => {
    const keep = new Keep(memoryBackend());
    const layout = createLayout({ name: 'Huge' });
    const r = await keep.keep(layout, { fileName: 'huge.finndraw.json', unsaved: true, text: 'x'.repeat(KEEP_LIMIT_BYTES + 1) });
    expect(r.state).toBe('too_big');
    expect(keepProblem(r)).toMatch(/too big to keep in the browser.*Save it to a file/);
    const [entry] = await keep.recent();
    expect(entry).toMatchObject({ name: 'Huge', kept: false, tooBig: true });
    expect((await keep.working())?.text).toBeUndefined();
  });

  it('says so when the browser refuses the copy (a full quota)', async () => {
    const keep = new Keep(memoryBackend(2000));
    const layout = createLayout({ name: 'Picture' });
    const r = await keep.keep(layout, { fileName: 'p.finndraw.json', unsaved: false, text: 'y'.repeat(5000) });
    expect(r).toMatchObject({ state: 'failed', reason: 'its storage is full' });
    expect((await keep.recent())[0]).toMatchObject({ name: 'Picture', kept: false });
  });

  it('keeps the newest files, never dropping the working one', async () => {
    const keep = new Keep(memoryBackend());
    for (let i = 0; i < RECENT_MAX + 3; i++) {
      await keep.keep(createLayout({ name: `Site ${i}` }), { fileName: `s${i}.json`, unsaved: false });
      await new Promise((r) => setTimeout(r, 2));
    }
    const list = await keep.recent();
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].name).toBe(`Site ${RECENT_MAX + 2}`);
    expect(list.every((r) => !('text' in r))).toBe(true);
  });

  it('keeps a copy of the same design under another file name apart, and a Save as replaces the old name', async () => {
    const keep = new Keep(memoryBackend());
    const layout = createLayout({ name: 'Leeds DC' });
    await keep.keep(layout, { fileName: 'leeds.finndraw.json', unsaved: true });
    // The copy FinnWMS keeps has the same id: it mustn't replace the person's own.
    await keep.keep(layout, { fileName: 'leeds-dc.finnwms-v3.finndraw.json', unsaved: true });
    expect((await keep.recent()).map((r) => r.fileName).sort()).toEqual(['leeds-dc.finnwms-v3.finndraw.json', 'leeds.finndraw.json']);
    await keep.keep(layout, { fileName: 'leeds-2027.finndraw.json', unsaved: false, replaces: keyOf(layout.id, 'leeds.finndraw.json') });
    expect((await keep.recent()).map((r) => r.fileName).sort()).toEqual(['leeds-2027.finndraw.json', 'leeds-dc.finnwms-v3.finndraw.json']);
  });

  it('moves the old localStorage copy into IndexedDB, then removes it', async () => {
    const keep = new Keep(memoryBackend());
    const layout = createLayout({ name: 'Old copy' });
    const items: Record<string, string> = { [LEGACY_KEY]: JSON.stringify({ layout, fileName: 'old.finndraw.json' }) };
    expect(await keep.migrate(storage(items), () => true)).toBe(true);
    expect(items[LEGACY_KEY]).toBeUndefined();
    const w = await keep.working();
    expect(w).toMatchObject({ name: 'Old copy', fileName: 'old.finndraw.json', unsaved: true });
  });

  it('leaves the old copy where it is when IndexedDB refuses it', async () => {
    const keep = new Keep(memoryBackend(10));
    const items: Record<string, string> = { [LEGACY_KEY]: JSON.stringify({ layout: createLayout({ name: 'Old' }) }) };
    expect(await keep.migrate(storage(items), () => true)).toBe(false);
    expect(items[LEGACY_KEY]).toBeDefined();
  });

  it('drops an old copy that isn\'t a layout', async () => {
    const keep = new Keep(memoryBackend());
    const items: Record<string, string> = { [LEGACY_KEY]: JSON.stringify({ layout: { nope: 1 } }) };
    expect(await keep.migrate(storage(items), () => false)).toBe(false);
    expect(items[LEGACY_KEY]).toBeUndefined();
    expect(await keep.working()).toBeNull();
  });

  it('says plainly when there is no browser storage', async () => {
    const keep = new Keep(null);
    const r = await keep.keep(createLayout({ name: 'x' }), { fileName: 'x.json', unsaved: true });
    expect(keepProblem(r)).toMatch(/isn't keeping a copy/);
  });
});
