// ShareKodi — background service worker (Manifest V3)
//
// 1) Watches network traffic of every tab (iframes included) and records
//    video sources: HLS (.m3u8), DASH (.mpd) and plain files (.mp4 ...).
// 2) On right click, picks the best source and sends it to Kodi via JSON-RPC
//    (Player.Open), with Referer / User-Agent appended in Kodi's "url|headers" form.
// 3) Once Kodi plays, picks the preferred audio / subtitle language (options page).
// 4) Relays remote-control commands from the popup (a fixed list of JSON-RPC methods).

importScripts('i18n.js', 'videosize.js', 'langprefs.js', 'finds.js', 'kodicore.js');
const i18nReady = initI18n();

const MENU_MAIN = 'sharekodi-send';
const MENU_LINK = 'sharekodi-link';
const MAX_PER_TAB = 30;
const UA = navigator.userAgent;

const STREAM_RE = /\.(m3u8|mpd)(?:[?#]|$)/i;
const FILE_RE = /\.(mp4|m4v|webm|mkv|mov|flv|mp3|m4a|ogg)(?:[?#]|$)/i;
// Segments, subtitles, keys and YouTube's MSE fragments are useless on their own.
const SKIP_RE = /\.(ts|m4s|aac|vtt|srt|key|jpe?g|png|gif|webp)(?:[?#]|$)|googlevideo\.com\/videoplayback/i;
const STREAM_CT_RE = /mpegurl|dash\+xml/i;
const SUB_RE = /\.(vtt|srt|ass|ssa|ttml|dfxp)(?:[?#]|$)/i;
const { SUBTITLE, isAdFind, ranked, upgrade, repeatedSegment, uniqueSubtitles, quality } = Finds;
const { HELPER_ID, youtubeId, versionAtLeast, helperAppliesPrefs, sameHostOnly, splitForRpc, sendParts, stagePayload, stage } = KodiCore;

const LINK_PATTERNS = [
  '*://*.youtube.com/*', '*://youtu.be/*', '*://*.youtube-nocookie.com/*',
  '*://*/*.m3u8*', '*://*/*.mpd*', '*://*/*.mp4*', '*://*/*.m4v*',
  '*://*/*.webm*', '*://*/*.mkv*', '*://*/*.mov*'
];

// ---------- detected media, per tab (kept in storage.session so it survives worker restarts) ----------

let mediaPromise = null;
let saveTimer = null;

function getMedia() {
  mediaPromise ??= chrome.storage.session.get('media').then(r => r.media || {});
  return mediaPromise;
}

function scheduleSave(media) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.session.set({ media }).catch(() => { /* quota: memory copy still works */ }), 250);
}

function setBadge(tabId, count) {
  chrome.action.setBadgeText({ tabId, text: count ? String(count) : '' }).catch(() => {});
}

async function addMedia(tabId, entry) {
  const media = await getMedia();
  const list = (media[tabId] ||= []);
  const existing = list.find(m => m.url === entry.url);
  if (existing) {
    const patch = upgrade(existing, entry); // same address seen again
    if (patch) {
      Object.assign(existing, patch);
      scheduleSave(media);
      recordHistory(tabId, existing).catch(() => {});
    }
    return;
  }
  list.push(entry);
  if (list.length > MAX_PER_TAB) list.shift();
  scheduleSave(media);
  setBadge(tabId, list.length);
  recordHistory(tabId, entry).catch(() => {});
  if ((entry.kind === 'Dosya' || entry.kind === 'HLS') && !entry.note && /^https?:/i.test(entry.url)) readFileSize(tabId, entry.url, entry.referer);
}

// Pages report addresses, and these reads skip CORS and private-network checks: an address
// inside the LAN is read only when the page itself is on that same host. Names that merely
// resolve to a private address are not caught.
function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h.includes(':')) return /^(::1?$|::ffff:|64:ff9b::|f[cd]|fe[89ab])/.test(h); // 64:ff9b:: is NAT64
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return !h.includes('.') || /\.(local|localhost|lan|internal|home\.arpa)$/.test(h);
}
function mayRead(target, page) {
  try {
    const host = new URL(target).hostname;
    return !isPrivateHost(host) || host === new URL(page).hostname;
  } catch { return false; }
}
// The tab's address as the browser knows it, not as the page reports it.
async function tabUrl(tabId) {
  return (tabId != null && (await chrome.tabs.get(tabId).catch(() => null))?.url) || '';
}

// A video file's picture size (1920x1080), read from the start of the file (options page).
// Video servers often answer only with the page's Referer, which a service worker's fetch
// cannot send, so a session rule adds it to this extension's own requests to that host.
// One file at a time: the rule is shared, and the server isn't asked for many at once.
const SIZE_RULE = 1;
const KIND_RULE = 2;
let kindQueue = Promise.resolve();
let sizeQueue = Promise.resolve();
function readFileSize(tabId, url, referer) {
  sizeQueue = sizeQueue.then(() => readFileSizeNow(tabId, url, referer)).catch(() => {});
}
// The session rule for the next read: this host, from the extension itself, with the Referer.
async function setSizeReferer(target, referer, id = SIZE_RULE) {
  if (!/^https?:/i.test(referer || '')) return;
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [{
      id,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Referer', operation: 'set', value: referer }] },
      condition: { requestDomains: [new URL(target).hostname], initiatorDomains: [chrome.runtime.id], tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ['xmlhttprequest'] }
    }]
  });
}
// Reads bytes of url from the extension with the page's Referer; call clearSizeReferer after.
function rangeReader(url, referer, page) {
  return async (start, end, from) => {
    const target = from ? new URL(from, url).href : url; // a playlist's segment
    if (!mayRead(target, page)) return null;
    await setSizeReferer(target, referer);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(target, { headers: { Range: `bytes=${start}-${end}` }, signal: ctrl.signal, credentials: 'omit' });
      // a redirect may have ended on a LAN host: its answer is not read
      if (!sizeReadable(res) || !mayRead(res.url, page)) { ctrl.abort(); return null; }
      return new Uint8Array(await res.arrayBuffer());
    } catch { return null; } finally { clearTimeout(timer); }
  };
}
const clearSizeReferer = () => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [SIZE_RULE] }).catch(() => {});
// A "file" that is in fact a playlist (see playlistKindOf) goes to Kodi as one.
function realKind(url, referer, kind, page) {
  if (kind !== 'Dosya' || !/^https?:/i.test(url) || !mayRead(url, page)) return Promise.resolve(kind);
  // The first bytes from the stream: a server without lengths is read too; 3 s at most.
  const readHead = async n => {
    await setSizeReferer(url, referer, KIND_RULE);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(url, { headers: { Range: `bytes=0-${n - 1}` }, signal: ctrl.signal, credentials: 'omit' });
      if (!mayRead(res.url, page)) { ctrl.abort(); return null; } // a redirect to a LAN host
      return await streamHead(res, n);
    } catch { return null; } finally { clearTimeout(timer); }
  };
  // Its own rule: a play does not wait behind the page's size reads.
  kindQueue = kindQueue.then(async () => {
    try { return (await playlistKindOf(readHead)) || kind; }
    finally { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [KIND_RULE] }).catch(() => {}); }
  });
  const p = kindQueue;
  kindQueue = p.catch(() => {});
  return p.catch(() => kind);
}

