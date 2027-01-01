// ShareKodi — sending to Kodi: the queue, and handing a video to the helper add-on. Shared by
// the extension (background.js, through importScripts) and the phone app (copied by
// mobile/scripts/sync-hook.mjs).
//
// env is what differs between them:
//   rpc(method, params)    resolves to the call's result
//   setLabel(file, label), getLabels() -> { file: label }   queued items' names (queue calls)
//   queuePluginError()     the Error for a YouTube link sent to the queue
//   blockedPluginError()   the Error for any other add-on's link
// One namespace: importScripts puts every top-level name into background.js's scope.
const KodiCore = (() => {
  const HELPER_ID = 'plugin.video.sharekodi';
  const SLEEP_HELPER = '1.5.0'; // the first helper with a sleep timer
  const QUEUE_PLUGIN_HELPER = '1.5.1'; // the first helper that queues YouTube links
  const SUBTITLE_HELPER = '1.5.2'; // the first helper that takes subtitle files
  const MAX_SUB_BYTES = 1536 * 1024; // as the helper's MAX_SUB_BYTES
  const MAX_SUBS_SENT = 8;
  // Kodi refuses JSON-RPC requests over 64 KB (MAX_HTTP_POST_SIZE); stay well under it.
  const STAGE_LIMIT = 48 * 1024;
  const PART_LIMIT = 40 * 1024;

  function youtubeId(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^(www|m|music)\./, '');
      if (host === 'youtu.be') return u.pathname.slice(1, 12) || null;
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/watch') return u.searchParams.get('v');
        return u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1] || null;
      }
    } catch { /* not a URL */ }
    return null;
  }

  // ---------- queue ----------
  // Kodi's video playlist is the queue: what plays now and what comes after it.

  // Where the video player is in it, or null when it isn't playing from it.
  async function queuePosition(env) {
    const players = await env.rpc('Player.GetActivePlayers');
    const p = (players || []).find(x => x.type === 'video');
    if (!p) return null;
    const pr = await env.rpc('Player.GetProperties', { playerid: p.playerid, properties: ['playlistid', 'position'] });
    return pr?.playlistid === 1 && pr.position >= 0 ? pr.position : null;
  }

  // Player.Open returns before the player runs: the next video waits until the queue plays
  // (10 s at most: a video that fails to open doesn't hold the next one for long).
  async function untilQueuePlays(env) {
    for (let i = 0; i < 40; i++) {
      if ((await queuePosition(env).catch(() => null)) != null) return;
      await new Promise(r => setTimeout(r, 250));
    }
  }

  // queue: added after what is queued, started at once when nothing plays from the queue.
  // Otherwise played now: while the queue plays it takes the current item's place and the
  // rest of the queue still follows; with no queue playing it starts a new one.
  // Open through the video playlist: with a bare Player.Open of a plugin address Kodi may keep
  // the music playlist current; it then reports the video player as player 0, and subtitle and
  // audio commands fail ("Failed to execute method").
  // One at a time: a second video queued before the first has started would find Kodi idle
  // and start a new queue, losing the first.
  let opening = Promise.resolve();
  function openVideo(env, file, queue = false, label = '') {
    const p = opening.then(() => openVideoNow(env, file, queue, label));
    opening = p.catch(() => {});
    return p;
  }

  async function openVideoNow(env, file, queue, label) {
    // A plugin:// address runs a Kodi add-on with whatever parameters it carries: only the
    // helper's and YouTube's are opened.
    const plugin = /^plugin:/i.test(file) && !/^plugin:\/\/plugin\.video\.sharekodi\//i.test(file);
    if (plugin && !/^plugin:\/\/plugin\.video\.youtube\//i.test(file)) throw env.blockedPluginError();
    // YouTube's are opened directly: adding them to a playlist makes Kodi run the add-on just
    // to list the item, which can hang it. Queued, they go through the helper (1.5.1+), which
    // hands Kodi the YouTube address only when the item plays.
    if (plugin) {
      if (!queue) return env.rpc('Player.Open', { item: { file } });
      const h = await helperStatus(env);
      if (!h.enabled || !versionAtLeast(h.version, QUEUE_PLUGIN_HELPER)) throw env.queuePluginError();
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      await notify(env, 'stage', { id, kind: 'plugin', url: file, title: label || '' });
      file = `plugin://${HELPER_ID}/?id=${id}`;
    }
    if (label) {
      try { await env.setLabel(file, label); } catch { /* only the name in the list is lost */ }
    }
    // A failed read is not "idle": taking it for one would clear the queue.
    const at = await queuePosition(env);
    if (at != null) {
      if (queue) return env.rpc('Playlist.Add', { playlistid: 1, item: { file } });
      await env.rpc('Playlist.Insert', { playlistid: 1, position: at + 1, item: { file } });
      await env.rpc('Player.GoTo', { playerid: 1, to: at + 1 });
      return env.rpc('Playlist.Remove', { playlistid: 1, position: at }); // the one it replaced
    }
    try {
      await env.rpc('Playlist.Clear', { playlistid: 1 }); // what is left from an earlier queue has played
      await env.rpc('Playlist.Add', { playlistid: 1, item: { file } });
      const opened = await env.rpc('Player.Open', { item: { playlistid: 1, position: 0 } });
      await untilQueuePlays(env);
      return opened;
    } catch (e) {
      if (queue) throw e;
      return env.rpc('Player.Open', { item: { file } });
    }
  }

  // What comes after the current item, while the queue plays.
  async function upNext(env) {
    const at = await queuePosition(env);
    if (at == null) return [];
    const [r, labels] = await Promise.all([
      env.rpc('Playlist.GetItems', { playlistid: 1, properties: ['title', 'file'] }),
      env.getLabels()
    ]);
    return (r?.items || []).slice(at + 1).map((it, i) => ({
      position: at + 1 + i,
      label: labels[it.file] || it.title || (/^plugin:/.test(it.file || '') ? '' : it.label) || it.file || 'Video'
    }));
  }

  const playQueued = (env, position) => env.rpc('Player.GoTo', { playerid: 1, to: position });
  const removeQueued = (env, position) => env.rpc('Playlist.Remove', { playlistid: 1, position });
  // Everything after the current item, from the end so positions don't shift.
  async function clearUpNext(env) {
    for (const it of (await upNext(env)).reverse()) await removeQueued(env, it.position);
  }

  // ---------- helper add-on ----------

  // { installed, enabled, version }. Any error (old Kodi, add-on missing) means "not there".
  async function helperStatus(env) {
    try {
      const r = await env.rpc('Addons.GetAddonDetails', { addonid: HELPER_ID, properties: ['enabled', 'version'] });
      return { installed: true, enabled: !!r?.addon?.enabled, version: r?.addon?.version || '' };
    } catch {
      return { installed: false, enabled: false, version: '' };
    }
  }

  function versionAtLeast(v, min) {
    const a = String(v || '0').split('.').map(Number), b = min.split('.').map(Number);
    for (let k = 0; k < Math.max(a.length, b.length); k++) {
      if ((a[k] || 0) !== (b[k] || 0)) return (a[k] || 0) > (b[k] || 0);
    }
    return true;
  }

  // From 1.4.0 the helper applies the language preferences when the video starts, also later
  // from the queue; for older ones the client does.
  const helperAppliesPrefs = version => versionAtLeast(version, '1.4.0');

  // True when every absolute address in the playlist is on the same host as `url`.
  function sameHostOnly(text, url) {
    let host;
    try { host = new URL(url).host; } catch { return false; }
    if (!host) return false;
    // "//host/..." has no scheme, and "&#47;" can spell one out in a DASH manifest.
    if (/&#/.test(text) || /(^|[\s"'>=])\/\/[^\/\s]/m.test(text)) return false;
    for (const m of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      try { if (new URL(m[0]).host !== host) return false; } catch { return false; }
    }
    return true;
  }

  const utf8Length = s => new TextEncoder().encode(s).length;

  // Pieces whose JSON-encoded size stays under PART_LIMIT.
  function splitForRpc(text) {
    const parts = [];
    let i = 0;
    while (i < text.length) {
      let n = Math.min(PART_LIMIT, text.length - i);
      while (n > 1 && utf8Length(JSON.stringify(text.slice(i, i + n))) > PART_LIMIT) n = Math.floor(n / 2);
      // don't cut a surrogate pair in half
      const c = text.charCodeAt(i + n - 1);
      if (n > 1 && c >= 0xd800 && c <= 0xdbff) n--;
      parts.push(text.slice(i, i + n));
      i += n;
    }
    return parts;
  }

  // What the helper is given. kind is 'HLS', 'DASH' or a file; content is a playlist that is
  // sent as text; prefs are left to a helper new enough to apply them.
  function stagePayload({ id, url, content, kind, headers, subtitles, title, image, prefs, version }) {
    const data = {
      id,
      url: content ? '' : url,
      kind: { HLS: 'hls', DASH: 'dash' }[kind] || 'file',
      headers,
      subtitles: subtitles.slice(-MAX_SUBS_SENT)
        .map(s => ({ url: /^https?:/i.test(s.url) ? s.url : '', lang: s.lang || '', label: s.label || '', content: s.content || '' })),
      playlist: content || '',
      title: title || '',
      image: /^https?:\/\//i.test(image || '') ? image : '' // the page's preview picture, for Kodi's player screen
    };
    if (helperAppliesPrefs(version) && (prefs.audioLang || prefs.subLang)) data.langPrefs = prefs;
    return data;
  }

  const notify = (env, message, data) => env.rpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message, data });

  // The helper stops playback itself, so it works with the phone locked; 0 cancels.
  const setSleep = (env, minutes) => notify(env, 'sleep', { minutes });

  async function sendParts(env, id, parts) {
    for (let index = 0; index < parts.length; index++) await notify(env, 'stagepart', { id, index, text: parts[index] });
  }

  // Hands the payload to the helper through Kodi's own JSON-RPC and resolves to the address
  // that plays it. oldHelper(data) fits a big one into what a helper before 1.0.2 takes, or
  // throws; what it returns is sent as it is.
  async function stage(env, data, version, oldHelper) {
    const file = `plugin://${HELPER_ID}/?id=${data.id}`;
    if (utf8Length(JSON.stringify(data)) > STAGE_LIMIT) {
      // Kodi's JSON-RPC takes at most 64 KB per request: send big items in parts.
      if (versionAtLeast(version, '1.0.2')) {
        // the whole item, packed: playlist and subtitle texts together
        const parts = splitForRpc(JSON.stringify(data));
        await sendParts(env, data.id, parts);
        await notify(env, 'stage', { id: data.id, parts: parts.length, packed: true });
        return file;
      }
      data = await oldHelper(data);
    }
    await notify(env, 'stage', data);
    return file;
  }

  // ---------- subtitle file ----------
  // A subtitle file from the phone or the computer, added to the video playing now. base64: the
  // file's bytes, so Kodi detects the character set (Turkish files are often Windows-1254).
  // Errors carry a code: too_big, nothing_playing, old_helper (the caller words them).
  const fail = code => Object.assign(new Error(code), { code });
  async function sendSubtitleFile(env, name, base64) {
    if (Math.floor(base64.length * 3 / 4) > MAX_SUB_BYTES) throw fail('too_big');
    const players = await env.rpc('Player.GetActivePlayers');
    if (!(players || []).some(p => p.type === 'video')) throw fail('nothing_playing');
    const h = await helperStatus(env);
    if (!h.enabled || !versionAtLeast(h.version, SUBTITLE_HELPER)) throw fail('old_helper');
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    const parts = splitForRpc(base64);
    await sendParts(env, id, parts);
    await notify(env, 'subtitle', { id, name: String(name || '').slice(0, 200), parts: parts.length });
  }

  // ---------- playback speed ----------
  // Player.SetTempo keeps the sound, but Kodi ignores it without a word unless "Sync playback to
  // display" is on, so choosing a tempo turns that on. 2x is fast forward (SetSpeed, no sound),
  // and SetSpeed 1 does not undo a tempo. Resolves to true when the setting was turned on here.
  const SYNC_SETTING = 'videoplayer.usedisplayasclock';
  async function setSpeed(env, playerid, value) {
    const now = (await env.rpc('Player.GetProperties', { playerid, properties: ['speed'] }))?.speed;
    if (value === 2) {
      await env.rpc('Player.SetSpeed', { playerid, speed: 2 });
      return false;
    }
    if (Math.abs(now) > 1 || now < 0) await env.rpc('Player.SetSpeed', { playerid, speed: 1 }); // out of fast forward / rewind
    const sync = (await env.rpc('Settings.GetSettingValue', { setting: SYNC_SETTING }).catch(() => null))?.value === true;
    if (value === 1 && !sync) return false; // no tempo can have been set
    if (!sync) await env.rpc('Settings.SetSettingValue', { setting: SYNC_SETTING, value: true });
    // Kodi's schema takes only a JSON float here and refuses a plain 1; 1 + 1e-9 is 1.0 as Kodi's float.
    const tempo = Number.isInteger(value) ? value + 1e-9 : value;
    try {
      await env.rpc('Player.SetTempo', { playerid, tempo });
    } catch (e) {
      if (sync) throw e;
      await new Promise(done => setTimeout(done, 1000)); // just after the setting changes Kodi may refuse once
      await env.rpc('Player.SetTempo', { playerid, tempo });
    }
    // Some Kodis (Android audio output, passthrough) accept the tempo but keep playing at 1x with
    // broken sound: measure, and undo it there.
    if (value !== 1 && !(await tempoTook(env, playerid, value))) {
      await env.rpc('Player.SetTempo', { playerid, tempo: 1 + 1e-9 }).catch(() => {});
      if (!sync) await env.rpc('Settings.SetSettingValue', { setting: SYNC_SETTING, value: false }).catch(() => {});
      throw Object.assign(new Error('tempo_unsupported'), { code: 'tempo_unsupported' });
    }
    return !sync;
  }

  // Like a music player: a few seconds in, back to the start; at the start, the previous item.
  async function previousItem(env, playerid) {
    const p = await env.rpc('Player.GetProperties', { playerid, properties: ['time', 'position'] });
    const t = p.time || {};
    if ((t.hours || 0) * 3600 + (t.minutes || 0) * 60 + (t.seconds || 0) > 3 || !(p.position > 0)) {
      return env.rpc('Player.Seek', { playerid, value: { time: { hours: 0, minutes: 0, seconds: 0, milliseconds: 0 } } });
    }
    return env.rpc('Player.GoTo', { playerid, to: 'previous' });
  }
  const nextItem = (env, playerid) => env.rpc('Player.GoTo', { playerid, to: 'next' });

  // Whether the video clock moves at about the chosen rate; a paused video counts as yes.
  async function tempoTook(env, playerid, value) {
    const at = async () => {
      const p = await env.rpc('Player.GetProperties', { playerid, properties: ['time', 'speed'] });
      const t = p.time;
      return { speed: p.speed, pos: t.hours * 3600 + t.minutes * 60 + t.seconds + t.milliseconds / 1000, now: Date.now() };
    };
    await new Promise(done => setTimeout(done, 1000)); // let the change settle
    const a = await at();
    await new Promise(done => setTimeout(done, 3000));
    const b = await at();
    if (a.speed === 0 || b.speed === 0) return true;
    const rate = (b.pos - a.pos) / ((b.now - a.now) / 1000);
    return Math.abs(rate - value) < Math.abs(rate - 1) && Math.abs(rate - value) < 0.15;
  }

  return {
    HELPER_ID, youtubeId, queuePosition, openVideo, upNext, playQueued, removeQueued, clearUpNext,
    helperStatus, versionAtLeast, helperAppliesPrefs, sameHostOnly, splitForRpc, sendParts, stagePayload, stage, setSleep, SLEEP_HELPER, setSpeed,
    sendSubtitleFile, SUBTITLE_HELPER, previousItem, nextItem
  };
})();
