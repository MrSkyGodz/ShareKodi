// What the in-app browser found on a page, checked and ranked.
// The page can post anything to the app, so every message is checked here the way the
// extension's bridge.js checks it: only http(s) addresses, blob: only with its playlist text.

import { fetch as streamFetch } from 'expo/fetch';
import { playlistKindOf, sizeReadable, streamHead, videoSize } from './videosize';

export const SUBTITLE = 'Altyazı';
const MAX_CONTENT = 1536 * 1024;
const MAX_FINDS = 200;

export type Kind = 'HLS' | 'DASH' | 'Dosya' | typeof SUBTITLE;

export type Found = {
  url: string;
  kind: Kind;
  how: string;
  note: string;
  lang: string;
  label: string;
  content: string;
  referer: string; // the frame that found it
  ua: string; // the browser's User-Agent, so Kodi asks for the video the same way
  ad: boolean;
  at: number;
};

const str = (v: unknown, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

// Known ad and tracking networks, and ad-looking paths. A match is not dropped,
// only put behind the real streams and marked in the list.
const AD_RE =
  /(^|[./])(doubleclick\.net|googlesyndication\.com|googleadservices\.com|googleads\.|imasdk\.googleapis\.com|adnxs\.com|pubmatic\.com|spotxchange\.com|spotx\.tv|springserve\.com|adsrvr\.org|teads\.tv|smartadserver\.com|innovid\.com|moatads\.com|yandex\.ru\/ads|amazon-adsystem\.com|criteo\.|taboola\.com|outbrain\.com|exoclick\.com|juicyads\.com|trafficjunky\.|adtng\.com|vast\.|vid\.ad)|\/(ads?|adserver|advert|preroll|vast|vpaid)[/._-]/i;

export function isAd(url: string) {
  return AD_RE.test(url);
}

function kindOf(url: string, kind: string): Kind {
  if (kind === 'HLS' || kind === 'DASH' || kind === SUBTITLE) return kind;
  if (/\.m3u8(?:[?#]|$)/i.test(url)) return 'HLS';
  if (/\.mpd(?:[?#]|$)/i.test(url)) return 'DASH';
  return 'Dosya';
}

// Turns one posted message into a Found, or null when it is not one we accept.
export function parseFound(raw: unknown): Found | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.t !== 'found' || typeof m.url !== 'string' || m.url.length > 4096) return null;
  const url = m.url;
  const content = typeof m.content === 'string' && m.content.length <= MAX_CONTENT ? m.content : '';
  if (!/^https?:\/\//i.test(url) && !(url.startsWith('blob:') && content)) return null;
  const referer = str(m.referer, 2048);
  return {
    url,
    kind: kindOf(url, str(m.kind)),
    how: str(m.how),
    note: str(m.note),
    lang: str(m.lang),
    label: str(m.label),
    content,
    referer: /^https?:\/\//i.test(referer) ? referer : '',
    ua: str(m.ua, 512),
    ad: isAd(url) || isAd(referer),
    at: Date.now(),
  };
}

// Adds a find, or upgrades an earlier one with the same address when this one carries
// text or a quality note, as the extension's background.js does.
export function addFound(list: Found[], f: Found): Found[] {
  const i = list.findIndex(x => x.url === f.url && x.kind === f.kind);
  if (i >= 0) {
    const next = list.slice();
    if (f.content && !list[i].content) next[i] = { ...list[i], content: f.content, how: f.how, note: f.note || list[i].note };
    else if (f.note && !list[i].note) next[i] = { ...list[i], note: f.note };
    else return list;
    return next;
  }
  return list.length >= MAX_FINDS ? list : [...list, f];
}

const isStream = (f: Found) => f.kind === 'HLS' || f.kind === 'DASH';

// The extension's order: streams before files, the earliest first (an HLS master
// playlist is fetched before its variants). Ads go last. Memory-only playlists need the helper.
export function ranked(list: Found[], helper: boolean): Found[] {
  const usable = list.filter(f => f.kind !== SUBTITLE && (helper || /^https?:/i.test(f.url)));
  const score = (f: Found) => (f.ad ? 2 : 0) + (isStream(f) ? 0 : 1);
  return usable.map((f, i) => ({ f, i })).sort((a, b) => score(a.f) - score(b.f) || a.i - b.i).map(x => x.f);
}

export const subtitles = (list: Found[]) => list.filter(f => f.kind === SUBTITLE);

// When the hidden search may send on its own: a real stream found and nothing new for a moment,
// or only real files and a longer wait. Ads alone are never sent without asking.
export const QUIET_MS = 2000;
export const FILE_WAIT_MS = 8000;

export function autoPick(list: Found[], helper: boolean, now: number): Found | null {
  const best = ranked(list, helper)[0];
  if (!best || best.ad) return null;
  const last = Math.max(...list.filter(f => f.kind !== SUBTITLE).map(f => f.at));
  if (isStream(best)) return now - last >= QUIET_MS ? best : null;
  const first = Math.min(...list.filter(f => f.kind !== SUBTITLE).map(f => f.at));
  return now - first >= FILE_WAIT_MS && now - last >= QUIET_MS ? best : null;
}

// The list rows read as the extension's popup does: how it was found, and the address
// shortened so the file name stays visible ("cdn.x.net/…/1080p.mp4").
const HOW: Record<string, string> = { 'bellek listesi': 'bellek' };
export const howLabel = (f: Found) => HOW[f.how] ?? f.how;

export function shortUrl(url: string): string {
  if (url.startsWith('blob:')) return 'Bellekteki liste';
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return [u.host, parts.length > 1 ? '…' : '', parts.pop()].filter(Boolean).join('/');
  } catch {
    return url;
  }
}

// Reads bytes of a find the way the page would, outside the page (no CORS).
function rangeReader(f: Found) {
  return async (start: number, end: number, from?: string) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const headers: Record<string, string> = { Range: `bytes=${start}-${end}` };
      if (f.referer) headers.Referer = f.referer;
      if (f.ua) headers['User-Agent'] = f.ua;
      const res = await fetch(from ? new URL(from, f.url).href : f.url, { headers, signal: ctrl.signal }); // from: a playlist's segment
      if (!sizeReadable(res)) {
        ctrl.abort();
        return null;
      }
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}

// A video's picture size, read from the start of the file (or an HLS master playlist) with
// the extension's videosize.js.
export async function readFileNote(f: Found): Promise<string> {
  const size = await videoSize(rangeReader(f));
  return size ? `res=${size.width}x${size.height}` : '';
}

// A find's kind as Kodi must be told it: a "file" that is in fact a playlist is one.
// Its first bytes are read from the stream (expo/fetch: React Native's own fetch can't
// stream), so a server without lengths is read too; the send waits 3 s at most.
export async function realKind(f: Found): Promise<Kind> {
  if (f.kind !== 'Dosya' || !/^https?:/i.test(f.url)) return f.kind;
  const readHead = async (n: number) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const headers: Record<string, string> = { Range: `bytes=0-${n - 1}` };
      if (f.referer) headers.Referer = f.referer;
      if (f.ua) headers['User-Agent'] = f.ua;
      return await streamHead(await streamFetch(f.url, { headers, signal: ctrl.signal }), n);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  return ((await playlistKindOf(readHead)) as Kind) || f.kind;
}

// hook.js notes a playlist's resolution as "res=1920x1080": shown whole, as in the extension's
// list, so wide and portrait videos read right too.
export function quality(f: Found): string {
  return /(?:^|;)res=(\d+x\d+)/.exec(f.note)?.[1] ?? '';
}

export function describe(f: Found): string {
  const q = quality(f);
  if (f.url.startsWith('blob:')) return ['Bellekteki liste', q].filter(Boolean).join(' · ');
  try {
    const u = new URL(f.url);
    const name = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    return [u.host, name, q].filter(Boolean).join(' · ');
  } catch {
    return f.url;
  }
}
