// ShareKodi popup: "Videos" (what was found on this tab) and "Remote" (Kodi remote control).
const $ = id => document.getElementById(id);
const URL_RE = /^https?:\/\/\S+$/i;

let currentTabId = null;
let statusTimer = null;

function setStatus(text, kind = '') {
  clearTimeout(statusTimer);
  $('status').textContent = text;
  $('status').className = 'status ' + kind;
  if (kind === 'ok') statusTimer = setTimeout(() => setStatus(''), 3500);
}

async function msg(o) {
  return (await chrome.runtime.sendMessage(o)) || { ok: false, error: t('err_unknown') };
}

async function rpc(method, params) {
  const r = await msg({ type: 'rpc', method, params });
  if (!r.ok) throw new Error(r.error);
  return r.result;
}

// ---------------------------------------------------------------- tabs

let pollTimer = null;

const TABS = { videos: ['tabVideos', 'paneVideos'], now: ['tabNow', 'paneNow'], remote: ['tabRemote', 'paneRemote'], history: ['tabHistory', 'paneHistory'] };

function showTab(name) {
  if (!TABS[name]) name = 'videos';
  const remote = name === 'remote' || name === 'now';
  for (const [key, [tab, pane]] of Object.entries(TABS)) {
    $(tab).setAttribute('aria-selected', String(key === name));
    $(pane).hidden = key !== name;
  }
  if (name === 'history') loadHistory();
  clearInterval(pollTimer);
  if (remote) {
    refreshNow();
    pollTimer = setInterval(refreshNow, 1000);
  }
}

// ---------------------------------------------------------------- connection header

async function loadConnection(host) {
  const dot = $('connDot');
  if (!host) {
    $('connName').textContent = t('conn_unset');
    dot.className = 'dot off';
    return false;
  }
  try {
    const r = await rpc('XBMC.GetInfoLabels', { labels: ['System.FriendlyName'] });
    $('connName').textContent = r?.['System.FriendlyName'] || host;
    dot.className = 'dot on';
    $('conn').title = host;
    return true;
  } catch (e) {
    $('connName').textContent = t('conn_off');
    $('conn').title = e.message;
    dot.className = 'dot off';
    return false;
  }
}

// Several saved Kodis: the header gets a switcher. Reloading the popup is the simplest way
// to drop everything that belonged to the other one.
let kodis = { list: [], id: '' };

async function selectKodi(id) {
  if (id === kodis.id) return;
  const res = await msg({ type: 'kodiSelect', id });
  if (!res.ok) throw new Error(res.error);
  location.reload();
}

// ---------------------------------------------------------------- videos

// tabId: the page the video was found on. A typed/pasted link has none, so it
// doesn't pick up this page's subtitles.
// queue: added to what Kodi plays next instead of playing now.
async function send(url, referer, button, tabId = currentTabId, queue = false) {
  if (button) button.disabled = true;
  setStatus(t('sending'));
  const res = await msg({ type: 'send', url, referer, tabId, queue });
  if (button) button.disabled = false;
  if (res.ok) setStatus(t(queue ? 'queued' : 'playing'), 'ok');
  else setStatus(res.error, 'error');
  return res.ok;
}

// "res=1920x1080;sepaudio" -> "1920x1080, audio is separate: …"
function formatNote(note, helper) {
  return String(note || '').split(';').filter(Boolean).filter(p => !(helper && (p === 'sepaudio' || p === 'memonly'))).map(p => {
    if (p.startsWith('res=')) return p.slice(4);
    return t('note_' + p);
  }).join(', ');
}

// "https://cdn.x.net/a/b/master.m3u8?t=1" -> "cdn.x.net/…/master.m3u8": the file name stays visible.
function shortUrl(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return [u.host, parts.length > 1 ? '…' : '', parts.pop()].filter(Boolean).join('/');
  } catch {
    return url;
  }
}

function chip(text, cls = '', title = '') {
  const s = document.createElement('span');
  s.className = 'chip ' + cls;
  s.textContent = text;
  if (title) s.title = title;
  return s;
}

