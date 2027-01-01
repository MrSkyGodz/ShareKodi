import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export const getPref = (key: string) => AsyncStorage.getItem(`sharekodi.${key}`).catch(() => null);

// How long history is kept, in hours (0: not kept), as the extension's historyHours.
export const HISTORY_HOURS_KEY = 'historyHours';
export const HISTORY_HOURS_DEFAULT = '720'; // 30 days: an update must not wipe older history
export const HISTORY_KEEP = [
  { value: '0', label: 'Tutma' },
  { value: '1', label: '1 saat' },
  { value: '24', label: '1 gün' },
  { value: '168', label: '7 gün' },
  { value: '720', label: '30 gün' },
];

// A small remembered choice (like the remote's touchpad/keys mode).
export function usePref<T extends string>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    AsyncStorage.getItem(`sharekodi.${key}`)
      .then(v => v && setValue(v as T))
      .catch(() => {});
  }, [key]);
  const set = (v: T) => {
    setValue(v);
    AsyncStorage.setItem(`sharekodi.${key}`, v).catch(() => {});
  };
  return [value, set] as const;
}
