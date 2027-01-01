import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { EMPTY_STORE, KodiStore, SavedKodi, readStore, removeKodi, selectedKodi, upsertKodi } from './lists';

const KEY = 'sharekodi.kodis';
const OLD_KEY = 'sharekodi.settings'; // the single connection, before there could be several

async function read(): Promise<KodiStore> {
  const raw = await AsyncStorage.getItem(KEY);
  const oldRaw = raw == null ? await AsyncStorage.getItem(OLD_KEY) : null;
  const { store, migrated } = readStore(raw, oldRaw);
  if (migrated) {
    // the old copy (with its password) goes only once the new one is written
    await AsyncStorage.setItem(KEY, JSON.stringify(store))
      .then(() => AsyncStorage.removeItem(OLD_KEY))
      .catch(() => {});
  }
  return store;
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
    setStore(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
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
