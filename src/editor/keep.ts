/**
 * The copy of your work kept in the browser while you draw, and the recent files list, in
 * IndexedDB. localStorage holds about 5 MB, which a site with a picture or a CAD drawing outgrows;
 * IndexedDB holds far more. Nothing here leaves the browser.
 *
 * Each recent file is one record, keyed by the layout's id and file name (so a copy of a design,
 * such as the one FinnWMS keeps, doesn't replace yours): its name, file name, size, when it was
 * last kept, whether it had changes not saved to a file, the text of the layout itself (unless it
 * was too big to keep) and, in Chrome and Edge, the file handle, so saving goes back to the same
 * file. The working copy is the record the `working` pointer names.
 */
import type { Layout } from '@/model/types';

/** A layout bigger than this isn't kept in the browser: save it to a file. */
export const KEEP_LIMIT_BYTES = 100 * 1024 * 1024;
/** How many recent files are remembered. */
export const RECENT_MAX = 8;
/** Where the copy was kept before IndexedDB. */
export const LEGACY_KEY = 'finndraw:autosave';

export interface RecentFile {
  /** The layout's id and file name (keyOf). */
  key: string;
  name: string;
  fileName: string;
  /** When it was last kept, milliseconds since 1970. */
  at: number;
  /** Size of the layout as JSON, in bytes (UTF-16 code units, near enough). */
  bytes: number;
  /** It had changes not saved to a file when it was last kept. */
  unsaved: boolean;
  /** The layout as JSON, unless it was too big to keep. */
  text?: string;
  /** The layout was too big to keep (or the browser refused it): only its name is remembered. */
  tooBig?: boolean;
  /** A File System Access handle, in browsers that have one. */
  handle?: unknown;
}

/** A recent file without its text, for listing. */
export type RecentEntry = Omit<RecentFile, 'text'> & { kept: boolean };

/** Where records go: IndexedDB in the browser, a Map in the tests. */
export interface KeepBackend {
  get<T>(store: 'kv' | 'recent', key: string): Promise<T | undefined>;
  put(store: 'kv' | 'recent', key: string, value: unknown): Promise<void>;
  delete(store: 'kv' | 'recent', key: string): Promise<void>;
  all<T>(store: 'kv' | 'recent'): Promise<T[]>;
}

export type KeepState =
  | { state: 'starting' }
  | { state: 'kept'; bytes: number; at: number }
  | { state: 'too_big'; bytes: number }
  | { state: 'failed'; bytes: number; reason: string }
  | { state: 'unavailable' };

/** Why a copy couldn't be kept, in words for the person. */
export function keepProblem(s: KeepState): string | null {
  const mb = (b: number) => `${(b / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 })} MB`;
  switch (s.state) {
    case 'too_big': return `This site is ${mb(s.bytes)}, too big to keep in the browser (the most is ${mb(KEEP_LIMIT_BYTES)}). Save it to a file, or your changes are lost when the page closes.`;
    case 'failed': return `The browser wouldn't keep this site (${mb(s.bytes)}): ${s.reason}. Save it to a file, or your changes are lost when the page closes.`;
    case 'unavailable': return 'This browser isn\'t keeping a copy of your work (its storage is switched off, or this is a private window). Save to a file as you go.';
    default: return null;
  }
}

/** The key a site is kept under: its layout's id and its file name. */
export const keyOf = (layoutId: string, fileName: string) => `${layoutId}|${fileName}`;

export class Keep {
  constructor(private db: KeepBackend | null) {}

  get available() { return !!this.db; }

  /**
   * Keep the working copy. Returns how it went: kept, too big, or refused by the browser. A layout
   * too big to keep is still listed under recent files, without its text.
   */
  async keep(layout: Layout, o: { fileName: string; unsaved: boolean; handle?: unknown; text?: string; replaces?: string | null }): Promise<KeepState> {
    if (!this.db) return { state: 'unavailable' };
    const text = o.text ?? JSON.stringify(layout);
    const bytes = text.length;
    const base: RecentFile = {
      key: keyOf(layout.id, o.fileName), name: layout.name, fileName: o.fileName, at: Date.now(), bytes, unsaved: o.unsaved,
      ...(o.handle ? { handle: o.handle } : {}),
    };
    let result: KeepState;
    if (bytes > KEEP_LIMIT_BYTES) {
      await this.db.put('recent', base.key, { ...base, tooBig: true });
      result = { state: 'too_big', bytes };
    } else {
      try {
        await this.db.put('recent', base.key, { ...base, text });
        result = { state: 'kept', bytes, at: base.at };
      } catch (e) {
        // Usually the browser's quota. Remember the file's name at least.
        await this.db.put('recent', base.key, { ...base, tooBig: true }).catch(() => undefined);
        result = { state: 'failed', bytes, reason: (e as Error).name === 'QuotaExceededError' ? 'its storage is full' : (e as Error).message || 'it refused' };
      }
    }
    await this.db.put('kv', 'working', base.key);
    // The same site under a new file name (after Save as): the old record goes.
    if (o.replaces && o.replaces !== base.key) await this.db.delete('recent', o.replaces);
    await this.trim();
    return result;
  }

