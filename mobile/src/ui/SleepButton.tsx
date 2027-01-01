import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { helperStatus } from '../finder/play';
import { setSleep } from '../kodi';
import { SLEEP_HELPER, versionAtLeast } from '../kodicore';
import type { SavedKodi } from '../lists';
import { Sleep, chosenSleep, keepSleep } from '../sleep';
import { Picker } from './Picker';
import { TrackButton } from './TrackButton';

const MINUTES = [15, 30, 45, 60, 90];
const AT_END = -1;

// remaining: seconds left of what plays, 0 for a live stream.
export function SleepButton({ s, remaining, onError }: { s: SavedKodi; remaining: number; onError: (text: string) => void }) {
  const [sleep, setChosen] = useState<Sleep | null>(() => chosenSleep(s.id));
  const [menu, setMenu] = useState(false);

  // Back to off once the time is up.
  useEffect(() => {
    if (!sleep) return;
    const t = setTimeout(() => setChosen(keepSleep(s.id, null)), Math.max(0, sleep.until - Date.now()));
    return () => clearTimeout(t);
  }, [sleep, s.id]);

  const open = async () => {
    const helper = await helperStatus(s);
    if (helper.enabled && versionAtLeast(helper.version, SLEEP_HELPER)) setMenu(true);
    else {
      Alert.alert(
        'Uyku zamanlayıcı',
        `Bunun için Kodi'deki ShareKodi Helper ${SLEEP_HELPER} ya da üstü gerekiyor. Yardımcıyı Ayarlar'dan kurun ya da Kodi'de güncelleyin.`,
      );
    }
  };

  const pick = async (value: number) => {
    const minutes = value === AT_END ? Math.min(600, Math.max(1, Math.ceil(remaining / 60))) : value; // 600: the helper's most
    const label = value === AT_END ? 'Video sonu' : `${value} dk`;
    try {
      await setSleep(s, minutes);
      setChosen(keepSleep(s.id, minutes ? { value, label, until: Date.now() + minutes * 60000 } : null));
    } catch (e: any) {
      onError(e.message);
    }
  };

  return (
    <>
      <TrackButton compact icon="moon-outline" label={sleep?.label ?? ''} a11y={`Uyku zamanlayıcı: ${sleep?.label ?? 'kapalı'}`} onPress={open} />
      {menu ? (
        <Picker<number>
          title="Uyku zamanlayıcı"
          value={sleep?.value ?? 0}
          options={[
            { value: 0, label: 'Kapalı' },
            ...MINUTES.map(m => ({ value: m, label: `${m} dk` })),
            ...(remaining > 0 ? [{ value: AT_END, label: 'Bu video bitince' }] : []),
          ]}
          onPick={pick}
          onClose={() => setMenu(false)}
        />
      ) : null}
    </>
  );
}