async function readFileSizeNow(tabId, url, referer) {
  const { fileSize } = await chrome.storage.sync.get({ fileSize: true });
  if (!fileSize) return;
  let size = null;
  try {
    size = await videoSize(rangeReader(url, referer, await tabUrl(tabId)));
  } finally {
    await clearSizeReferer();
  }
  if (!size) return;
  const media = await getMedia();
  const item = (media[tabId] || []).find(m => m.url === url);
  if (!item || item.note) return;
  item.note = `res=${size.width}x${size.height}`;
  scheduleSave(media);
  recordHistory(tabId, item).catch(() => {});
}

async function addSubtitle(tabId, entry) {
  const media = await getMedia();
  if (repeatedSegment(media[tabId] || [], entry)) return;
  return addMedia(tabId, entry);
}

async function clearTab(tabId) {
  const media = await getMedia();
  if (!media[tabId]) return;
  delete media[tabId];
  scheduleSave(media);
  setBadge(tabId, 0);
}

// A frame that loads a new page (the next episode in the player frame) drops
// what was found in it before, so old subtitles don't ride along.
async function clearFrame(tabId, frameId) {
  const media = await getMedia();
  const list = media[tabId];
  if (!list || !list.some(m => m.frameId === frameId)) return;
  media[tabId] = list.filter(m => m.frameId !== frameId);
  scheduleSave(media);
  setBadge(tabId, media[tabId].length);
}

// ---------- the page changed without a reload (single-page sites): start a fresh list ----------

// "#section" is the same page; "#/route" and "#!route" are app pages of their own.
function pageKey(url) {
  const i = url.indexOf('#');
  if (i < 0) return url;
  return /^#[!/]/.test(url.slice(i)) ? url : url.slice(0, i);
}

const tabPage = {}; // tabId -> page the list belongs to

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url) return;
  const page = pageKey(info.url);
  if (tabPage[tabId] === page) return; // the reload itself already cleared it
  tabPage[tabId] = page;
  clearTab(tabId);
});

// ---------- history: what was found, by page visit (storage.local, on this device only) ----------

const HISTORY_GAP = 30 * 60 * 1000;          // a pause this long on one page starts a new visit
const HISTORY_MAX_VISITS = 200;
const HISTORY_MAX_BYTES = 4 * 1024 * 1024;   // well under storage.local's 10 MB
let historyPromise = null;
let historySaveTimer = null;

async function historyHours() {
  const { historyHours } = await chrome.storage.sync.get({ historyHours: 24 });
  return Number(historyHours) || 0;
}

function getHistory() {
  historyPromise ??= chrome.storage.local.get('history').then(r => r.history || []);
  return historyPromise;
}

// Drops visits older than the kept time; playlist and subtitle texts go first when it gets big.
function pruneHistory(list, hours) {
  const since = Date.now() - hours * 3600e3;
  const kept = hours ? list.filter(v => v.last >= since).slice(-HISTORY_MAX_VISITS) : [];
  let size = JSON.stringify(kept).length;
  for (const v of kept) {
    if (size <= HISTORY_MAX_BYTES) break;
    for (const it of v.items) if (it.content) { size -= it.content.length; it.content = ''; }
  }
  list.splice(0, list.length, ...kept);
  return list;
}

function saveHistory(list) {
  clearTimeout(historySaveTimer);
  historySaveTimer = setTimeout(() => chrome.storage.local.set({ history: list }).catch(() => {}), 400);
}

