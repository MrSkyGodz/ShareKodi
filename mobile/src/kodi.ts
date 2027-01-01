// Kodi JSON-RPC client. Same requests as the extension's background.js (kodiRpc, openVideo).

import { langPrefsApply } from './langprefs';

export type LangChange = { what: 'audio' | 'sub' | 'subOff' | 'subMissing'; lang?: string };

// The preferences are applied in the background, long after the send returned: the app listens here.
let langListener: (changes: LangChange[]) => void = () => {};
export function onLangApplied(listener: (changes: LangChange[]) => void) {
  langListener = listener;
  return () => {
    langListener = () => {};
  };
}

export type KodiSettings = {
  host: string;
  port: number;
  user: string;
  pass: string;
  https?: boolean; // Kodi (or a proxy in front of it) serves its web port over TLS
  fileSize?: boolean; // read video files' resolution (off only when set to false)
  // Picked once a video has opened, as in the extension: '' keeps what Kodi chose.
  audioLang?: string; // a langprefs.ts LANGS key
  subLang?: string; // a LANGS key, or 'off'
  subOnlyIfForeign?: boolean; // no subtitles when the audio is already in subLang (on unless false)
};

export class KodiError extends Error {}

function base64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

const baseUrl = (s: KodiSettings) => `${s.https ? 'https' : 'http'}://${s.host}:${s.port}`;

export async function kodiRpc<T = any>(s: KodiSettings, method: string, params?: object): Promise<T> {
  if (!s.host) throw new KodiError('Kodi adresi girilmedi.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...authHeaders(s) };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  let res: Response;
  try {
    res = await fetch(`${baseUrl(s)}/jsonrpc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
  } catch {
    throw new KodiError(`Kodi'ye ulaşılamadı (${s.host}:${s.port}). Kodi açık mı, aynı ağda mısınız?`);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new KodiError('Kullanıcı adı veya şifre yanlış.');
  if (!res.ok) throw new KodiError(`Kodi hata döndürdü (HTTP ${res.status}).`);
  const json = await res.json();
  if (json.error) throw new KodiError(json.error.message || 'Kodi komutu reddetti.');
  return json.result as T;
}

export async function kodiVersion(s: KodiSettings): Promise<string> {
  const r = await kodiRpc(s, 'Application.GetProperties', { properties: ['version', 'name'] });
  const v = r?.version || {};
  return `${r?.name || 'Kodi'} ${v.major ?? ''}.${v.minor ?? ''}`.trim();
}

// ---------- links ----------

export function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1, 12) || null;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
      return m ? m[1] : null;
    }
  } catch {
    // not a URL
  }
  return null;
}

