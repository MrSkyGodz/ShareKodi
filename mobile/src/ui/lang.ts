// Language names for the app's Turkish UI; the extension words them through i18n.js.
import type { Track } from '../kodi';
import { LANGS, langKey } from '../langprefs';

const NAMES: Record<string, string> = {
  tr: 'Türkçe',
  en: 'İngilizce',
  de: 'Almanca',
  fr: 'Fransızca',
  es: 'İspanyolca',
  it: 'İtalyanca',
  ru: 'Rusça',
  ar: 'Arapça',
  ja: 'Japonca',
  ko: 'Korece',
  pt: 'Portekizce',
  nl: 'Felemenkçe',
};

export const LANG_KEYS = Object.keys(LANGS);

export function langName(code: string): string {
  const k = langKey(code);
  if (!k || k === 'und' || k === 'unk') return '';
  return NAMES[k] || k.toUpperCase();
}

// What a track is called: its language, or its own name, or its number; its name too when it says more.
export function trackLabel(t: Track, n: number): { label: string; detail?: string } {
  const lang = langName(t.language);
  const name = String(t.name || '').trim();
  const detail = [name && name.toLowerCase() !== lang.toLowerCase() ? name : '', t.channels ? `${t.channels} kanal` : '']
    .filter(Boolean)
    .join(', ');
  return { label: lang || name || `${n}. kanal`, detail: detail || undefined };
}