async function recordHistory(tabId, entry) {
  const hours = await historyHours();
  if (!hours) return;
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; }
  if (tab.incognito || !/^https?:/i.test(tab.url || '')) return;
  const page = pageKey(tab.url);
  const list = await getHistory();
  const now = Date.now();
  let visit = list.findLast(v => v.tabId === tabId && v.page === page && now - v.last <= HISTORY_GAP);
  if (!visit) {
    visit = { id: crypto.randomUUID(), tabId, page, title: '', first: now, last: now, items: [] };
    list.push(visit);
  }
  visit.last = now;
  if (tab.title) visit.title = tab.title;
  const info = pageFor(tab);
  if (info.image) visit.image = info.image;
  const copy = {
    url: entry.url, kind: entry.kind, referer: entry.referer || '', frameId: entry.frameId ?? 0,
    how: entry.how || '', note: entry.note || '', lang: entry.lang || '', label: entry.label || '',
    content: entry.content || '', t: entry.t || now
  };
  const item = visit.items.find(i => i.url === entry.url);
  if (item) {
    if (copy.content && !item.content) Object.assign(item, copy);
  } else {
    visit.items.push(copy);
    if (visit.items.length > MAX_PER_TAB) visit.items.shift();
  }
  pruneHistory(list, hours);
  saveHistory(list);
}

function headerValue(headers, name) {
  return headers?.find(h => h.name.toLowerCase() === name)?.value || '';
}

function originReferer(initiator) {
  return initiator && initiator !== 'null' ? initiator + '/' : '';
}

function kindOf(url, contentType = '') {
  if (/\.m3u8/i.test(url) || /mpegurl/i.test(contentType)) return 'HLS';
  if (/\.mpd/i.test(url) || /dash\+xml/i.test(contentType)) return 'DASH';
  return 'Dosya';
}

const HTTP_URLS = { urls: ['http://*/*', 'https://*/*'] };

// Requests whose URL looks like media: we also get the exact Referer the browser sent.
chrome.webRequest.onSendHeaders.addListener(d => {
  if (d.tabId < 0) return;
  if (d.type === 'main_frame') { tabPage[d.tabId] = pageKey(d.url); clearTab(d.tabId); return; }
  if (d.type === 'sub_frame') { clearFrame(d.tabId, d.frameId); return; }
  if (SUB_RE.test(d.url)) {
    addSubtitle(d.tabId, {
      url: d.url, kind: SUBTITLE, frameId: d.frameId, how: 'ağ', t: Date.now(),
      referer: headerValue(d.requestHeaders, 'referer') || originReferer(d.initiator)
    });
    return;
  }
  if (SKIP_RE.test(d.url)) return;
  if (!STREAM_RE.test(d.url) && !FILE_RE.test(d.url) && d.type !== 'media') return;
  addMedia(d.tabId, {
    url: d.url,
    kind: kindOf(d.url),
    frameId: d.frameId,
    referer: headerValue(d.requestHeaders, 'referer') || originReferer(d.initiator),
    how: 'ağ',
    t: Date.now()
  });
}, HTTP_URLS, ['requestHeaders', 'extraHeaders']);

// Playlists served without an extension (e.g. /api/stream?id=42) are caught by Content-Type.
chrome.webRequest.onHeadersReceived.addListener(d => {
  if (d.tabId < 0 || STREAM_RE.test(d.url)) return;
  const ct = headerValue(d.responseHeaders, 'content-type');
  if (!STREAM_CT_RE.test(ct)) return;
  addMedia(d.tabId, {
    url: d.url,
    kind: kindOf(d.url, ct),
    frameId: d.frameId,
    referer: originReferer(d.initiator),
    how: 'ağ',
    t: Date.now()
  });
}, HTTP_URLS, ['responseHeaders']);

chrome.tabs.onRemoved.addListener(tabId => { delete tabPage[tabId]; clearTab(tabId); });

// ---------- choosing what to send ----------

// What to play. entry: the detected media record, when there is one
// (carries kind, frameId and, for playlists from memory, the playlist text).
// How a queued item is listed: the page title and, as one page gives several, the video's size.
function queueLabel(title, entry, fallback) {
  return title ? [title, quality(entry?.note)].filter(Boolean).join(' · ') : fallback;
}

function target(url, referer, entry = null, tabId = null) {
  const id = youtubeId(url);
  if (id) return { file: `plugin://plugin.video.youtube/play/?video_id=${id}`, label: `YouTube: ${id}` };
  return {
    file: url,
    referer,
    label: url.startsWith('blob:') ? t('memory_label') : url,
    kind: entry?.kind || kindOf(url),
    content: entry?.content || '',
    frameId: entry?.frameId ?? null,
    tabId
  };
}

// Prefer sources from the frame that was right-clicked, unless it holds only ads; then the
// shared order (finds.js). Playlists that exist only in memory need the Kodi helper.
function pickBest(all, frameId, helper = false) {
  const list = ranked(all, helper);
  return list.find(m => m.frameId === frameId && !isAdFind(m)) || list[0] || null;
}

async function resolve(info, tab, helper) {
  const list = (await getMedia())[tab?.id] || [];
  const known = url => list.find(m => m.url === url) || null;

  if (info.menuItemId === MENU_LINK) return target(info.linkUrl, info.pageUrl, known(info.linkUrl), tab?.id);

  const frameRef = info.frameUrl || info.pageUrl || '';
  if (info.srcUrl && /^https?:/i.test(info.srcUrl)) {
    return target(info.srcUrl, frameRef, known(info.srcUrl) || { frameId: info.frameId }, tab?.id);
  }

  for (const u of [info.frameUrl, info.pageUrl]) {
    if (youtubeId(u)) return target(u);
  }

  const best = pickBest(list, info.frameId, helper);
  return best ? target(best.url, best.referer, best, tab?.id) : null;
}

// ---------- Kodi ----------

