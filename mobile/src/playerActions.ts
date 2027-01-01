// Player calls that only the "playing" tab needs.
import { KodiError, KodiSettings, kodiEnv, kodiRpc } from './kodi';
import * as core from './kodicore';
import { linkFrom } from './pure';
import { t } from './i18n';

// The speed last chosen here, kept while the tab is closed (Kodi does not report a tempo).
let chosen = { item: '', value: 1 };
export const chosenSpeed = () => chosen;
export const keepSpeed = (next: typeof chosen) => (chosen = next);

async function videoPlayer(s: KodiSettings): Promise<number> {
  const players: { playerid: number; type: string }[] = await kodiRpc(s, 'Player.GetActivePlayers');
  const p = players.find(x => x.type === 'video') ?? players[0];
  if (!p) throw new KodiError(t('err_nothing_playing'));
  return p.playerid;
}

export async function currentSpeed(s: KodiSettings): Promise<number> {
  const playerid = await videoPlayer(s);
  return (await kodiRpc(s, 'Player.GetProperties', { playerid, properties: ['speed'] }))?.speed ?? 1;
}

// The shared setSpeed (kodicore.js) turns on "Sync playback to display" when a tempo needs it:
// resolves to true then.
export async function setPlaybackSpeed(s: KodiSettings, value: number): Promise<boolean> {
  const playerid = await videoPlayer(s);
  return core.setSpeed(kodiEnv(s), playerid, value).catch((e: { code?: string }) => {
    throw e?.code === 'tempo_unsupported' ? new KodiError(t('err_tempo')) : e;
  });
}

// Next / previous chapter; Kodi takes a big step where the video has no chapters.
export const chapterStep = (s: KodiSettings, dir: 'next' | 'previous') =>
  kodiRpc(s, 'Input.ExecuteAction', { action: dir === 'next' ? 'chapterorbigstepforward' : 'chapterorbigstepback' });

export async function playingLink(s: KodiSettings): Promise<string> {
  const playerid = await videoPlayer(s);
  const r = await kodiRpc(s, 'Player.GetItem', { playerid, properties: ['file'] });
  return linkFrom(r?.item?.file || '');
}
