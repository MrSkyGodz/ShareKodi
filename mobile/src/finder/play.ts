// Plays a find on Kodi the way the extension's background.js does (playOnKodi):
// through the ShareKodi helper add-on when it is installed (headers, subtitles, playlists
// that exist only in memory), otherwise as Kodi's "url|Header=value" form.
import { uuid } from 'expo';
import { KodiError, KodiSettings, kodiEnv, openVideo } from '../kodi';
import * as core from '../kodicore';
import { Found, describe, quality, realKind } from './finds';
import { uniqueSubtitles } from './findsCore';
import { t } from '../i18n';

// How a queued item is listed: the page title and, as one page gives several, its size.
const queueLabel = (f: Found, title: string) => (title ? [title, quality(f)].filter(Boolean).join(' · ') : describe(f));

export type HelperStatus = { enabled: boolean; version: string };

export const helperStatus = (s: KodiSettings): Promise<HelperStatus> => core.helperStatus(kodiEnv(s));

function headersFor(f: Found): Record<string, string> {
  const h: Record<string, string> = {};
  if (f.ua) h['User-Agent'] = f.ua;
  if (f.referer) {
    h.Referer = f.referer;
    try {
      h.Origin = new URL(f.referer).origin;
    } catch {}
  }
  return h;
}

// 32 hex digits from the system's secure generator: the id is what the helper plays.
const newId = () => uuid.v4().replace(/-/g, '').toLowerCase();

async function playViaHelper(s: KodiSettings, f: Found, subs: Found[], version: string, title: string, queue: boolean, image: string) {
  const data = core.stagePayload({
    id: newId(),
    url: f.url,
    content: f.content,
    kind: await realKind(f),
    headers: headersFor(f),
    subtitles: uniqueSubtitles(subs),
    title,
    image,
    prefs: { audioLang: s.audioLang || '', subLang: s.subLang || '', subOnlyIfForeign: s.subOnlyIfForeign !== false },
    version,
  });
  const file = await core.stage(kodiEnv(s), data, version, () => {
    throw new KodiError(t('err_helper_update'));
  });
  await openVideo(s, file, queue, queueLabel(f, title), core.helperAppliesPrefs(version));
}

// queue: add to what Kodi plays next instead of playing now (see openVideo).
export async function playFound(s: KodiSettings, f: Found, subs: Found[], title = '', queue = false, image = '') {
  const helper = await helperStatus(s);
  if (helper.enabled) return playViaHelper(s, f, subs, helper.version, title, queue, image);
  if (!/^https?:\/\//i.test(f.url)) {
    throw new KodiError(t('err_memory_only'));
  }
  const h = headersFor(f);
  const tail = Object.entries(h)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  await openVideo(s, tail ? `${f.url}|${tail}` : f.url, queue, queueLabel(f, title));
}