// For sites behind a login: the browser's cookies for the video URL, so Kodi can
// fetch it as the signed-in user. Only when the user turned it on in the options.
async function cookieHeader(url) {
  const { sendCookies } = await chrome.storage.sync.get({ sendCookies: false });
  if (!sendCookies) return '';
  const cookies = await chrome.cookies.getAll({ url }).catch(() => []);
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

async function buildHeaders(url, referer) {
  const headers = { 'User-Agent': UA };
  if (referer) {
    headers.Referer = referer;
    try { headers.Origin = new URL(referer).origin; } catch { /* ignore */ }
  }
  if (/^https?:/i.test(url)) {
    const cookie = await cookieHeader(url);
    if (cookie) headers.Cookie = cookie;
  }
  return headers;
}

async function kodiFile({ file, referer }) {
  if (file.startsWith('plugin://')) return file;
  const headers = await buildHeaders(file, referer);
  return file + '|' + Object.entries(headers)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
}

function base64(text) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

// ---------- saved Kodis ----------
// storage.sync "kodis": [{ id, host, port, user, https }]
// storage.local "kodiId": the selected one (each computer has its own), "pass:<id>": its password.
// The single connection of older versions becomes the entry LEGACY_KODI. The id is fixed so that
// devices migrating on their own agree on it. The old keys stay: devices on an old version read them.
const LEGACY_KODI = 'kodi1';

// Passwords are kept on this device. Only the migrated entry falls back to the old single
// password (storage.local, before that storage.sync): another Kodi must never be sent it.
async function kodiPass(id) {
  const key = 'pass:' + id;
  const local = await chrome.storage.local.get(id === LEGACY_KODI ? [key, 'pass'] : key);
  if (local[key] !== undefined) return local[key];
  if (id !== LEGACY_KODI) return '';
  const pass = local.pass ?? (await chrome.storage.sync.get('pass')).pass;
  if (pass !== undefined) await chrome.storage.local.set({ [key]: pass });
  return pass || '';
}

// Done once: a saved list, even an empty one, is never replaced.
async function migrateKodis() {
  const s = await chrome.storage.sync.get(['kodis', 'host', 'port', 'user', 'https']);
  if (s.kodis || !s.host) return;
  await chrome.storage.sync.set({
    kodis: [{ id: LEGACY_KODI, host: s.host, port: s.port ?? 8080, user: s.user ?? 'kodi', https: !!s.https }]
  });
  await kodiPass(LEGACY_KODI);
}
migrateKodis().catch(() => {});

async function savedKodis() {
  await migrateKodis();
  const [{ kodis: list = [] }, { kodiId }] = await Promise.all([chrome.storage.sync.get('kodis'), chrome.storage.local.get('kodiId')]);
  return { list, current: list.find(k => k.id === kodiId) || list[0] || null };
}

// What the options page and the popup show.
async function kodiState() {
  const { list, current } = await savedKodis();
  return { list, id: current?.id || '', pass: current ? await kodiPass(current.id) : '' };
}

// Changes run one at a time. fn(list, selectedId) returns the new [list, selectedId].
let kodiEdits = Promise.resolve();
function changeKodis(fn) {
  const done = kodiEdits.then(async () => {
    const { list, current } = await savedKodis();
    const [next, id] = fn(list, current?.id);
    const after = next.find(k => k.id === id) || next[0] || null;
    const moved = current?.id !== after?.id || current?.host !== after?.host || current?.port !== after?.port;
    if (moved) await forgetKodi(current, after);
    await chrome.storage.sync.set({ kodis: next });
    await chrome.storage.local.set({ kodiId: after?.id || '' });
    return kodiState();
  });
  kodiEdits = done.catch(() => {});
  return done;
}

// What belongs to the Kodi being left: the live share (told while it is still selected), the
// queued items' names and, when the same entry got a new address, its sleep timer.
async function forgetKodi(from, to) {
  if (live.state === 'live' || live.state === 'connecting') await liveStop(true);
  await chrome.storage.session.remove('queueLabels');
  if (from && from.id === to?.id) await rememberSleep(from.id, null);
}

// ---------- sleep timer (run by the helper; remembered here to show it again) ----------

async function sleepTimers() {
  return (await chrome.storage.session.get('sleep')).sleep || {};
}

async function rememberSleep(id, timer) {
  const sleep = await sleepTimers();
  if (timer) sleep[id] = timer;
  else delete sleep[id];
  await chrome.storage.session.set({ sleep });
}

// The selected Kodi's running timer, { minutes, end, video }, or null.
async function sleepState() {
  const { current } = await savedKodis();
  const timer = current && (await sleepTimers())[current.id];
  return timer && timer.end > Date.now() ? timer : null;
}

// A subtitle file picked in the popup (base64), for the video playing now.
async function sendSubtitleFile(name, data) {
  if (typeof name !== 'string' || typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error(t('err_not_allowed'));
  await KodiCore.sendSubtitleFile(kodiEnv, name, data).catch(e => {
    throw new Error(({ too_big: t('sub_too_big'), nothing_playing: t('nothing_playing'),
      old_helper: t('sub_need_helper', { v: KodiCore.SUBTITLE_HELPER }) })[e.code] || e.message);
  });
}

async function setSleep(minutes, video) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 600) throw new Error(t('err_not_allowed')); // the helper takes 0..600
  const helper = await helperStatus();
  if (!helper.enabled || !versionAtLeast(helper.version, KodiCore.SLEEP_HELPER)) {
    throw new Error(t('sleep_need_helper', { v: KodiCore.SLEEP_HELPER }));
  }
  const { current } = await savedKodis();
  await KodiCore.setSleep(kodiEnv, minutes);
  const timer = minutes ? { minutes, video: !!video, end: Date.now() + minutes * 60000 } : null;
  await rememberSleep(current.id, timer);
  return timer;
}

