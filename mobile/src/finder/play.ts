// Plays a find on Kodi the way the extension's background.js does (playOnKodi):
// through the ShareKodi helper add-on when it is installed (headers, subtitles, playlists
// that exist only in memory), otherwise as Kodi's "url|Header=value" form.
import { uuid } from 'expo';
import { KodiError, KodiSettings, kodiRpc, openVideo } from '../kodi';
import { Found, describe, quality, realKind } from './finds';

// How a queued item is listed: the page title and, as one page gives several, its size.
const queueLabel = (f: Found, title: string) => (title ? [title, quality(f)].filter(Boolean).join(' · ') : describe(f));

const HELPER_ID = 'plugin.video.sharekodi';
const MAX_SUBS_SENT = 8;
// Kodi refuses JSON-RPC requests over 64 KB: stay well under it and send big items in parts.
const STAGE_LIMIT = 48 * 1024;
const PART_LIMIT = 40 * 1024;

export type HelperStatus = { enabled: boolean; version: string };

export async function helperStatus(s: KodiSettings): Promise<HelperStatus> {
  try {
    const r = await kodiRpc(s, 'Addons.GetAddonDetails', { addonid: HELPER_ID, properties: ['enabled', 'version'] });
    return { enabled: !!r?.addon?.enabled, version: r?.addon?.version || '' };
  } catch {
    return { enabled: false, version: '' };
  }
}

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

const utf8Length = (s: string) => new TextEncoder().encode(s).length;

function splitForRpc(text: string): string[] {
  const parts: string[] = [];
  let i = 0;
  while (i < text.length) {
    let n = Math.min(PART_LIMIT, text.length - i);
    while (n > 1 && utf8Length(JSON.stringify(text.slice(i, i + n))) > PART_LIMIT) n = Math.floor(n / 2);
    const c = text.charCodeAt(i + n - 1);
    if (n > 1 && c >= 0xd800 && c <= 0xdbff) n--; // keep surrogate pairs together
    parts.push(text.slice(i, i + n));
    i += n;
  }
  return parts;
}

function versionAtLeast(v: string, min: string) {
  const a = String(v || '0').split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if ((a[k] || 0) !== (b[k] || 0)) return (a[k] || 0) > (b[k] || 0);
  }
  return true;
}

// 32 hex digits from the system's secure generator: the id is what the helper plays.
const newId = () => uuid.v4().replace(/-/g, '').toLowerCase();

async function playViaHelper(s: KodiSettings, f: Found, subs: Found[], version: string, title: string, queue: boolean) {
  const seen = new Set<string>();
  const subtitles = subs
    .filter(x => {
      const key = x.content ? 'c:' + x.content.replace(/\r/g, '').replace(/^\uFEFF/, '').trim() : 'u:' + x.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(-MAX_SUBS_SENT)
    .map(x => ({ url: /^https?:/i.test(x.url) ? x.url : '', lang: x.lang, label: x.label, content: x.content }));

  const id = newId();
  const kind = await realKind(f);
  const data: Record<string, unknown> = {
    id,
    url: f.content ? '' : f.url,
    kind: kind === 'HLS' ? 'hls' : kind === 'DASH' ? 'dash' : 'file',
    headers: headersFor(f),
    subtitles,
    playlist: f.content,
    title,
  };
  // From 1.4.0 the helper applies them when the video starts, also later from the queue.
  const byHelper = versionAtLeast(version, '1.4.0');
  if (byHelper && (s.audioLang || s.subLang)) {
    data.langPrefs = { audioLang: s.audioLang || '', subLang: s.subLang || '', subOnlyIfForeign: s.subOnlyIfForeign !== false };
  }
  const notify = (message: string, d: object) => kodiRpc(s, 'JSONRPC.NotifyAll', { sender: 'sharekodi', message, data: d });

  if (utf8Length(JSON.stringify(data)) > STAGE_LIMIT) {
    if (!versionAtLeast(version, '1.0.2')) {
      throw new KodiError("Bu video büyük; Kodi'deki ShareKodi yardımcısını güncelleyin.");
    }
    const parts = splitForRpc(JSON.stringify(data));
    for (let index = 0; index < parts.length; index++) await notify('stagepart', { id, index, text: parts[index] });
    await notify('stage', { id, parts: parts.length, packed: true });
  } else {
    await notify('stage', data);
  }
  await openVideo(s, `plugin://${HELPER_ID}/?id=${id}`, queue, queueLabel(f, title), byHelper);
}

// queue: add to what Kodi plays next instead of playing now (see openVideo).
export async function playFound(s: KodiSettings, f: Found, subs: Found[], title = '', queue = false) {
  const helper = await helperStatus(s);
  if (helper.enabled) return playViaHelper(s, f, subs, helper.version, title, queue);
  if (!/^https?:\/\//i.test(f.url)) {
    throw new KodiError("Bu video yalnızca bellekte; oynatmak için Ayarlar → Kodi yardımcısı → Kur.");
  }
  const h = headersFor(f);
  const tail = Object.entries(h)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  await openVideo(s, tail ? `${f.url}|${tail}` : f.url, queue, queueLabel(f, title));
}
