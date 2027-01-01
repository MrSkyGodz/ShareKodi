import type { LangChange } from './kodi';
import { langName } from './ui/lang';
import { t } from './i18n';

// What the language preferences changed, worded as in the extension's notification.
export function langNote(changes: LangChange[]): string {
  return changes
    .map(c => {
      const l = langName(c.lang || '');
      if (c.what === 'audio') return t('audio_value', { v: l });
      if (c.what === 'sub') return t('subtitle_value', { v: l });
      if (c.what === 'subOff') return t('subtitle_value', { v: t('off_lower') });
      return t('sub_missing', { l });
    })
    .join(' · ');
}