async function kodiRpc(method, params) {
  const { current: s } = await savedKodis();
  if (!s?.host) throw new Error(t('err_no_host'));
  const pass = await kodiPass(s.id);

  const headers = { 'Content-Type': 'application/json' };
  if (s.user || pass) headers.Authorization = 'Basic ' + base64(`${s.user}:${pass}`);

  let res;
  try {
    res = await fetch(`${s.https ? 'https' : 'http'}://${s.host}:${s.port}/jsonrpc`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(6000)
    });
  } catch {
    // HTTPS: Kodi's certificate is self-signed, so the browser refuses it until the user accepts it once.
    throw new Error(t(s.https ? 'err_unreachable_https' : 'err_unreachable', { host: `${s.host}:${s.port}` }));
  }
  if (res.status === 401) throw new Error(t('err_auth'));
  if (!res.ok) throw new Error(t('err_http', { status: res.status }));
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || t('err_kodi'));
  return json.result;
}

// The picture of what Kodi plays, through Kodi's /image/ path with the password, as the phone app gets it.
async function kodiArt(src) {
  if (typeof src !== 'string' || !src || /^image:\/\/Default/i.test(src)) return '';
  const { current: s } = await savedKodis();
  if (!s?.host) return '';
  const pass = await kodiPass(s.id);
  const headers = s.user || pass ? { Authorization: 'Basic ' + base64(`${s.user}:${pass}`) } : {};
  const res = await fetch(`${s.https ? 'https' : 'http'}://${s.host}:${s.port}/image/${encodeURIComponent(src)}`,
    { headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
  const type = res?.ok ? res.headers.get('content-type') || '' : '';
  if (!type.startsWith('image/')) return '';
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 3e6) return '';
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(bin)}`;
}

// ---------- Kodi helper add-on (plugin.video.sharekodi), optional ----------
// The queue and the hand-over to the helper are in kodicore.js, shared with the phone app.

// Queued items Kodi can't name yet (a helper item is named once it plays): the page title.
async function rememberLabel(file, label) {
  const { queueLabels = {} } = await chrome.storage.session.get('queueLabels');
  queueLabels[file] = label;
  const keys = Object.keys(queueLabels);
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete queueLabels[k];
  await chrome.storage.session.set({ queueLabels });
}

const kodiEnv = {
  rpc: kodiRpc,
  setLabel: rememberLabel,
  getLabels: async () => (await chrome.storage.session.get('queueLabels')).queueLabels || {},
  queuePluginError: () => new Error(t('err_queue_plugin')),
  blockedPluginError: () => new Error(t('err_not_allowed'))
};
const openVideo = (file, queue, label) => KodiCore.openVideo(kodiEnv, file, queue, label);
const upNext = () => KodiCore.upNext(kodiEnv);
const helperStatus = () => KodiCore.helperStatus(kodiEnv);

async function helperReady() {
  return (await helperStatus()).enabled;
}

// Each tab's page name and preview picture, as content/bridge.js reports them. Only while the
// tab still shows that page; lost when the service worker restarts (the tab title is the fallback).
const pageInfo = new Map();
function pageFor(tab) {
  const info = tab && pageInfo.get(tab.id);
  return info && info.url === tab.url ? info : { title: '', image: '' };
}
chrome.tabs.onRemoved.addListener(tabId => pageInfo.delete(tabId));

async function playViaHelper(tg) {
  const media = tg.subtitles || (tg.tabId != null ? (await getMedia())[tg.tabId] || [] : []);
  const allSubs = media.filter(m => m.kind === SUBTITLE);
  const frameSubs = allSubs.filter(m => m.frameId === tg.frameId);
  const subtitles = uniqueSubtitles(frameSubs.length ? frameSubs : allSubs);

  const headers = await buildHeaders(tg.file, tg.referer);
  // The playlist text came from the page, so a page could point its segments at
  // another site. The helper sends these headers with every segment: no cookies then.
  if (tg.content && headers.Cookie && !sameHostOnly(tg.content, tg.file)) delete headers.Cookie;

  const kind = tg.content ? tg.kind : await realKind(tg.file, tg.referer, tg.kind, tg.page ?? await tabUrl(tg.tabId));
  const id = crypto.randomUUID().replace(/-/g, '');
  const version = (await helperStatus()).version;
  let prefs = {};
  if (helperAppliesPrefs(version)) {
    prefs = await chrome.storage.sync.get({ audioLang: '', subLang: '', subOnlyIfForeign: true });
    tg.prefsByHelper = true;
  }
  const data = stagePayload({ id, url: tg.file, content: tg.content, kind, headers, subtitles, title: tg.title, image: tg.image, prefs, version });
  const file = await stage(kodiEnv, data, version, async data => {
    // older helpers: subtitles only by address
    data.subtitles = data.subtitles.filter(x => x.url).map(x => ({ ...x, content: '' }));
    if (data.playlist && versionAtLeast(version, '1.0.1')) {
      const parts = splitForRpc(data.playlist);
      data.playlist = '';
      data.parts = parts.length;
      await sendParts(kodiEnv, id, parts);
    } else if (data.playlist && /^https?:/i.test(tg.file)) {
      data.playlist = '';
      data.url = tg.file;
    } else if (data.playlist) {
      throw new Error(t('err_helper_update'));
    }
    return data;
  });
  return openVideo(file, tg.queue, tg.queueLabel);
}

async function playOnKodi(tg, helper) {
  let result;
  if (/^plugin:/i.test(tg.file)) {
    result = await openVideo(tg.file, tg.queue, tg.queueLabel);
  } else if (helper ?? await helperReady()) {
    result = await playViaHelper(tg);
  } else {
    if (!/^https?:/i.test(tg.file)) throw new Error(t('need_helper'));
    result = await openVideo(await kodiFile(tg), tg.queue, tg.queueLabel);
  }
  if (!tg.prefsByHelper && !tg.queue) applyLanguagePrefs().catch(() => { /* best effort */ });
  return result;
}

// ---------- audio / subtitle language ----------
// The matching and picking are in langprefs.js, shared with the phone app.

// Returns a short description of what was changed (also shown as a notification), or ''.
async function applyLanguagePrefs() {
  const p = await chrome.storage.sync.get({ audioLang: '', subLang: '', subOnlyIfForeign: true });
  const changes = await langPrefsApply(kodiRpc, p);
  const done = changes.map(c => ({
    audio: () => t('lang_audio', { l: t('lang_' + c.lang) }),
    sub: () => t('lang_sub', { l: t('lang_' + c.lang) }),
    subOff: () => t('lang_sub_off'),
    subMissing: () => t('lang_sub_missing', { l: t('lang_' + c.lang) })
  })[c.what]());
  if (done.length) notify(t('notif_lang'), done.join(' · '));
  return done.join(' · ');
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message: message.length > 200 ? message.slice(0, 197) + '...' : message
  });
}

// ---------- context menu ----------

async function createMenus() {
  await i18nReady;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_MAIN,
      title: t('menu_send'),
      contexts: ['video', 'audio', 'frame', 'page']
    });
    chrome.contextMenus.create({
      id: MENU_LINK,
      title: t('menu_link'),
      contexts: ['link'],
      targetUrlPatterns: LINK_PATTERNS
    });
  });
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // First install: open the settings so the user can find their Kodi right away.
  if (reason === 'install') chrome.runtime.openOptionsPage();
  createMenus();
});

// Interface language changed in the options: new texts for menus and notifications.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.uiLang) {
    I18N_LANG = resolveLang(changes.uiLang.newValue);
    createMenus();
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  await i18nReady;
  const helper = await helperReady();
  const tg = await resolve(info, tab, helper);
  if (!tg) {
    notify(t('notif_not_found'), t('notif_not_found_body'));
    return;
  }
  try {
    await playOnKodi(tg, helper);
    notify(t('notif_playing'), tg.label);
  } catch (e) {
    notify(t('notif_failed'), e.message);
  }
});

// ---------- keyboard shortcuts (chrome://extensions/shortcuts) ----------
// They work on any page; set to "Global" there, also outside Chrome.

async function videoPlayer() {
  const players = await kodiRpc('Player.GetActivePlayers');
  const p = (players || []).find(x => x.type === 'video') || (players || [])[0];
  return p ? p.playerid : null;
}

const SHORTCUTS = {
  'play-pause': async () => { const id = await videoPlayer(); if (id != null) await kodiRpc('Player.PlayPause', { playerid: id }); },
  'stop': async () => { const id = await videoPlayer(); if (id != null) await kodiRpc('Player.Stop', { playerid: id }); },
  'seek-back': async () => { const id = await videoPlayer(); if (id != null) await kodiRpc('Player.Seek', { playerid: id, value: { seconds: -30 } }); },
  'seek-forward': async () => { const id = await videoPlayer(); if (id != null) await kodiRpc('Player.Seek', { playerid: id, value: { seconds: 30 } }); },
  'volume-up': () => kodiRpc('Application.SetVolume', { volume: 'increment' }),
  'volume-down': () => kodiRpc('Application.SetVolume', { volume: 'decrement' }),
  'mute': () => kodiRpc('Application.SetMute', { mute: 'toggle' }),
  'send-page': async (tab) => {
    const helper = await helperReady();
    const tg = tab && await resolve({ pageUrl: tab.url }, tab, helper);
    if (!tg) { notify(t('notif_not_found'), t('notif_not_found_body')); return; }
    await playOnKodi(tg, helper);
    notify(t('notif_playing'), tg.label);
  }
};

chrome.commands?.onCommand.addListener(async (command, tab) => {
  await i18nReady;
  const fn = SHORTCUTS[command];
  if (!fn) return;
  try {
    if (!tab) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await fn(tab);
  } catch (e) {
    notify(t('notif_failed'), e.message);
  }
});

// ---------- messages from popup / options ----------

// The remote in the popup may only use these Kodi commands.
const REMOTE_METHODS = new Set([
  'Input.Up', 'Input.Down', 'Input.Left', 'Input.Right', 'Input.Select', 'Input.Back',
  'Input.Home', 'Input.ContextMenu', 'Input.Info', 'Input.SendText', 'Player.SetTempo', 'Player.SetSpeed',
  'Player.GetActivePlayers', 'Player.GetItem', 'Player.GetProperties', 'Player.PlayPause',
  'Player.Stop', 'Player.Seek', 'Player.SetSubtitle', 'Player.SetAudioStream',
  'Application.GetProperties', 'Application.SetVolume', 'Application.SetMute',
  'XBMC.GetInfoLabels'
]);

// The setup wizard on the options page needs a few more commands, each held to
// exactly what the wizard does with it.
const SETUP_WINDOWS = [ // window and the only parameters it may be opened with
  ['filemanager'], ['systemsettings'],
  ['addonbrowser', 'addons://install/'], ['addonbrowser', 'addons://repos/'],
  ['videos', `plugin://${HELPER_ID}/`, 'return']
].map(w => JSON.stringify(w));
// The remote's chapter and 10 minute buttons; Input.ExecuteAction can do far more.
const REMOTE_ACTIONS = new Set(['chapterorbigstepforward', 'chapterorbigstepback', 'bigstepforward', 'bigstepback']);
const SETUP_ADDONS = new Set([HELPER_ID, 'repository.sharekodi']);
function setupAllowed(method, p) {
  switch (method) {
    case 'Files.GetSources': return true;
    case 'Addons.GetAddonDetails': return SETUP_ADDONS.has(p.addonid);
    case 'Addons.SetAddonEnabled': return SETUP_ADDONS.has(p.addonid) && p.enabled === true;
    // unknownsources: setup wizard; usedisplayasclock: the remote's speed picker needs it on.
    case 'Settings.GetSettingValue': return ['addons.unknownsources', 'videoplayer.usedisplayasclock'].includes(p.setting);
    // unknownsources: Kodi asks on the TV first; usedisplayasclock: a chosen speed needs it (KodiCore.setSpeed).
    // usedisplayasclock may also go back off when a tempo did not take.
    case 'Settings.SetSettingValue': return (p.setting === 'addons.unknownsources' && p.value === true) || (p.setting === 'videoplayer.usedisplayasclock' && typeof p.value === 'boolean');
    case 'GUI.ActivateWindow': return SETUP_WINDOWS.includes(JSON.stringify([p.window, ...(p.parameters || [])]));
    case 'GUI.GetProperties': return JSON.stringify(p.properties) === '["currentwindow"]';
    case 'Addons.GetAddons': return p.type === 'xbmc.python.pluginsource' && p.installed === false;
    default: return false;
  }
}

