import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { Found } from './finder/finds';
import { HISTORY_HOURS_DEFAULT, HISTORY_HOURS_KEY, getPref } from './prefs';
import { pruneVisits } from './pure';

// What was opened and found, by visit, kept on this phone only, like the extension's history.
// A visit is a page searched in the in-app browser (with what it found) or a link sent as is.
export type Visit = { id: number; page: string; title: string; at: number; items: Found[] };

const KEY = 'sharekodi.history';
const MAX_VISITS = 50;
const MAX_CONTENT = 256 * 1024; // a memory playlist's text, past this the find is not kept

let visits: Visit[] | null = null;
let hours = Number(HISTORY_HOURS_DEFAULT);
let reading: Promise<void> | null = null;
const listeners = new Set<(v: Visit[]) => void>();

async function read() {
  hours = Number((await getPref(HISTORY_HOURS_KEY)) ?? HISTORY_HOURS_DEFAULT);
  try {
    visits = JSON.parse((await AsyncStorage.getItem(KEY)) || '[]');
  } catch {
    visits = [];
  }
}

// The kept visits: what has grown too old is dropped (and removed from storage) on every read.
async function load(): Promise<Visit[]> {
  await (reading ??= read());
  const kept = pruneVisits(visits!, hours, Date.now());
  if (kept.length !== visits!.length) publish(kept);
  return visits!;
}

function publish(next: Visit[]) {
  visits = next;
  listeners.forEach(fn => fn(next));
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

// Adds a visit, or replaces the one with the same id (its finds grow while the page is open).
export async function saveVisit(v: Visit) {
  const items = v.items.filter(f => !f.ad && (!f.content || f.content.length <= MAX_CONTENT) && (f.content || !f.url.startsWith('blob:')));
  const rest = (await load()).filter(x => x.id !== v.id);
  publish(pruneVisits([{ ...v, items }, ...rest], hours, Date.now()).slice(0, MAX_VISITS));
}

export async function clearHistory() {
  await load();
  publish([]);
}

// A new kept time, applied at once (the setting itself is saved by the caller).
export async function applyRetention(next: number) {
  await load();
  hours = next;
  await load();
}

export function useHistory() {
  const [list, setList] = useState<Visit[]>(visits ?? []);
  useEffect(() => {
    listeners.add(setList);
    load().then(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  return list;
}
