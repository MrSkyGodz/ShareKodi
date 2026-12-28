// ShareKodi popup: "Videos" (what was found on this tab) and "Remote" (Kodi remote control).
const $ = id => document.getElementById(id);
const YT_RE = /^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com\/(?:watch|shorts\/|live\/)|youtu\.be\/)/i;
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

function showTab(name) {
  const remote = name === 'remote';
  $('tabVideos').setAttribute('aria-selected', String(!remote));
  $('tabRemote').setAttribute('aria-selected', String(remote));
  $('paneVideos').hidden = remote;
  $('paneRemote').hidden = !remote;
  chrome.storage.local.set({ popupTab: name });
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

// ---------------------------------------------------------------- videos

// tabId: the page the video was found on. A typed/pasted link has none, so it
// doesn't pick up this page's subtitles.
async function send(url, referer, button, tabId = currentTabId) {
  if (button) button.disabled = true;
  setStatus(t('sending'));
  const res = await msg({ type: 'send', url, referer, tabId });
  if (button) button.disabled = false;
  if (res.ok) setStatus(t('playing'), 'ok');
  else setStatus(res.error, 'error');
  return res.ok;
}

// "res=1920x1080;sepaudio" -> "1920x1080 · audio is separate: …"
function formatNote(note, helper) {
  return String(note || '').split(';').filter(Boolean).filter(p => !(helper && (p === 'sepaudio' || p === 'memonly'))).map(p => {
    if (p.startsWith('res=')) return p.slice(4);
    return t('note_' + p);
  }).join(' · ');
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
  const lang = isSub ? [ln, m.label && m.label.toLowerCase() !== ln.toLowerCase() ? m.label : ''].filter(Boolean).join(' · ') : '';
  chips.append(chip(isSub && lang ? lang : t('kind_' + m.kind), 'kind'));
  chips.append(chip(m.frameId === 0 ? t('frame_main') : t('frame_iframe')));
  const how = m.how || 'ağ';
  chips.append(chip(t('how_' + how), '', t('howtip_' + how)));
  meta.append(chips);

  const url = document.createElement('span');
  url.className = 'url';
  url.textContent = m.url.startsWith('blob:') ? t('memory_label') : m.url;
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
    li.append(sendBtn, m.url.startsWith('blob:') ? document.createElement('span') : copyButton(m.url));
  }
  return li;
}

let helperOn = false;

let found = [];

function renderVideos() {
  const rank = m => (m.kind === 'Dosya' ? 1 : 0);
  const videos = found.filter(m => m.kind !== 'Altyazı').sort((a, b) => rank(a) - rank(b) || a.t - b.t);
  const subs = found.filter(m => m.kind === 'Altyazı');
  $('list').replaceChildren(...videos.map(row));
  $('subs').replaceChildren(...subs.map(row));
  $('subsTitle').hidden = !subs.length;
  $('empty').hidden = videos.length > 0 || !$('sendPage').hidden;
}

async function showHelperBanner() {
  const res = await msg({ type: 'helper' });
  const h = res.ok ? res.result : {};
  helperOn = !!h.enabled;
  $('helper').hidden = false;
  $('helper').textContent = h.enabled ? t('helper_on', { v: h.version })
    : h.installed ? t('helper_disabled') : t('helper_missing');
  $('helper').className = h.enabled ? 'banner good' : 'banner';
  if (helperOn) renderVideos();
}