function langName(code) {
  const c = String(code || '').toLowerCase().split(/[-_]/)[0];
  if (c === 'und' || c === 'unk') return t('lang_unknown');
  const map = { tur: 'tr', eng: 'en', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', rus: 'ru', ara: 'ar', jpn: 'ja', kor: 'ko', por: 'pt', dut: 'nl', nld: 'nl' };
  const k = map[c] || c;
  const name = t('lang_' + k);
  return name === 'lang_' + k ? (code ? String(code).toUpperCase() : '') : name;
}

function iconButton(cls, label, svg) {
  const b = document.createElement('button');
  b.className = 'icon-btn small ' + cls;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = svg;
  return b;
}

function copyButton(url) {
  const b = document.createElement('button');
  b.className = 'icon-btn small';
  b.title = t('copy_address');
  b.setAttribute('aria-label', t('copy_address'));
  b.innerHTML = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';
  b.onclick = async () => {
    await navigator.clipboard.writeText(url);
    setStatus(t('copied'), 'ok');
  };
  return b;
}

function row(m) {
  const li = document.createElement('li');
  const meta = document.createElement('div');
  meta.className = 'meta';

  const chips = document.createElement('div');
  chips.className = 'chips';
  const isSub = m.kind === 'Altyazı';
  const ln = langName(m.lang);
  const lang = isSub ? [ln, m.label && m.label.toLowerCase() !== ln.toLowerCase() ? m.label : ''].filter(Boolean).join(', ') : '';
  chips.append(chip(isSub && lang ? lang : t('kind_' + m.kind), 'kind'));
  if (m.frameId !== 0) chips.append(chip('iframe'));
  const how = m.how || 'ağ';
  chips.append(chip(t('how_' + how), '', t('howtip_' + how)));
  meta.append(chips);

  const url = document.createElement('span');
  url.className = 'url';
  url.textContent = m.url.startsWith('blob:') ? t('memory_label') : shortUrl(m.url);
  url.title = m.url;
  meta.append(url);

  const note = formatNote(m.note, helperOn);
  if (note) {
    const n = document.createElement('span');
    n.className = 'note';
    n.textContent = note;
    meta.append(n);
  }

  li.append(meta);
  if (isSub) {
    li.append(copyButton(m.url));
  } else {
    const sendBtn = document.createElement('button');
    sendBtn.className = 'primary';
    sendBtn.textContent = t('send');
    sendBtn.onclick = () => send(m.url, m.referer, sendBtn);
    const queueBtn = iconButton('queue', t('queue_add'), '<svg viewBox="0 0 24 24"><path d="M4 6h11M4 12h11M4 18h7M18 15v6M15 18h6"/></svg>');
    queueBtn.onclick = () => send(m.url, m.referer, queueBtn, currentTabId, true);
    li.append(sendBtn, queueBtn, m.url.startsWith('blob:') ? document.createElement('span') : copyButton(m.url));
  }
  return li;
}

let helperOn = false;

let found = [];

function renderVideos() {
  const rank = m => (m.ad ? 2 : 0) + (m.kind === 'Dosya' ? 1 : 0);
  const videos = found.filter(m => m.kind !== 'Altyazı').sort((a, b) => rank(a) - rank(b) || a.t - b.t);
  const subs = found.filter(m => m.kind === 'Altyazı');
  $('list').replaceChildren(...videos.map(row));
  $('subs').replaceChildren(...subs.map(row));
  $('subsTitle').hidden = !subs.length;
  $('helperNote').hidden = !subs.length || !helperOn;
  $('empty').hidden = videos.length > 0 || !$('sendPage').hidden;
}

async function showHelperBanner() {
  const res = await msg({ type: 'helper' });
  const h = res.ok ? res.result : {};
  helperOn = !!h.enabled;
  // A working helper is only worth a line next to the subtitles; a problem gets the banner.
  $('helper').hidden = helperOn;
  $('helper').textContent = h.installed ? t('helper_disabled') : t('helper_missing');
  $('helperNote').textContent = t('helper_on');
  if (helperOn) renderVideos();
}

async function loadVideos(tab) {
  if (tab.url && KodiCore.youtubeId(tab.url)) {
    $('sendPage').hidden = false;
    $('sendPage').onclick = () => send(tab.url, '', $('sendPage'));
  }

  const res = await msg({ type: 'list', tabId: tab.id });
  found = res.ok ? res.result : [];
  renderVideos();
}

// ---------------------------------------------------------------- live tab sharing

async function liveToggle() {
  $('liveBtn').disabled = true;  // a double click must not start two sessions
  try { await liveToggleNow(); } finally { $('liveBtn').disabled = false; }
}

async function liveToggleNow() {
  const r = await msg({ type: 'liveState' });
  if (r.ok && (r.result.state === 'live' || r.result.state === 'connecting')) {
    await msg({ type: 'liveStop' });
    return refreshLive();
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (!chrome.tabCapture) { setStatus(t('live_err_reload'), 'error'); return; }
  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    setStatus(t('live_err_capture') + ' ' + e.message, 'error');
    return;
  }
  setStatus(t('live_connecting'));
  const res = await msg({ type: 'liveStart', tabId: tab.id, streamId });
  if (res.ok) setStatus('');
  else setStatus(res.error, 'error');
  refreshLive();
}

async function refreshLive() {
  const r = await msg({ type: 'liveState' });
  const l = r.ok ? r.result : { state: 'off' };
  const on = l.state === 'live' || l.state === 'connecting';
  $('liveBtn').classList.toggle('on', on);
  $('liveLabel').textContent = t(on ? 'live_stop' : 'live_start');
  const info = $('liveInfo');
  info.classList.toggle('err', !on && !!l.error);
  let text = '';
  if (on && l.tabId !== currentTabId) text = t('live_other_tab');
  else if (l.state === 'connecting') text = t('live_connecting');
  else if (l.state === 'live' && l.status) {
    const s = l.status;
    const tv = t(s.tv && s.tv.playing ? 'live_tv_playing' : 'live_tv_waiting');
    text = t('live_stats', { fps: s.fps, mbps: (s.kbps / 1000).toFixed(1) }) + ' · ' + tv + (s.skipped ? ' · ' + t('live_skipped', { n: s.skipped }) : '');
  } else if (l.error) text = l.error;
  info.textContent = text;
  info.hidden = !text;
}

async function wireLive() {
  $('liveBtn').onclick = liveToggle;
  $('liveTimer').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('live/sayac.html') });
  refreshLive();
  setInterval(refreshLive, 1000);
}