// ---------- live tab sharing ----------
// The popup gets a tab capture stream id on the user's click; the offscreen document captures,
// encodes and streams it to the helper on the TV over a WebSocket opened for this session only.

const LIVE_PORT = 47801;
const LIVE_MIN_HELPER = '1.3.5';  // 1.3.5 keeps Chrome's continuation frames (large keyframes)
let live = { state: 'off' }; // { state, tabId, status, error }
let liveGen = 0;              // bumped by every start and stop: a start that was stopped meanwhile gives up

function liveToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function ensureOffscreen() {
  const has = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (has.length) return;
  await chrome.offscreen.createDocument({
    url: 'live/offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Encode the shared tab and stream it to the user\'s Kodi.'
  });
}

function setLive(next) {
  const prevTab = live.tabId;
  live = next;
  const restoreCount = tabId => getMedia().then(m => setBadge(tabId, (m[tabId] || []).length));
  if (prevTab != null && prevTab !== next.tabId) restoreCount(prevTab);
  if (next.tabId != null) {
    const on = next.state === 'live' || next.state === 'connecting';
    chrome.action.setBadgeBackgroundColor({ tabId: next.tabId, color: on ? '#d93025' : '#666' }).catch(() => {});
    if (on) chrome.action.setBadgeText({ tabId: next.tabId, text: 'TV' }).catch(() => {});
    else restoreCount(next.tabId);
  }
}