  /** The working copy, if there is one and it was kept whole. */
  async working(): Promise<RecentFile | null> {
    if (!this.db) return null;
    const key = await this.db.get<string>('kv', 'working');
    if (!key) return null;
    return (await this.db.get<RecentFile>('recent', key)) ?? null;
  }

  async get(key: string): Promise<RecentFile | null> {
    return (await this.db?.get<RecentFile>('recent', key)) ?? null;
  }

  /** Recent files, newest first, without their text. */
  async recent(): Promise<RecentEntry[]> {
    if (!this.db) return [];
    const all = await this.db.all<RecentFile>('recent');
    return all.sort((a, b) => b.at - a.at).map(({ text, ...r }) => ({ ...r, kept: typeof text === 'string' }));
  }

  async forget(key: string) {
    if (!this.db) return;
    await this.db.delete('recent', key);
    if ((await this.db.get<string>('kv', 'working')) === key) await this.db.delete('kv', 'working');
  }

  /** Keep the newest RECENT_MAX files. */
  private async trim() {
    if (!this.db) return;
    const all = await this.db.all<RecentFile>('recent');
    if (all.length <= RECENT_MAX) return;
    const working = await this.db.get<string>('kv', 'working');
    const old = all.sort((a, b) => b.at - a.at).slice(RECENT_MAX).filter((r) => r.key !== working);
    for (const r of old) await this.db.delete('recent', r.key);
  }

  /**
   * Move the copy kept in localStorage by earlier versions into IndexedDB, then remove it from
   * localStorage. It's removed only once it's safely kept. Returns true when there was one.
   */
  async migrate(storage: Pick<Storage, 'getItem' | 'removeItem'> | null, valid: (layout: unknown) => boolean): Promise<boolean> {
    if (!this.db || !storage) return false;
    let saved: string | null = null;
    try {
      saved = storage.getItem(LEGACY_KEY);
    } catch {
      return false;
    }
    if (!saved) return false;
    try {
      const { layout, fileName } = JSON.parse(saved) as { layout: Layout; fileName?: string };
      if (!layout || !valid(layout)) {
        storage.removeItem(LEGACY_KEY);
        return false;
      }
      // Whether it had been saved to a file wasn't recorded, so assume not.
      const r = await this.keep(layout, { fileName: fileName ?? 'untitled.finndraw.json', unsaved: true });
      if (r.state === 'kept') storage.removeItem(LEGACY_KEY);
      return r.state === 'kept';
    } catch {
      return false;
    }
  }
}

/** Records in a Map, for the tests. `fail` makes a put of more than that many characters throw, as a full quota does. */
export function memoryBackend(fail?: number): KeepBackend & { stores: Record<string, Map<string, unknown>> } {
  const stores: Record<string, Map<string, unknown>> = { kv: new Map(), recent: new Map() };
  return {
    stores,
    async get<T>(s: 'kv' | 'recent', k: string) { return structuredClone(stores[s].get(k)) as T | undefined; },
    async put(s, k, v) {
      if (fail !== undefined && JSON.stringify(v ?? null).length > fail) {
        const e = new Error('The quota has been exceeded.');
        e.name = 'QuotaExceededError';
        throw e;
      }
      stores[s].set(k, structuredClone(v));
    },
    async delete(s, k) { stores[s].delete(k); },
    async all<T>(s: 'kv' | 'recent') { return [...stores[s].values()].map((v) => structuredClone(v)) as T[]; },
  };
}

/** IndexedDB, or null where the browser has none or blocks it. */
export async function indexedDbBackend(name = 'finndraw'): Promise<KeepBackend | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    // A browser that never answers counts as none.
    setTimeout(() => resolve(null), 5000);
    try {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv');
        req.result.createObjectStore('recent');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!db) return null;
  const run = <T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest) =>
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error ?? req.error);
      tx.onabort = () => reject(tx.error ?? req.error ?? new Error('aborted'));
    });
  return {
    get: (s, k) => run(s, 'readonly', (os) => os.get(k)),
    put: (s, k, v) => run(s, 'readwrite', (os) => os.put(v, k)),
    delete: (s, k) => run(s, 'readwrite', (os) => os.delete(k)),
    all: (s) => run(s, 'readonly', (os) => os.getAll()),
  };
}
