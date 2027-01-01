// Player calls that only the "playing" tab needs.
import { KodiError, KodiSettings, kodiRpc } from './kodi';
import { linkFrom } from './pure';

// The speed last chosen here, kept while the tab is closed (Kodi does not report a tempo).
let chosen = { item: '', value: 1 };
export const chosenSpeed = () => chosen;
export const keepSpeed = (next: typeof chosen) => (chosen = next);

async function videoPlayer(s: KodiSettings): Promise<number> {
  const players: { playerid: number; type: string }[] = await kodiRpc(s, 'Player.GetActivePlayers');
  const p = players.find(x => x.type === 'video') ?? players[0];
  if (!p) throw new KodiError("Kodi'de şu an oynayan bir şey yok.");
  return p.playerid;
}

export async function currentSpeed(s: KodiSettings): Promise<number> {
  const playerid = await videoPlayer(s);
  return (await kodiRpc(s, 'Player.GetProperties', { playerid, properties: ['speed'] }))?.speed ?? 1;
}

// SetTempo keeps the sound (Kodi 19+), but Kodi ignores it without a word unless "Sync playback
// to display" is on; then only 1x and 2x work, as plain play speeds (no sound at 2x).
export async function setPlaybackSpeed(s: KodiSettings, value: number) {
  const playerid = await videoPlayer(s);
  const now = (await kodiRpc(s, 'Player.GetProperties', { playerid, properties: ['speed'] }))?.speed;
  if (Math.abs(now) > 1 || now < 0) await kodiRpc(s, 'Player.SetSpeed', { playerid, speed: 1 }); // out of fast forward / rewind
  const sync = (await kodiRpc(s, 'Settings.GetSettingValue', { setting: 'videoplayer.usedisplayasclock' }).catch(() => null))?.value;
  if (sync === true) await kodiRpc(s, 'Player.SetTempo', { playerid, tempo: value });
  else if (value === 1 || value === 2) await kodiRpc(s, 'Player.SetSpeed', { playerid, speed: value });
  else throw new KodiError("Bu hız için Kodi'de Ayarlar → Oynatıcı → Videolar → 'Oynatmayı ekrana eşitle' açık olmalı.");
}

// Next / previous chapter; Kodi takes a big step where the video has no chapters.
export const chapterStep = (s: KodiSettings, dir: 'next' | 'previous') =>
  kodiRpc(s, 'Input.ExecuteAction', { action: dir === 'next' ? 'chapterorbigstepforward' : 'chapterorbigstepback' });

export async function playingLink(s: KodiSettings): Promise<string> {
  const playerid = await videoPlayer(s);
  const r = await kodiRpc(s, 'Player.GetItem', { playerid, properties: ['file'] });
  return linkFrom(r?.item?.file || '');
}