async function liveStart(tabId, streamId) {
  const helper = await helperStatus();
  if (!helper.enabled || !versionAtLeast(helper.version, LIVE_MIN_HELPER)) {
    throw new Error(t('live_need_helper', { v: LIVE_MIN_HELPER }));
  }
  if (live.state === 'live' || live.state === 'connecting') await liveStop();
  const gen = ++liveGen;
  const host = (await savedKodis()).current?.host;
  const token = liveToken();
  setLive({ state: 'connecting', tabId });
  let res;
  try {
    await kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'live-start', data: { token, port: LIVE_PORT } });
    if (gen !== liveGen) return false;   // stopped while connecting
    await ensureOffscreen();
    if (gen !== liveGen) return false;
    res = await chrome.runtime.sendMessage({
      target: 'offscreen', type: 'live-start', streamId,
      wsUrl: `ws://${host}:${LIVE_PORT}/live?t=${token}`
    });
  } catch (e) {
    res = { ok: false, error: e.message };
  }
  if (gen !== liveGen) {                 // stopped while the offscreen page was connecting
    if (res?.ok) await liveStop();
    return false;
  }
  if (!res?.ok) {
    setLive({ state: 'off', tabId, error: res?.error || 'error' });
    await chrome.offscreen.closeDocument().catch(() => {});
    throw new Error(t('live_err_connect', { port: LIVE_PORT }) + (res?.error ? ' (' + res.error + ')' : ''));
  }
  return true;
}

// wait: return only once Kodi is told (before another Kodi is selected).
async function liveStop(wait = false) {
  liveGen++;
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'live-stop' }).catch(() => {});
  const told = kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'live-stop', data: {} }).catch(() => {});
  if (wait) await told;
  setLive({ state: 'off', tabId: live.tabId });
  await chrome.offscreen.closeDocument().catch(() => {});
  return true;
}

