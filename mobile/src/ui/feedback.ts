import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

// A light tick for each command the phone sends, so the remote can be used without looking.
export const tick = () => {
  if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {});
};
export const bump = () => {
  if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

export function clock(s: number) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
