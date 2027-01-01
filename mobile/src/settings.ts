import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { EMPTY_STORE, KodiStore, SavedKodi, readStore, removeKodi, selectedKodi, upsertKodi } from './lists';

const KEY = 'sharekodi.kodis';
const OLD_KEY = 'sharekodi.settings'; // the single connection, before there could be several

// Passwords live in the Keychain / Keystore; the list in AsyncStorage keeps them empty.
const passKey = (id: string) => 'sharekodi.pass.' + id.replace(/[^\w.-]/g, '_');

async function persist(store: KodiStore, gone: string[] = []) {
  for (const k of store.list) {
    if (k.pass) await SecureStore.setItemAsync(passKey(k.id), k.pass);
    else await SecureStore.deleteItemAsync(passKey(k.id));
  }
  for (const id of gone) await SecureStore.deleteItemAsync(passKey(id));
  await AsyncStorage.setItem(KEY, JSON.stringify({ ...store, list: store.list.map(k => ({ ...k, pass: '' })) }));
}

async function read(): Promise<KodiStore> {
  const raw = await AsyncStorage.getItem(KEY);
  const oldRaw = raw == null ? await AsyncStorage.getItem(OLD_KEY) : null;
  const { store, migrated } = readStore(raw, oldRaw);
  // a password still in AsyncStorage (older versions) moves to secure storage
  if (migrated || store.list.some(k => k.pass)) {
    // the old copy (with its password) goes only once the new one is written
    await persist(store)
      .then(() => AsyncStorage.removeItem(OLD_KEY))
      .catch(() => {});
  }
  const list = await Promise.all(
    store.list.map(async k => ({ ...k, pass: k.pass || (await SecureStore.getItemAsync(passKey(k.id))) || '' })),
  );
  return { ...store, list };
}

export function useSettings() {
  const [store, setStore] = useState<KodiStore>(EMPTY_STORE);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    read()
      .then(setStore)
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const write = async (next: KodiStore) => {
    const gone = store.list.filter(k => !next.list.some(n => n.id === k.id)).map(k => k.id);
    setStore(next);
    await persist(next, gone);
  };

  return {
    settings: selectedKodi(store), // the same object until the store changes
    kodis: store.list,
    loaded,
    save: (k: SavedKodi) => write(upsertKodi(store, k, Date.now().toString(36))),
    select: (id: string) => write({ ...store, selected: id }),
    remove: (id: string) => write(removeKodi(store, id)),
  };
}
