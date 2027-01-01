// Favourite sites, kept on this phone only, and the page last open in the in-app browser.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { addFavorite } from './lists';

const KEY = 'sharekodi.favorites';

let favorites: string[] | null = null;
let reading: Promise<void> | null = null;
const listeners = new Set<(v: string[]) => void>();

async function load(): Promise<string[]> {
  await (reading ??= AsyncStorage.getItem(KEY)
    .then(raw => {
      favorites = JSON.parse(raw || '[]');
    })
    .catch(() => {
      favorites = [];
    }));
  return favorites!;
}

function publish(next: string[]) {
  favorites = next;
  listeners.forEach(fn => fn(next));
  AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

export async function saveFavorite(url: string) {
  publish(addFavorite(await load(), url));
}

export async function removeFavorite(url: string) {
  publish((await load()).filter(u => u !== url));
}

export function useFavorites() {
  const [list, setList] = useState<string[]>(favorites ?? []);
  useEffect(() => {
    listeners.add(setList);
    load().then(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  return list;
}

let lastPage = '';
export const noteBrowsed = (url: string) => {
  lastPage = url;
};
export const lastBrowsed = () => lastPage;