chrome.tabs.onRemoved.addListener(tabId => { if (live.tabId === tabId && live.state !== 'off') liveStop(); });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    await i18nReady;
    // Only 'found' comes from content scripts: a taken-over page must not drive the rest.
    // (The options page runs in a tab too, so the sender's address is what tells them apart.)
    if (msg.type !== 'found' && !sender.url?.startsWith(chrome.runtime.getURL(''))) throw new Error(t('err_not_allowed'));
    switch (msg.type) {
      case 'art':
        return kodiArt(msg.src);
      case 'rpc':
        if (msg.method === 'Input.ExecuteAction' && REMOTE_ACTIONS.has(msg.params?.action)) return kodiRpc(msg.method, msg.params);
        if (!REMOTE_METHODS.has(msg.method) && !setupAllowed(msg.method, msg.params || {})) {
          throw new Error(t('err_not_allowed'));
        }
        return kodiRpc(msg.method, msg.params);
      case 'found': { // from content/bridge.js: something hook.js found inside the page
        const tabId = sender.tab?.id;
        if (tabId == null || tabId < 0) return;
        const isSub = msg.kind === SUBTITLE || SUB_RE.test(msg.url);
        if (!isSub && SKIP_RE.test(msg.url)) return;
        // Pages report these: web addresses, or a playlist that is only in memory.
        if (!/^https?:/i.test(msg.url) && !(/^blob:/i.test(msg.url) && msg.content)) return;
        const entry = {
          url: msg.url,
          kind: isSub ? SUBTITLE : (msg.kind || kindOf(msg.url)),
          frameId: sender.frameId ?? 0,
          referer: msg.referer || '',
          how: msg.how || '',
          note: msg.note || '',
          lang: msg.lang || '',
          label: msg.label || '',
          // a subtitle keeps its text: the page fetched it with the site's own login
          content: msg.content || '',
          t: Date.now()
        };
        return isSub ? addSubtitle(tabId, entry) : addMedia(tabId, entry);
      }
      case 'page': { // from content/bridge.js: the page's name and preview picture
        const tabId = sender.tab?.id;
        if (tabId == null || tabId < 0 || sender.frameId) return;
        pageInfo.set(tabId, { url: sender.tab.url, title: String(msg.title || '').slice(0, 200), image: /^https?:/i.test(msg.image) ? String(msg.image).slice(0, 2000) : '' });
        return;
      }
      case 'list': return ((await getMedia())[msg.tabId] || []).map(m => ({ ...m, ad: isAdFind(m) })); // the popup lists ads last too
      case 'send': {
        const entry = ((await getMedia())[msg.tabId] || []).find(m => m.url === msg.url) || null;
        const tg = target(msg.url, entry?.referer ?? msg.referer, entry, msg.tabId ?? null);
        tg.queue = !!msg.queue;
        const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
        const info = pageFor(tab);
        tg.title = info.title || tab?.title || '';
        tg.image = info.image;
        tg.queueLabel = queueLabel(tab?.title, entry, tg.label);
        if (msg.tabId == null) tg.page = tg.file; // typed by the user: their own choice of host
        return playOnKodi(tg);
      }
      case 'upNext': return upNext();
      case 'queuePlay': return KodiCore.playQueued(kodiEnv, msg.position);
      case 'queueRemove': return KodiCore.removeQueued(kodiEnv, msg.position);
      case 'queueClear': await KodiCore.clearUpNext(kodiEnv); return true;
      case 'history': {
        const hours = await historyHours();
        const visits = pruneHistory(await getHistory(), hours);
        // the popup needs no playlist or subtitle texts, only whether there is one
        return {
          hours,
          visits: visits.map(v => ({ ...v, items: v.items.map(({ content, ...i }) => ({ ...i, hasContent: !!content })) })).reverse()
        };
      }
      case 'historySend': {
        const visit = (await getHistory()).find(v => v.id === msg.visitId);
        const entry = visit?.items.find(i => i.url === msg.url);
        if (!entry) throw new Error(t('err_history_gone'));
        const tg = target(entry.url, entry.referer, entry, null);
        tg.subtitles = visit.items.filter(i => i.kind === SUBTITLE);
        tg.queue = !!msg.queue;
        tg.queueLabel = queueLabel(visit.title, entry, tg.label);
        tg.title = visit.title || '';
        tg.image = visit.image || '';
        tg.page = visit.page;
        return playOnKodi(tg);
      }
      case 'historyClear': {
        clearTimeout(historySaveTimer);
        (await getHistory()).length = 0;
        await chrome.storage.local.set({ history: [] });
        return true;
      }
      case 'liveStart': return liveStart(msg.tabId, msg.streamId);
      case 'liveStop': return liveStop();
      case 'liveState': return live;
      case 'live-status': {
        const s = msg.status || {};
        if (live.state === 'off' || s.reason === 'replaced') return true;  // from a session already stopped
        if (s.state === 'stopped') {
          // closed: stopped on the TV; ended: the shared tab was closed. Neither is an error.
          setLive({ state: 'off', tabId: live.tabId, error: s.reason && !/^(stopped|done|closed|ended)$/.test(s.reason) ? s.reason : '' });
          chrome.offscreen.closeDocument().catch(() => {});
          kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'live-stop', data: {} }).catch(() => {});
        } else {
          live = { ...live, state: s.state, status: s };
        }
        return true;
      }
      case 'helper': return helperStatus();
      case 'kodiList': return kodiState();
      case 'kodiSelect': return changeKodis(list => [list, msg.id]);
      case 'kodiSave': {
        const { id, host, port, user, https } = msg.kodi;
        if (!id || !host) throw new Error(t('err_no_host'));
        await chrome.storage.local.set({ ['pass:' + id]: msg.pass || '' });
        const entry = { id, host, port, user, https };
        return changeKodis(list => [list.some(k => k.id === id) ? list.map(k => k.id === id ? entry : k) : [...list, entry], id]);
      }
      case 'kodiDelete': {
        const state = await changeKodis((list, selected) => [list.filter(k => k.id !== msg.id), selected]);
        await chrome.storage.local.remove('pass:' + msg.id);
        await rememberSleep(msg.id, null);
        return state;
      }
      case 'sleep': return setSleep(msg.minutes, msg.video);
      case 'subtitleFile': return sendSubtitleFile(msg.name, msg.data);
      case 'sleepState': return sleepState();
      case 'ping': return kodiRpc('JSONRPC.Ping');
      default: throw new Error(t('err_unknown'));
    }
  })().then(
    result => reply({ ok: true, result }),
    e => reply({ ok: false, error: e.message })
  );
  return true; // async reply
});
