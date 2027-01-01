// Saved Kodis and favourite sites, as plain data (no React Native imports, so they can be
// checked with plain node).
import type { KodiSettings } from './kodi';

export type SavedKodi = KodiSettings & { id: string; name?: string };
export type KodiStore = { list: SavedKodi[]; selected: string };

export const EMPTY_STORE: KodiStore = { list: [], selected: '' };
export const DEFAULTS: SavedKodi = { id: '', host: '', port: 8080, user: 'kodi', pass: '' };

export const kodiName = (k: SavedKodi) => k.name || k.host;

const parse = (raw: string | null): any => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// The stored list. Only when there is none yet is the single connection of older versions
// (oldRaw) taken over; an emptied list stays empty.
export function readStore(raw: string | null, oldRaw: string | null): { store: KodiStore; migrated: boolean } {
  if (raw != null) {
    const s = parse(raw);
    return { store: Array.isArray(s?.list) ? s : EMPTY_STORE, migrated: false };
  }
  const old = parse(oldRaw);
  if (!old?.host) return { store: EMPTY_STORE, migrated: false };
  return { store: { list: [{ ...DEFAULTS, ...old, id: '1' }], selected: '1' }, migrated: true };
}

export const selectedKodi = (s: KodiStore) => s.list.find(k => k.id === s.selected) ?? s.list[0] ?? DEFAULTS;

// Updates the entry with this id (or, for a new one, the entry at the same address) or adds
// it; it gets selected.
export function upsertKodi(s: KodiStore, k: SavedKodi, newId: string): KodiStore {
  const at =
    s.list.find(x => x.id === k.id) ?? s.list.find(x => x.host.toLowerCase() === k.host.toLowerCase() && x.port === k.port);
  const id = at?.id ?? newId;
  const entry = { ...k, id, name: k.name || (k.id ? undefined : at?.name) };
  return { list: at ? s.list.map(x => (x === at ? entry : x)) : [...s.list, entry], selected: id };
}

export function removeKodi(s: KodiStore, id: string): KodiStore {
  const list = s.list.filter(k => k.id !== id);
  return { list, selected: s.selected === id ? (list[0]?.id ?? '') : s.selected };
}

// ---------- favourite sites: addresses, newest first ----------

export const FAVORITES_MAX = 30;

// Past the cap the oldest one goes. The same address (a trailing "/" aside) is kept once.
export function addFavorite(list: string[], url: string) {
  const key = (u: string) => u.replace(/\/+$/, '');
  return [url, ...list.filter(u => key(u) !== key(url))].slice(0, FAVORITES_MAX);
}
