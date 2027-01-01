import type { LangChange } from './kodi';
import { langName } from './ui/lang';

// What the language preferences changed, worded as in the extension's notification.
export function langNote(changes: LangChange[]): string {
  return changes
    .map(c => {
      const l = langName(c.lang || '');
      if (c.what === 'audio') return `Ses: ${l}`;
      if (c.what === 'sub') return `Altyazı: ${l}`;
      if (c.what === 'subOff') return 'Altyazı: kapalı';
      return `Kodi'de ${l} altyazı yok`;
    })
    .join(' · ');
}
