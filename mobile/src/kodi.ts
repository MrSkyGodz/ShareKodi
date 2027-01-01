// Kodi JSON-RPC client. Same requests as the extension's background.js (kodiRpc, openVideo).

import * as core from './kodicore';
import { langPrefsApply } from './langprefs';
import { t } from './i18n';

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

export const baseUrl = (s: KodiSettings) => `${s.https ? 'https' : 'http'}://${s.host}:${s.port}`;

export async function kodiRpc<T = any>(s: KodiSettings, method: string, params?: object): Promise<T> {
  if (!s.host) throw new KodiError(t('err_no_host'));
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
    throw new KodiError(t('err_unreachable', { host: `${s.host}:${s.port}` }));
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new KodiError(t('err_auth'));
  if (!res.ok) throw new KodiError(t('err_http', { status: res.status }));
  const json = await res.json();
  if (json.error) throw new KodiError(json.error.message || t('err_rejected'));
  return json.result as T;
}

export async function kodiVersion(s: KodiSettings): Promise<string> {
  const r = await kodiRpc(s, 'Application.GetProperties', { properties: ['version', 'name'] });
  const v = r?.version || {};
  return `${r?.name || 'Kodi'} ${v.major ?? ''}.${v.minor ?? ''}`.trim();
}

// ---------- links ----------

export const youtubeId: (url: string) => string | null = core.youtubeId;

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
    return { file: url, label: t('video_link') };
  }
  return null;
}

// ---------- queue ----------
// The queue and the hand-over to the helper are in kodicore.js, shared with the extension.

// Labels for queued items Kodi can't name yet (a helper item is named once it plays).
const queueLabels = new Map<string, string>();

export const kodiEnv = (s: KodiSettings) => ({
  rpc: (method: string, params?: object) => kodiRpc(s, method, params),
  setLabel: (file: string, label: string) => queueLabels.set(file, label),
  getLabels: () => Object.fromEntries(queueLabels),
  queuePluginError: () => new KodiError(t('err_queue_plugin')),
  blockedPluginError: () => new KodiError(t('blocked_plugin')),
});

// See kodicore.js openVideo. prefsByHelper: the helper applies the language preferences itself
// (see play.ts); otherwise they are applied here, once the video has opened.
export async function openVideo(s: KodiSettings, file: string, queue = false, label = '', prefsByHelper = false): Promise<void> {
  await core.openVideo(kodiEnv(s), file, queue, label);
  if (!queue && !prefsByHelper && (s.audioLang || s.subLang)) {
    const prefs = { audioLang: s.audioLang || '', subLang: s.subLang || '', subOnlyIfForeign: s.subOnlyIfForeign !== false };
    langPrefsApply((m: string, p?: object) => kodiRpc(s, m, p), prefs)
      .then(changes => {
        if (changes.length) langListener(changes as LangChange[]);
      })
      .catch(() => {}); // best effort, in the background
  }
}

export type QueueItem = { position: number; label: string };

export const upNext = (s: KodiSettings): Promise<QueueItem[]> => core.upNext(kodiEnv(s));
export const playQueued = (s: KodiSettings, position: number): Promise<unknown> => core.playQueued(kodiEnv(s), position);
export const removeQueued = (s: KodiSettings, position: number): Promise<unknown> => core.removeQueued(kodiEnv(s), position);
export const clearUpNext = (s: KodiSettings): Promise<void> => core.clearUpNext(kodiEnv(s));

// Minutes until Kodi stops (0: off), by the helper (SLEEP_HELPER or newer).
export const setSleep = (s: KodiSettings, minutes: number) => core.setSleep(kodiEnv(s), minutes);

// A subtitle file (base64) for the video playing now; see kodicore.js.
export const sendSubtitleFile = (s: KodiSettings, name: string, base64: string): Promise<void> =>
  core.sendSubtitleFile(kodiEnv(s), name, base64).catch((e: { code?: string; message?: string }) => {
    const words: Record<string, string> = {
      too_big: t('sub_too_big'),
      nothing_playing: t('err_nothing_playing'),
      old_helper: t('sub_need_helper', { v: core.SUBTITLE_HELPER }),
    };
    throw e?.code && words[e.code] ? new KodiError(words[e.code]) : e;
  });

// What is remembered about the Kodi in use: forgotten when another one is chosen.
export const resetKodiState = () => queueLabels.clear();

// ---------- remote ----------

async function activePlayer(s: KodiSettings): Promise<number | null> {
  const players: { playerid: number; type: string }[] = await kodiRpc(s, 'Player.GetActivePlayers');
  const p = players.find(x => x.type === 'video') ?? players[0];
  return p ? p.playerid : null;
}

async function needPlayer(s: KodiSettings) {
  const id = await activePlayer(s);
  if (id == null) throw new KodiError(t('err_nothing_playing'));
  return id;
}

async function withPlayer(s: KodiSettings, method: string, extra: object = {}) {
  await kodiRpc(s, method, { playerid: await needPlayer(s), ...extra });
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
  previousItem: async (s: KodiSettings) => core.previousItem(kodiEnv(s), await needPlayer(s)),
  nextItem: async (s: KodiSettings) => core.nextItem(kodiEnv(s), await needPlayer(s)),
  fwd30: (s: KodiSettings) => withPlayer(s, 'Player.Seek', { value: { seconds: 30 } }),
  volUp: (s: KodiSettings) => kodiRpc(s, 'Application.SetVolume', { volume: 'increment' }),
  volDown: (s: KodiSettings) => kodiRpc(s, 'Application.SetVolume', { volume: 'decrement' }),
  mute: (s: KodiSettings) => kodiRpc(s, 'Application.SetMute', { mute: 'toggle' }),
  setVolume: (s: KodiSettings, v: number) => kodiRpc(s, 'Application.SetVolume', { volume: Math.max(0, Math.min(100, Math.round(v))) }),
};

// Jump to an absolute position (dragging the progress bar).
export function seekTo(s: KodiSettings, seconds: number) {
  const at = Math.max(0, Math.round(seconds));
  return withPlayer(s, 'Player.Seek', {
    value: { time: { hours: Math.floor(at / 3600), minutes: Math.floor((at % 3600) / 60), seconds: at % 60, milliseconds: 0 } },
  });
}

export type NowPlaying = {
  title: string;
  file: string;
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
    file: it.file || '',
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