const MEDIA_RE = /\.(m3u8|mpd|mp4|m4v|webm|mkv|mov|mp3|aac|flac)(?:[?#]|$)/i;

export type Resolved = { file: string; label: string };

// The web page address in shared text ("Title https://site/page"), or null.
export function pageUrl(raw: string): string | null {
  return raw.trim().match(/https?:\/\/\S+/i)?.[0] ?? null;
}

// The link inside shared text, which often wraps it in a title.
const linkIn = (raw: string) => raw.trim().match(/https?:\/\/\S+/i)?.[0] ?? raw.trim();

// Another app can share text: a plugin:// address would run any Kodi add-on with its
// parameters, so only YouTube's is taken from shared or typed input.
export function blockedLink(raw: string): boolean {
  const url = linkIn(raw);
  return /^plugin:/i.test(url) && !/^plugin:\/\/plugin\.video\.youtube\//i.test(url);
}

// What Kodi should open for a shared link, or null when the page itself has to be searched
// for its video (the in-app browser, src/ui/Finder.tsx).
export function resolveLink(raw: string): Resolved | null {
  if (blockedLink(raw)) return null;
  const url = linkIn(raw);
  const yt = youtubeId(url);
  if (yt) return { file: `plugin://plugin.video.youtube/play/?video_id=${yt}`, label: 'YouTube' };
  if (/^(https?|plugin|rtmp|rtsp):\/\//i.test(url) && (MEDIA_RE.test(url) || /^plugin:/i.test(url))) {
    return { file: url, label: 'Video bağlantısı' };
  }
  return null;
}

// Kodi's video playlist is the queue: what plays now and what comes after it.
// Labels for queued items Kodi can't name yet (a helper item is named once it plays).
const queueLabels = new Map<string, string>();

// Where the video player is in the queue, or null when it isn't playing from it.
async function queuePosition(s: KodiSettings): Promise<number | null> {
  const players: { playerid: number; type: string }[] = await kodiRpc(s, 'Player.GetActivePlayers');
  const p = players.find(x => x.type === 'video');
  if (!p) return null;
  const pr = await kodiRpc(s, 'Player.GetProperties', { playerid: p.playerid, properties: ['playlistid', 'position'] });
  return pr?.playlistid === 1 && pr.position >= 0 ? pr.position : null;
}

// Same order as background.js openVideo: other add-ons' plugin links directly,
// everything else through the video playlist so Kodi reports it as the video player.
// queue: added after what is queued, started at once when nothing plays from the queue.
// Otherwise played now: while the queue plays it takes the current item's place and the
// rest of the queue still follows; with no queue playing it starts a new one.
// One at a time: a second video queued before the first has started would find Kodi idle
// and start a new queue, losing the first.
let opening: Promise<unknown> = Promise.resolve();

// prefsByHelper: the helper applies the language preferences itself (see play.ts).
export function openVideo(s: KodiSettings, file: string, queue = false, label = '', prefsByHelper = false): Promise<void> {
  const p = opening.then(() => openVideoNow(s, file, queue, label, prefsByHelper));
  opening = p.catch(() => {});
  return p;
}

async function openVideoNow(s: KodiSettings, file: string, queue: boolean, label: string, prefsByHelper: boolean) {
  if (label) queueLabels.set(file, label);
  await openNow(s, file, queue);
  if (!queue && !prefsByHelper && (s.audioLang || s.subLang)) {
    const prefs = { audioLang: s.audioLang || '', subLang: s.subLang || '', subOnlyIfForeign: s.subOnlyIfForeign !== false };
    langPrefsApply((m: string, p?: object) => kodiRpc(s, m, p), prefs)
      .then(changes => {
        if (changes.length) langListener(changes as LangChange[]);
      })
      .catch(() => {}); // best effort, in the background
  }
}

async function openNow(s: KodiSettings, file: string, queue: boolean): Promise<void> {
  const isOtherPlugin = /^plugin:/i.test(file) && !/^plugin:\/\/plugin\.video\.sharekodi\//i.test(file);
  // A failed read is not "idle": taking it for one would clear the queue.
  const at = await queuePosition(s);
  if (at != null) {
    if (queue) {
      await kodiRpc(s, 'Playlist.Add', { playlistid: 1, item: { file } });
    } else {
      await kodiRpc(s, 'Playlist.Insert', { playlistid: 1, position: at + 1, item: { file } });
      await kodiRpc(s, 'Player.GoTo', { playerid: 1, to: at + 1 });
      await kodiRpc(s, 'Playlist.Remove', { playlistid: 1, position: at }); // the one it replaced
    }
    return;
  }
  try {
    if (isOtherPlugin && !queue) {
      await kodiRpc(s, 'Player.Open', { item: { file } });
      return;
    }
    await kodiRpc(s, 'Playlist.Clear', { playlistid: 1 }); // what is left from an earlier queue has played
    await kodiRpc(s, 'Playlist.Add', { playlistid: 1, item: { file } });
    await kodiRpc(s, 'Player.Open', { item: { playlistid: 1, position: 0 } });
    await untilQueuePlays(() => queuePosition(s));
  } catch (e) {
    if (queue) throw e;
    await kodiRpc(s, 'Player.Open', { item: { file } });
  }
}

// Player.Open returns before the player runs: the next video waits until the queue plays
// (10 s at most: a video that fails to open doesn't hold the next one for long).
async function untilQueuePlays(position: () => Promise<number | null>) {
  for (let i = 0; i < 40; i++) {
    if ((await position().catch(() => null)) != null) return;
    await new Promise(r => setTimeout(r, 250));
  }
}

export type QueueItem = { position: number; label: string };

// What comes after the current item, while the queue plays.
export async function upNext(s: KodiSettings): Promise<QueueItem[]> {
  const at = await queuePosition(s);
  if (at == null) return [];
  const r = await kodiRpc(s, 'Playlist.GetItems', { playlistid: 1, properties: ['title', 'file'] });
  return (r?.items || []).slice(at + 1).map((it: any, i: number) => ({
    position: at + 1 + i,
    label: queueLabels.get(it.file) || it.title || (/^plugin:/.test(it.file || '') ? '' : it.label) || it.file || 'Video',
  }));
}

export const playQueued = (s: KodiSettings, position: number) => kodiRpc(s, 'Player.GoTo', { playerid: 1, to: position });
export const removeQueued = (s: KodiSettings, position: number) => kodiRpc(s, 'Playlist.Remove', { playlistid: 1, position });
// Everything after the current item, from the end so positions don't shift.
export async function clearUpNext(s: KodiSettings) {
  const items = await upNext(s);
  for (const it of items.reverse()) await removeQueued(s, it.position);
}

// ---------- remote ----------

async function activePlayer(s: KodiSettings): Promise<number | null> {
  const players: { playerid: number; type: string }[] = await kodiRpc(s, 'Player.GetActivePlayers');
  const p = players.find(x => x.type === 'video') ?? players[0];
  return p ? p.playerid : null;
}

async function withPlayer(s: KodiSettings, method: string, extra: object = {}) {
  const id = await activePlayer(s);
  if (id == null) throw new KodiError('Kodi\'de şu an oynayan bir şey yok.');
  await kodiRpc(s, method, { playerid: id, ...extra });
}

// Text for the box Kodi has open (search, a keyboard dialog).
export const sendText = (s: KodiSettings, text: string) => kodiRpc(s, 'Input.SendText', { text, done: true });

export type Track = { index: number; language: string; name: string; channels?: number };

export const setSubtitle = (s: KodiSettings, subtitle: number | 'off' | 'on') =>
  withPlayer(s, 'Player.SetSubtitle', typeof subtitle === 'number' ? { subtitle, enable: true } : { subtitle });
export const setAudio = (s: KodiSettings, stream: number) => withPlayer(s, 'Player.SetAudioStream', { stream });

export const remote = {
  up: (s: KodiSettings) => kodiRpc(s, 'Input.Up'),
  down: (s: KodiSettings) => kodiRpc(s, 'Input.Down'),
  left: (s: KodiSettings) => kodiRpc(s, 'Input.Left'),
  right: (s: KodiSettings) => kodiRpc(s, 'Input.Right'),
  select: (s: KodiSettings) => kodiRpc(s, 'Input.Select'),
  back: (s: KodiSettings) => kodiRpc(s, 'Input.Back'),
  home: (s: KodiSettings) => kodiRpc(s, 'Input.Home'),
  menu: (s: KodiSettings) => kodiRpc(s, 'Input.ContextMenu'),
  info: (s: KodiSettings) => kodiRpc(s, 'Input.Info'),
  playPause: (s: KodiSettings) => withPlayer(s, 'Player.PlayPause'),
  stop: (s: KodiSettings) => withPlayer(s, 'Player.Stop'),
  back30: (s: KodiSettings) => withPlayer(s, 'Player.Seek', { value: { seconds: -30 } }),
  fwd30: (s: KodiSettings) => withPlayer(s, 'Player.Seek', { value: { seconds: 30 } }),
  volUp: (s: KodiSettings) => kodiRpc(s, 'Application.SetVolume', { volume: 'increment' }),
  volDown: (s: KodiSettings) => kodiRpc(s, 'Application.SetVolume', { volume: 'decrement' }),
  mute: (s: KodiSettings) => kodiRpc(s, 'Application.SetMute', { mute: 'toggle' }),
  setVolume: (s: KodiSettings, v: number) => kodiRpc(s, 'Application.SetVolume', { volume: Math.max(0, Math.min(100, Math.round(v))) }),
};

// Jump to an absolute position (dragging the progress bar).
export function seekTo(s: KodiSettings, seconds: number) {
  const t = Math.max(0, Math.round(seconds));
  return withPlayer(s, 'Player.Seek', {
    value: { time: { hours: Math.floor(t / 3600), minutes: Math.floor((t % 3600) / 60), seconds: t % 60, milliseconds: 0 } },
  });
}

export type NowPlaying = {
  title: string;
  time: number;
  total: number; // 0 for live streams
  paused: boolean;
  art: string | null; // Kodi image URL (needs the auth header)
  subtitles: Track[];
  subtitle: number | null; // the subtitle shown, null when off
  audios: Track[];
  audio: number | null;
} | null;

export type KodiStatus = { playing: NowPlaying; volume: number; muted: boolean; next: QueueItem[] };

const secs = (t: any) => (t ? t.hours * 3600 + t.minutes * 60 + t.seconds : 0);

export function authHeaders(s: KodiSettings): Record<string, string> {
  return s.user || s.pass ? { Authorization: 'Basic ' + base64(`${s.user}:${s.pass}`) } : {};
}

// Kodi serves artwork through /image/<the image:// path, URL-encoded>. Kodi's own default icons are skipped.
function artUrl(s: KodiSettings, it: any): string | null {
  const a = it?.art || {};
  const src: string | undefined = a.poster || a.thumb || a['tvshow.poster'] || a.fanart || it?.thumbnail;
  if (!src || /^image:\/\/Default/i.test(src)) return null;
  return `${baseUrl(s)}/image/${encodeURIComponent(src)}`;
}

export async function nowPlaying(s: KodiSettings): Promise<NowPlaying> {
  const id = await activePlayer(s);
  if (id == null) return null;
  const [item, props] = await Promise.all([
    kodiRpc(s, 'Player.GetItem', { playerid: id, properties: ['title', 'showtitle', 'file', 'art', 'thumbnail'] }),
    kodiRpc(s, 'Player.GetProperties', {
      playerid: id,
      properties: ['time', 'totaltime', 'speed', 'subtitles', 'subtitleenabled', 'currentsubtitle', 'audiostreams', 'currentaudiostream'],
    }),
  ]);
  const it = item?.item || {};
  return {
    title: it.title || it.label || it.file || '',
    time: secs(props?.time),
    total: secs(props?.totaltime),
    paused: props?.speed === 0,
    art: artUrl(s, it),
    subtitles: props?.subtitles || [],
    subtitle: props?.subtitleenabled && props.currentsubtitle ? props.currentsubtitle.index : null,
    audios: props?.audiostreams || [],
    audio: props?.currentaudiostream ? props.currentaudiostream.index : null,
  };
}

export async function kodiStatus(s: KodiSettings): Promise<KodiStatus> {
  const [playing, app, next] = await Promise.all([
    nowPlaying(s),
    kodiRpc(s, 'Application.GetProperties', { properties: ['volume', 'muted'] }),
    upNext(s).catch(() => []),
  ]);
  return { playing, volume: app?.volume ?? 0, muted: !!app?.muted, next };
}