async function loadVideos(tab) {
  if (tab.url && YT_RE.test(tab.url)) {
    $('sendPage').hidden = false;
    $('sendPage').onclick = () => send(tab.url, '', $('sendPage'));
  }

  const res = await msg({ type: 'list', tabId: tab.id });
  found = res.ok ? res.result : [];
  renderVideos();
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

function renderIdle() {
  player = null;
  props = null;
  nowFile = '';
  $('now').classList.add('idle');
  $('nowTitle').textContent = t('now_idle');
  $('barFill').style.width = '0';
  $('tNow').textContent = $('tTotal').textContent = '0:00';
  $('copyNow').hidden = true;
  closeTrackMenu();
  $('subName').textContent = $('audioName').textContent = '–';
}

function renderVolume(app) {
  if (!app) return;
  $('volFill').style.width = (app.volume ?? 0) + '%';
  $('volNum').textContent = app.muted ? '0' : String(app.volume ?? '–');
  document.querySelector('.vol').classList.toggle('muted', !!app.muted);
  document.querySelector('.vol').setAttribute('aria-valuenow', String(app.volume ?? 0));
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// Header dot follows what the remote sees.
function setDot(on) { $('connDot').className = 'dot ' + (on ? 'on' : 'off'); }

let refreshing = false;
async function refreshNow() {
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
      rpc('Player.GetItem', { playerid: player, properties: ['title', 'file', 'showtitle'] }),
      rpc('Player.GetProperties', {
        playerid: player,
        properties: ['time', 'totaltime', 'percentage', 'speed', 'subtitleenabled', 'currentsubtitle', 'subtitles', 'currentaudiostream', 'audiostreams']
      })
    ]);
    props = pr;
    const item = it?.item || {};
    nowFile = (item.file || '').split('|')[0];
    $('now').classList.remove('idle');
    $('nowTitle').textContent = item.title || item.label || safeDecode(nowFile.split(/[/?#]/).filter(Boolean).pop() || '') || 'Kodi';
    $('copyNow').hidden = !/^https?:/i.test(nowFile);
    $('barFill').style.width = (pr.percentage || 0) + '%';
    $('bar').setAttribute('aria-valuenow', String(Math.round(pr.percentage || 0)));
    $('tNow').textContent = clock(pr.time);
    $('tTotal').textContent = clock(pr.totaltime);
    $('ppIcon').innerHTML = pr.speed === 0
      ? '<path d="M7 5v14l11-7z"/>'
      : '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
    const sub = pr.currentsubtitle;
    // An external subtitle file may come with an empty name and language: still on.
    $('subName').textContent = !pr.subtitleenabled || !sub ? t('off')
      : (langName(sub.language) || sub.name || t('on'));
    const au = pr.currentaudiostream;
    $('audioName').textContent = au ? (langName(au.language) || au.name || '–') : '–';
  } catch (e) {
    renderIdle();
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

const ACTIONS = {
  playpause: () => player == null ? rpc('Input.Select') : rpc('Player.PlayPause', { playerid: player }),
  stop: () => player != null && rpc('Player.Stop', { playerid: player }),
  back30: () => player != null && rpc('Player.Seek', { playerid: player, value: { seconds: -30 } }),
  fwd30: () => player != null && rpc('Player.Seek', { playerid: player, value: { seconds: 30 } }),
  mute: () => rpc('Application.SetMute', { mute: 'toggle' }),
  volup: () => rpc('Application.SetVolume', { volume: 'increment' }),
  voldown: () => rpc('Application.SetVolume', { volume: 'decrement' }),
  sub: cycleSubtitle,
  audio: () => {
    if (player == null) return;
    // Kodi answers 'next' with an error when the video has a single audio track
    if ((props?.audiostreams || []).length < 2) { setStatus(t('one_audio')); return; }
    return rpc('Player.SetAudioStream', { playerid: player, stream: 'next' });
  }
};

// ---- subtitle / audio picker

let menuType = null;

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

function openTrackMenu(type) {
  if (menuType === type) { closeTrackMenu(); return; }
  if (player == null || !props) { setStatus(t('nothing_playing')); return; }
  closeTrackMenu();
  menuType = type;
  const list = $('trackMenuList');
  list.textContent = '';
  if (type === 'sub') {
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
  $('trackMenu').hidden = false;
  $(type === 'sub' ? 'subBtn' : 'audioBtn').setAttribute('aria-expanded', 'true');
  (list.querySelector('[aria-selected="true"]') || list.querySelector('button'))?.focus();
}

function closeTrackMenu() {
  if (!menuType) return;
  $(menuType === 'sub' ? 'subBtn' : 'audioBtn').setAttribute('aria-expanded', 'false');
  menuType = null;
  $('trackMenu').hidden = true;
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
    if (menuType && !e.target.closest('#trackMenu, [data-menu]')) closeTrackMenu();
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

  $('copyNow').onclick = async () => {
    await navigator.clipboard.writeText(nowFile);
    setStatus(t('copied'), 'ok');
  };

  // Typing box: text goes to Kodi's open keyboard; a link plays the video.
  const box = $('typeText');
  const updateMode = () => { $('typeSend').textContent = URL_RE.test(box.value.trim()) ? t('type_play') : t('type_send'); };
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

  // Keyboard as remote (not while typing in the box).
  const KEYS = {
    ArrowUp: () => rpc('Input.Up'), ArrowDown: () => rpc('Input.Down'),
    ArrowLeft: () => rpc('Input.Left'), ArrowRight: () => rpc('Input.Right'),
    Enter: () => rpc('Input.Select'), Backspace: () => rpc('Input.Back'),
    ' ': ACTIONS.playpause, '+': ACTIONS.volup, '=': ACTIONS.volup, '-': ACTIONS.voldown,
    m: ACTIONS.mute, s: ACTIONS.sub, a: ACTIONS.audio, x: ACTIONS.stop,
    '[': ACTIONS.back30, ']': ACTIONS.fwd30,
    h: () => rpc('Input.Home'), c: () => rpc('Input.ContextMenu'), i: () => rpc('Input.Info')
  };
  // A mouse click must not leave focus on the button: Enter would then press that
  // button again (e.g. an arrow) instead of sending OK to Kodi.
  $('paneRemote').addEventListener('mousedown', e => {
    if (e.target.closest('button')) e.preventDefault();
  });
  document.addEventListener('keydown', e => {
    if (menuType) {
      // inside the picker: arrows move, Enter picks (button default), Esc closes
      const opts = [...$('trackMenuList').querySelectorAll('button')];
      const i = opts.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeTrackMenu(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); opts[Math.max(i - 1, 0)]?.focus(); }
      return;
    }
    if ($('paneRemote').hidden || e.target === box || e.ctrlKey || e.metaKey || e.altKey) return;
    const fn = KEYS[e.key];
    if (!fn) return;
    // Enter/space on a focused button already click it; don't send twice.
    if ((e.key === 'Enter' || e.key === ' ') && e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    run(fn);
  });
}

// ---------------------------------------------------------------- start

async function init() {
  await initI18n();
  applyI18n();
  $('typeSend').textContent = t('type_send');

  $('options').onclick = () => chrome.runtime.openOptionsPage();
  $('tabVideos').onclick = () => showTab('videos');
  $('tabRemote').onclick = () => showTab('remote');
  wireRemote();

  const [{ host }, { popupTab }] = await Promise.all([
    chrome.storage.sync.get({ host: '' }),
    chrome.storage.local.get({ popupTab: 'videos' })
  ]);
  if (!host) setStatus(t('unset_status'), 'error');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) currentTabId = tab.id;

  showTab(popupTab);
  if (tab) loadVideos(tab);
  if (await loadConnection(host)) showHelperBanner();
}

init();