// ---------------------------------------------------------------- history

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString(I18N_LANG, { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(ms) {
  const d = new Date(ms), today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  return d.toLocaleDateString(I18N_LANG, { day: 'numeric', month: 'long' });
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function historyRow(visit, m) {
  const li = row(m);
  // history entries are sent from the stored copy, with that visit's own subtitles
  for (const [btn, queue] of [[li.querySelector('button.primary'), false], [li.querySelector('button.queue'), true]]) {
    if (!btn) continue;
    if (m.url.startsWith('blob:') && !m.hasContent) btn.remove();
    else btn.onclick = async () => {
      btn.disabled = true;
      setStatus(t('sending'));
      const res = await msg({ type: 'historySend', visitId: visit.id, url: m.url, queue });
      btn.disabled = false;
      if (res.ok) setStatus(t(queue ? 'queued' : 'playing'), 'ok');
      else setStatus(res.error, 'error');
    };
  }
  return li;
}

let historyData = {};

async function loadHistory() {
  const res = await msg({ type: 'history' });
  historyData = res.ok ? res.result : {};
  renderHistory();
}

// "İ", "I" and "ı" all match "i", in Turkish titles and in addresses alike.
const fold = s => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i');

function renderHistory() {
  const { hours = 24, visits = [] } = historyData;
  const q = fold($('histSearch').value.trim());
  const has = s => fold(s).includes(q);
  const groups = [];
  let lastDay = '';
  for (const v of visits) {
    const all = v.items.filter(m => m.kind !== 'Altyazı');
    // a match in the page keeps all its videos, otherwise only the matching addresses
    const videos = !q || has(v.title) || has(v.page) ? all : all.filter(m => has(m.url));
    if (!videos.length) continue;
    const day = dayLabel(v.first);
    if (day !== lastDay) {
      const h = document.createElement('p');
      h.className = 'visit-day';
      h.textContent = day;
      groups.push(h);
      lastDay = day;
    }
    const box = document.createElement('section');
    box.className = 'visit';
    const head = document.createElement('div');
    head.className = 'visit-head';
    const time = document.createElement('span');
    time.className = 'visit-time';
    const a = hhmm(v.first), b = hhmm(v.last);
    time.textContent = a === b ? a : a + '–' + b;
    const title = document.createElement('span');
    title.className = 'visit-title';
    title.textContent = v.title || hostOf(v.page) || v.page;
    title.title = v.page;
    head.append(time, title);
    const subs = v.items.length - all.length;
    if (subs) head.append(chip(t('n_subs', { n: subs })));
    const ul = document.createElement('ul');
    ul.className = 'media';
    ul.replaceChildren(...videos.map(m => historyRow(v, m)));
    box.append(head, ul);
    groups.push(box);
  }
  $('histGroups').replaceChildren(...groups);
  $('histEmpty').hidden = groups.length > 0;
  $('histSearch').hidden = !visits.length;
  const noMatch = q && visits.length;
  $('histEmptyTitle').textContent = t(noMatch ? 'hist_no_match' : hours ? 'hist_empty_title' : 'hist_off_title');
  $('histEmptyBody').textContent = noMatch ? '' : t(hours ? 'hist_empty_body' : 'hist_off_body');
}

// ---------------------------------------------------------------- remote

let player = null;     // active Kodi player id
let props = null;      // last Player.GetProperties answer
let nowFile = '';

function clock(tm) {
  if (!tm) return '0:00';
  const mm = String(tm.minutes).padStart(2, '0');
  const ss = String(tm.seconds).padStart(2, '0');
  return tm.hours ? `${tm.hours}:${mm}:${ss}` : `${tm.minutes}:${ss}`;
}

// What Kodi plays after the current item; redrawn only when it changes, so a click isn't lost.
let upNextKey = '';
async function refreshUpNext() {
  const res = await msg({ type: 'upNext' });
  const items = res.ok ? res.result : [];
  const key = JSON.stringify(items);
  if (key === upNextKey) return;
  upNextKey = key;
  $('upNext').hidden = !items.length;
  $('nextItem').disabled = !items.length;
  $('upNextTitle').textContent = t('up_next', { n: items.length });
  $('upNextList').replaceChildren(...items.map(q => {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = label.title = q.label;
    const play = iconButton('', t('queue_play'), '<svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z"/></svg>');
    play.onclick = () => queueAct({ type: 'queuePlay', position: q.position });
    const remove = iconButton('', t('queue_remove'), '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>');
    remove.onclick = () => queueAct({ type: 'queueRemove', position: q.position });
    li.append(label, play, remove);
    return li;
  }));
}

async function queueAct(m) {
  const res = await msg(m);
  if (!res.ok) setStatus(res.error, 'error');
  upNextKey = '';
  refreshUpNext();
}
let clearArmed = null;
function disarmClear() {
  clearTimeout(clearArmed);
  clearArmed = null;
  $('queueClear').textContent = t('queue_clear');
}
$('queueClear').onclick = () => {
  if (!clearArmed) {
    clearArmed = setTimeout(disarmClear, 3000);
    $('queueClear').textContent = t('queue_clear_confirm');
    return;
  }
  disarmClear();
  queueAct({ type: 'queueClear' });
};

function renderIdle(offline) {
  player = null;
  $('upNext').hidden = true;
  upNextKey = '';
  props = null;
  nowFile = '';
  document.body.classList.add('idle');
  $('nowTitle').textContent = $('miniTitle').textContent = t(offline ? 'now_offline' : 'now_idle');
  $('nowArt').hidden = $('miniArt').hidden = true;
  $('miniTime').textContent = '';
  $('nowTitle').title = offline || '';
  $('seekTip').hidden = true;
  $('bar').setAttribute('aria-valuenow', '0');
  $('barFill').style.width = '0';
  $('tNow').textContent = $('tTotal').textContent = '0:00';
  $('copyNow').hidden = true;
  // the sleep timer and the Kodi switcher work while nothing plays
  if (['sub', 'audio', 'speed'].includes(menuType)) closeTrackMenu();
  $('subName').textContent = $('audioName').textContent = '–';
}

let volHeld = false;
function renderVolume(app) {
  if (!app) return;
  if (!volHeld) { // not under the user's pointer
    document.querySelectorAll('.vol').forEach(v => { v.value = app.volume ?? 0; });
    document.querySelectorAll('.vol-num').forEach(n => { n.textContent = app.muted ? '0' : String(app.volume ?? '–'); });
  }
  document.querySelectorAll('.vol').forEach(v => v.classList.toggle('muted', !!app.muted));
  document.querySelector('[data-act="mute"]').setAttribute('aria-pressed', String(!!app.muted));
}

// Kodi serves the picture behind its password, which an <img> can't send: the background fetches it.
let artFor = '';
let artData = '';
async function loadArt(item) {
  const a = item.art || {};
  const src = a.poster || a.thumb || a.fanart || item.thumbnail || '';
  if (src === artFor) return showArt(artData);
  artFor = src;
  artData = '';
  showArt('');
  if (!src) return;
  const r = await msg({ type: 'art', src });
  if (artFor !== src) return;
  artData = r.ok ? r.result || '' : '';
  showArt(artData);
}

let badArt = '';
function showArt(url) {
  for (const img of [$('nowArt'), $('miniArt')]) {
    if (url && img.dataset.want !== url) { img.dataset.want = url; img.src = url; }
    img.hidden = !url || url === badArt;
  }
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// Header dot follows what the remote sees.
function setDot(on) { $('connDot').className = 'dot ' + (on ? 'on' : 'off'); }

let refreshing = false;
async function refreshNow() {
  renderSleep();
  if (refreshing) return;
  refreshing = true;
  try {
    const [players, app] = await Promise.all([
      rpc('Player.GetActivePlayers'),
      rpc('Application.GetProperties', { properties: ['volume', 'muted'] })
    ]);
    renderVolume(app);
    setDot(true);
    const p = (players || []).find(x => x.type === 'video') || (players || [])[0];
    if (!p) { renderIdle(); return; }
    player = p.playerid;
    const [it, pr] = await Promise.all([
      rpc('Player.GetItem', { playerid: player, properties: ['title', 'file', 'showtitle', 'art', 'thumbnail'] }),
      rpc('Player.GetProperties', {
        playerid: player,
        properties: ['time', 'totaltime', 'percentage', 'speed', 'subtitleenabled', 'currentsubtitle', 'subtitles', 'currentaudiostream', 'audiostreams', 'position']
      })
    ]);
    props = pr;
    const item = it?.item || {};
    nowFile = (item.file || '').split('|')[0];
    document.body.classList.remove('idle');
    loadArt(item);
    $('nowTitle').textContent = item.title || item.label || safeDecode(nowFile.split(/[/?#]/).filter(Boolean).pop() || '') || 'Kodi';
    $('nowTitle').title = $('miniTitle').textContent = $('nowTitle').textContent;
    $('copyNow').hidden = !/^https?:/i.test(nowFile);
    $('barFill').style.width = (pr.percentage || 0) + '%';
    $('bar').setAttribute('aria-valuenow', String(Math.round(pr.percentage || 0)));
    $('tNow').textContent = clock(pr.time);
    $('tTotal').textContent = clock(pr.totaltime);
    $('miniTime').textContent = `${clock(pr.time)} / ${clock(pr.totaltime)}`;
    $('ppIcon').innerHTML = $('miniPP').innerHTML = pr.speed === 0
      ? '<path d="M7 5v14l11-7z"/>'
      : '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
    const sub = pr.currentsubtitle;
    // An external subtitle file may come with an empty name and language: still on.
    $('subName').textContent = !pr.subtitleenabled || !sub ? t('off')
      : (langName(sub.language) || sub.name || t('on'));
    const au = pr.currentaudiostream;
    $('audioName').textContent = au ? (langName(au.language) || au.name || '–') : '–';
    await refreshUpNext();
  } catch (e) {
    renderIdle(e.message);
    setDot(false);
  } finally {
    refreshing = false;
  }
}

// Off -> first track -> next ... -> last -> off.
async function cycleSubtitle() {
  const subs = props?.subtitles || [];
  if (player == null) return;
  if (!subs.length) {
    // Kodi doesn't always list an external subtitle file: plain on/off still works.
    await rpc('Player.SetSubtitle', { playerid: player, subtitle: props.subtitleenabled ? 'off' : 'on' });
    return;
  }
  const cur = subs.findIndex(s => s.index === props.currentsubtitle?.index);
  if (!props.subtitleenabled) {
    await rpc('Player.SetSubtitle', { playerid: player, subtitle: subs[0].index, enable: true });
  } else if (cur < 0 || cur === subs.length - 1) {
    await rpc('Player.SetSubtitle', { playerid: player, subtitle: 'off' });
  } else {
    await rpc('Player.SetSubtitle', { playerid: player, subtitle: subs[cur + 1].index, enable: true });
  }
}


// The shared KodiCore.setSpeed turns on "Sync playback to display" when a tempo needs it.
async function setSpeed(value) {
  if (player == null) { setStatus(t('nothing_playing')); return; }
  setStatus(t('speed_checking'));
  const turnedOn = await KodiCore.setSpeed({ rpc }, player, value).catch(e => {
    throw e.code === 'tempo_unsupported' ? new Error(t('speed_unsupported')) : e;
  });
  setStatus(t(turnedOn ? 'speed_set_sync' : 'speed_set', { v: value }), 'ok');
}

const ACTIONS = {
  playpause: () => player == null ? rpc('Input.Select') : rpc('Player.PlayPause', { playerid: player }),
  stop: () => player != null && rpc('Player.Stop', { playerid: player }),
  back30: () => player != null && rpc('Player.Seek', { playerid: player, value: { seconds: -30 } }),
  fwd30: () => player != null && rpc('Player.Seek', { playerid: player, value: { seconds: 30 } }),
  mute: () => rpc('Application.SetMute', { mute: 'toggle' }),
  volup: () => rpc('Application.SetVolume', { volume: 'increment' }),
  voldown: () => rpc('Application.SetVolume', { volume: 'decrement' }),
  // Like a music player: a few seconds in, back to the start; at the start, the previous item.
  prevItem: () => {
    if (player == null) return;
    if (seconds(props?.time) > 3 || !(props?.position > 0)) {
      return rpc('Player.Seek', { playerid: player, value: { time: { hours: 0, minutes: 0, seconds: 0, milliseconds: 0 } } });
    }
    return rpc('Player.GoTo', { playerid: player, to: 'previous' });
  },
  nextItem: () => player != null && rpc('Player.GoTo', { playerid: player, to: 'next' }),
  sub: cycleSubtitle,
  audio: () => {
    if (player == null) return;
    // Kodi answers 'next' with an error when the video has a single audio track
    if ((props?.audiostreams || []).length < 2) { setStatus(t('one_audio')); return; }
    return rpc('Player.SetAudioStream', { playerid: player, stream: 'next' });
  }
};

// ---- sleep timer

const SLEEP_CHOICES = [15, 30, 45, 60, 90];
let sleep = null; // { minutes, end, video } while a timer runs

const sleepChoice = s => s.video ? t('sleep_video') : t('sleep_min', { n: s.minutes });

function renderSleep() {
  if (sleep && sleep.end <= Date.now()) sleep = null;
  $('sleepName').textContent = sleep ? sleepChoice(sleep) + ' · ' + hhmm(sleep.end) : t('off');
}

const seconds = tm => tm ? tm.hours * 3600 + tm.minutes * 60 + tm.seconds : 0;

// video: until the playing video ends.
async function setSleep(minutes, video = false) {
  if (video) {
    if (player == null || !props) { setStatus(t('nothing_playing')); return; }
    const total = seconds(props.totaltime);
    minutes = Math.ceil((total - seconds(props.time)) / 60);
    if (!total || minutes <= 0) throw new Error(t('sleep_no_end'));
  }
  const res = await msg({ type: 'sleep', minutes, video });
  if (!res.ok) throw new Error(res.error);
  sleep = res.result;
  renderSleep();
  setStatus(sleep ? t('sleep_set', { v: sleepChoice(sleep) }) : t('sleep_cancelled'), 'ok');
}

// ---- pickers: subtitle, audio, speed, sleep timer, and the header's Kodi switcher

let menuType = null;
const menuBox = type => type === 'kodi' ? 'headMenu' : 'trackMenu';

function trackLabel(track, n) {
  const lang = langName(track.language);
  const name = String(track.name || '').trim();
  return {
    main: lang || name || t('track_n', { n }),
    // the track's own name when it says more than the language
    sub: name && name.toLowerCase() !== (lang || '').toLowerCase() ? name : ''
  };
}

function trackOption(text, selected, onPick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'track-opt';
  b.setAttribute('role', 'option');
  b.setAttribute('aria-selected', String(selected));
  const mark = document.createElement('span');
  mark.className = 'mark';
  const box = document.createElement('span');
  box.className = 'opt-text';
  const main = document.createElement('b');
  main.textContent = text.main;
  box.append(main);
  if (text.sub) {
    const sub = document.createElement('span');
    sub.textContent = text.sub;
    box.append(sub);
  }
  b.append(mark, box);
  b.onclick = () => { closeTrackMenu(); run(onPick); };
  return b;
}

// A menu row that does something instead of choosing a value: a plus in place of the radio mark.
function actionOption(text, onPick) {
  const b = trackOption(text, false, onPick);
  b.classList.add('action');
  b.removeAttribute('aria-selected');
  b.setAttribute('role', 'menuitem');
  b.querySelector('.mark').innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  return b;
}

// Picks a subtitle file and hands it to the background, which sends it to the helper.
function pickSubtitleFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.srt,.ass,.ssa,.vtt,.sub,.smi';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 1536 * 1024) { setStatus(t('sub_too_big'), 'err'); return; }
    const reader = new FileReader();
    reader.onload = () => run(async () => {
      setStatus(t('sub_sending'));
      const res = await msg({ type: 'subtitleFile', name: file.name, data: String(reader.result).split(',')[1] || '' });
      if (!res.ok) throw new Error(res.error);
      setStatus(t('sub_sent', { name: file.name }), 'ok');
    });
    reader.readAsDataURL(file);
  };
  input.click();
}

function openTrackMenu(type) {
  if (menuType === type) { closeTrackMenu(); return; }
  if (!['sleep', 'kodi'].includes(type) && (player == null || !props)) { setStatus(t('nothing_playing')); return; }
  closeTrackMenu();
  menuType = type;
  const list = $(menuBox(type) + 'List');
  list.textContent = '';
  if (type === 'kodi') {
    $('headMenuTitle').textContent = t('kodi_switch');
    kodis.list.forEach(k => list.append(trackOption({ main: `${k.host}:${k.port}` }, k.id === kodis.id, () => selectKodi(k.id))));
  } else if (type === 'sleep') {
    $('trackMenuTitle').textContent = t('sleep');
    list.append(trackOption({ main: t('off') }, !sleep, () => setSleep(0)));
    SLEEP_CHOICES.forEach(n => list.append(trackOption({ main: t('sleep_min', { n }) }, !sleep?.video && sleep?.minutes === n, () => setSleep(n))));
    list.append(trackOption({ main: t('sleep_video') }, !!sleep?.video, () => setSleep(0, true)));
  } else if (type === 'sub') {
    $('trackMenuTitle').textContent = t('subtitle');
    const subs = props.subtitles || [];
    const on = !!props.subtitleenabled;
    list.append(trackOption({ main: t('off') }, !on,
      () => rpc('Player.SetSubtitle', { playerid: player, subtitle: 'off' })));
    if (subs.length) {
      subs.forEach((s, i) => list.append(trackOption(trackLabel(s, i + 1), on && props.currentsubtitle?.index === s.index,
        () => rpc('Player.SetSubtitle', { playerid: player, subtitle: s.index, enable: true }))));
    } else {
      // Kodi doesn't always list an external subtitle file: plain on still works
      list.append(trackOption({ main: t('on'), sub: t('no_tracks') }, on,
        () => rpc('Player.SetSubtitle', { playerid: player, subtitle: 'on' })));
    }
    list.append(actionOption({ main: t('sub_file'), sub: t('sub_file_hint') }, async () => pickSubtitleFile()));
  } else if (type === 'speed') {
    // A menu, not a <select>: arrow keys on a closed one would apply each value they pass.
    // Kodi doesn't report the tempo, so none is marked.
    $('trackMenuTitle').textContent = t('speed');
    [0.75, 1, 1.25, 1.5, 2].forEach(v => list.append(trackOption({ main: v + '×' }, false, () => setSpeed(v))));
  } else {
    $('trackMenuTitle').textContent = t('audio');
    const streams = props.audiostreams || [];
    if (!streams.length) {
      const p = document.createElement('p');
      p.className = 'track-menu-title';
      p.textContent = t('no_tracks');
      list.append(p);
    }
    streams.forEach((a, i) => {
      const text = trackLabel(a, i + 1);
      if (a.channels) text.sub = [text.sub, a.channels + 'ch'].filter(Boolean).join(', ');
      list.append(trackOption(text, props.currentaudiostream?.index === a.index,
        () => rpc('Player.SetAudioStream', { playerid: player, stream: a.index })));
    });
  }
  $(menuBox(type)).hidden = false;
  $(type + 'Btn').setAttribute('aria-expanded', 'true');
  (list.querySelector('[aria-selected="true"]') || list.querySelector('button'))?.focus();
}

function closeTrackMenu() {
  if (!menuType) return;
  $(menuType + 'Btn').setAttribute('aria-expanded', 'false');
  $(menuBox(menuType)).hidden = true;
  menuType = null;
}

async function run(fn) {
  try {
    await fn();
    setTimeout(refreshNow, 250);
  } catch (e) {
    setStatus(e.message, 'error');
  }
}

function wireRemote() {
  document.querySelectorAll('[data-rpc]').forEach(b => {
    b.onclick = () => run(() => rpc(b.dataset.rpc));
  });
  document.querySelectorAll('[data-menu]').forEach(b => {
    b.onclick = () => openTrackMenu(b.dataset.menu);
  });
  document.addEventListener('click', e => {
    if (menuType && !e.target.closest('.track-menu, [data-menu]')) closeTrackMenu();
  });
  document.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = () => run(ACTIONS[b.dataset.act]);
  });

  $('bar').onclick = e => {
    if (player == null) return;
    const r = $('bar').getBoundingClientRect();
    const percentage = Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
    run(() => rpc('Player.Seek', { playerid: player, value: { percentage } }));
  };

  // Time under the pointer, so a click on the bar is not a guess.
  $('bar').onmousemove = e => {
    const total = props?.totaltime;
    if (!total) return;
    const r = $('bar').getBoundingClientRect();
    const at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const s = Math.round(at * (total.hours * 3600 + total.minutes * 60 + total.seconds));
    const tip = $('seekTip');
    tip.textContent = clock({ hours: Math.floor(s / 3600), minutes: Math.floor(s / 60) % 60, seconds: s % 60 });
    tip.style.left = Math.min(r.width - 24, Math.max(24, at * r.width)) + 'px';
    tip.hidden = false;
  };
  $('bar').onmouseleave = () => { $('seekTip').hidden = true; };

  $('copyNow').onclick = async () => {
    await navigator.clipboard.writeText(nowFile);
    setStatus(t('copied'), 'ok');
  };

  document.querySelectorAll('.vol').forEach(vol => {
    const release = () => setTimeout(() => { volHeld = false; vol.blur(); }, 0);
    vol.onpointerdown = () => { volHeld = true; };
    vol.onpointerup = vol.onpointercancel = release;
    vol.oninput = () => { vol.nextElementSibling.textContent = vol.value; };
    vol.onchange = () => run(() => rpc('Application.SetVolume', { volume: Number(vol.value) }));
  });

  // Typing box: text goes to Kodi's open keyboard; a link plays the video.
  const box = $('typeText');
  const updateMode = () => {
    const link = URL_RE.test(box.value.trim());
    $('typeSend').textContent = t(link ? 'type_play' : 'type_send');
    $('typeSend').classList.toggle('play', link);
  };
  box.addEventListener('input', updateMode);

  $('paste').onclick = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) { setStatus(t('paste_empty')); return; }
      box.value = text;
      updateMode();
      box.focus();
    } catch {
      setStatus(t('paste_denied'), 'error');
      box.focus();
    }
  };

  $('typeForm').onsubmit = async e => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text) { box.focus(); return; }
    if (URL_RE.test(text)) {
      if (!await send(text, '', $('typeSend'), null)) return;
    } else {
      try {
        await rpc('Input.SendText', { text, done: true });
        setStatus(t('typed'), 'ok');
      } catch (err) {
        setStatus(err.message, 'error');
        return;
      }
    }
    box.value = '';
    updateMode();
  };

  // Keyboard as remote, on both tabs (not while typing in the box).
  const KEYS = {
    ArrowUp: () => rpc('Input.Up'), ArrowDown: () => rpc('Input.Down'),
    ArrowLeft: () => rpc('Input.Left'), ArrowRight: () => rpc('Input.Right'),
    Enter: () => rpc('Input.Select'), Backspace: () => rpc('Input.Back'),
    ' ': ACTIONS.playpause, '+': ACTIONS.volup, '=': ACTIONS.volup, '-': ACTIONS.voldown,
    m: ACTIONS.mute, s: ACTIONS.sub, a: ACTIONS.audio, x: ACTIONS.stop,
    '[': ACTIONS.back30, ']': ACTIONS.fwd30,
    h: () => rpc('Input.Home'), c: () => rpc('Input.ContextMenu'), i: () => rpc('Input.Info')
  };
  // A mouse click must not leave focus behind (tabs, gear, keys, the text box):
  // Enter would then press that control again instead of sending OK to Kodi.
  // Keyboard focus (Tab) and the track list's own focus are not affected.
  // Chrome also focuses the first button by itself when the popup opens, so a focused
  // button only gets Enter/space if the user reached it with Tab.
  let tabbed = false;
  document.addEventListener('mousedown', e => {
    tabbed = false;
    if (!e.target.closest('button')) return;
    e.preventDefault();
    document.activeElement?.blur();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Tab') tabbed = true;
    if (menuType) {
      // inside the picker: arrows move, Enter picks (button default), Esc closes
      const opts = [...$(menuBox(menuType) + 'List').querySelectorAll('button')];
      const i = opts.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); const opener = $(menuType + 'Btn'); closeTrackMenu(); opener.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); opts[Math.max(i - 1, 0)]?.focus(); }
      return;
    }
    const typing = e.target.matches('input, textarea, select');
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const fn = KEYS[e.key];
    if (!fn) return;
    // Enter/space on a button reached with Tab already clicks it; don't send twice.
    if (tabbed && (e.key === 'Enter' || e.key === ' ') && e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    // The Videos tab doesn't poll Kodi: read what is playing before acting on it.
    run(async () => {
      if ($('paneRemote').hidden && $('paneNow').hidden) await refreshNow();
      await fn();
    });
  });
}

