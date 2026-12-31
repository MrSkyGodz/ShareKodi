import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { KodiSettings } from './kodi';

const KEY = 'sharekodi.settings';
export const DEFAULTS: KodiSettings = { host: '', port: 8080, user: 'kodi', pass: '' };

export function useSettings() {
  const [settings, setSettings] = useState<KodiSettings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then(raw => raw && setSettings({ ...DEFAULTS, ...JSON.parse(raw) }))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const save = async (next: KodiSettings) => {
    setSettings(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  };

  return { settings, save, loaded };
}
