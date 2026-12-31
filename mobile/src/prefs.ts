import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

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