// Tooltips carry the keyboard shortcut; visible labels already name the button.
function keyHints() {
  document.querySelectorAll('[data-key]').forEach(b => {
    const key = b.dataset.key.startsWith('key_') ? t(b.dataset.key) : b.dataset.key;
    b.title = `${b.title || b.textContent.trim()} (${key})`;
  });
  document.querySelectorAll('[data-next]').forEach(b => {
    b.title = `${b.title} (${t('key_next', { k: b.dataset.next })})`;
  });
}

// ---------------------------------------------------------------- start

async function init() {
  await initI18n();
  applyI18n();
  keyHints();
  $('typeSend').textContent = t('type_send');

  $('options').onclick = () => chrome.runtime.openOptionsPage();
  $('tabVideos').onclick = () => showTab('videos');
  $('tabNow').onclick = () => showTab('now');
  $('tabRemote').onclick = () => showTab('remote');
  $('nowArt').onerror = $('miniArt').onerror = e => { badArt = e.target.dataset.want; $('nowArt').hidden = $('miniArt').hidden = true; };
  $('tabHistory').onclick = () => showTab('history');
  $('histSearch').oninput = renderHistory;
  wireLive();
  wireRemote();

  const [saved, timer] = await Promise.all([msg({ type: 'kodiList' }), msg({ type: 'sleepState' })]);
  if (saved.ok) kodis = saved.result;
  if (timer.ok) sleep = timer.result;
  renderSleep();
  $('kodiBtn').hidden = kodis.list.length < 2;
  const host = kodis.list.find(k => k.id === kodis.id)?.host || '';
  if (!host) setStatus(t('unset_status'), 'error');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) currentTabId = tab.id;

  if (tab) {
    await loadVideos(tab);
    // New finds and sizes read later reach the open popup too.
    chrome.storage.session.onChanged.addListener(c => { if (c.media) loadVideos(tab); });
  }
  // Open on what matters now: this page's videos, else what Kodi is playing.
  showTab('videos');
  const pageVideos = found.some(m => m.kind !== 'Altyazı') || !$('sendPage').hidden;
  if (host && !pageVideos) {
    rpc('Player.GetActivePlayers').then(p => { if (p?.length && !$('paneVideos').hidden) showTab('now'); }, () => {});
  }
  if (await loadConnection(host)) showHelperBanner();
}

init();
