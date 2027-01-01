// Language names and track labels in the app's language.
import type { Track } from '../kodi';
import { LANGS, langKey } from '../langprefs';
import { Key, t } from '../i18n';

export const LANG_KEYS = Object.keys(LANGS);

export function langName(code: string): string {
  const k = langKey(code);
  if (!k || k === 'und' || k === 'unk') return '';
  return k in LANGS ? t(`lang_${k}` as Key) : k.toUpperCase();
}

// What a track is called: its language, or its own name, or its number; its name too when it says more.
export function trackLabel(track: Track, n: number): { label: string; detail?: string } {
  const lang = langName(track.language);
  const name = String(track.name || '').trim();
  const detail = [name && name.toLowerCase() !== lang.toLowerCase() ? name : '', track.channels ? t('channels', { n: track.channels }) : '']
    .filter(Boolean)
    .join(', ');
  return { label: lang || name || t('track_n', { n }), detail: detail || undefined };
}
