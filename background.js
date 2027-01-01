// ShareKodi — background service worker (Manifest V3)
//
// 1) Watches network traffic of every tab (iframes included) and records
//    video sources: HLS (.m3u8), DASH (.mpd) and plain files (.mp4 ...).
// 2) On right click, picks the best source and sends it to Kodi via JSON-RPC
//    (Player.Open), with Referer / User-Agent appended in Kodi's "url|headers" form.
// 3) Once Kodi plays, picks the preferred audio / subtitle language (options page).
// 4) Relays remote-control commands from the popup (a fixed list of JSON-RPC methods).

importScripts('i18n.js', 'videosize.js', 'langprefs.js');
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
const SUBTITLE = 'Altyazı';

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
    // Same address seen again, now with the playlist text from memory: keep that.
    if (entry.content && !existing.content) {
      Object.assign(existing, { content: entry.content, how: entry.how, note: entry.note || existing.note, lang: existing.lang || entry.lang || '' });
      scheduleSave(media);
      recordHistory(tabId, existing).catch(() => {});
    } else if (entry.note && !existing.note) {
      // The same playlist again with its quality read from it.
      existing.note = entry.note;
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
  if (h.includes(':')) return /^(::1?$|::ffff:|f[cd]|fe[89ab])/.test(h);
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return !h.includes('.') || /\.(local|localhost)$/.test(h);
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
      if (!sizeReadable(res)) { ctrl.abort(); return null; }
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
      return await streamHead(await fetch(url, { headers: { Range: `bytes=0-${n - 1}` }, signal: ctrl.signal, credentials: 'omit' }), n);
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

// Segmented subtitles arrive as many small .vtt files from one folder: keep one per folder.
// Other subtitles (one file per language, often from the same API folder) are all kept.
async function addSubtitle(tabId, entry) {
  const folder = u => u.split(/[?#]/)[0].replace(/[^/]*$/, '');
  const segment = u => /^https?:/i.test(u) && /\.vtt$/i.test(u.split(/[?#]/)[0]);
  const media = await getMedia();
  const list = media[tabId] || [];
  if (segment(entry.url) && !list.some(m => m.url === entry.url) &&
      list.some(m => m.kind === SUBTITLE && segment(m.url) && folder(m.url) === folder(entry.url))) return;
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

function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1, 12) || null;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') return u.searchParams.get('v');
      return u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1] || null;
    }
  } catch { /* not a URL */ }
  return null;
}

// What to play. entry: the detected media record, when there is one
// (carries kind, frameId and, for playlists from memory, the playlist text).
// How a queued item is listed: the page title and, as one page gives several, the video's size.
function queueLabel(title, entry, fallback) {
  const size = /(?:^|;)res=(\d+x\d+)/.exec(entry?.note || '')?.[1] || '';
  return title ? [title, size].filter(Boolean).join(' · ') : fallback;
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

// Prefer sources from the frame that was right-clicked; streams (HLS/DASH) over files;
// within a kind, the earliest one (an HLS master playlist is fetched before its variants).
// Playlists that exist only in memory are usable only through the Kodi helper.
function pickBest(all, frameId, helper = false) {
  const list = all.filter(m => m.kind !== SUBTITLE && (helper || /^https?:/i.test(m.url)));
  const inFrame = list.filter(m => m.frameId === frameId);
  const pool = inFrame.length ? inFrame : list;
  return pool.find(m => m.kind !== 'Dosya') || pool[0] || null;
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

// The password stays on this device: older versions kept it in storage.sync.
async function kodiPass() {
  const { pass: synced } = await chrome.storage.sync.get('pass');
  const { pass } = await chrome.storage.local.get('pass');
  if (synced === undefined) return pass || '';
  if (pass === undefined) await chrome.storage.local.set({ pass: synced });
  await chrome.storage.sync.remove('pass');
  return pass ?? synced;
}
kodiPass().catch(() => {});

async function kodiRpc(method, params) {
  const s = await chrome.storage.sync.get({ host: '', port: 8080, user: 'kodi', https: false });
  if (!s.host) throw new Error(t('err_no_host'));
  s.pass = await kodiPass();

  const headers = { 'Content-Type': 'application/json' };
  if (s.user || s.pass) headers.Authorization = 'Basic ' + base64(`${s.user}:${s.pass}`);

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

// ---------- Kodi helper add-on (plugin.video.sharekodi), optional ----------

const HELPER_ID = 'plugin.video.sharekodi';

// { installed, enabled, version }. Any error (old Kodi, add-on missing) means "not there".
async function helperStatus() {
  try {
    const r = await kodiRpc('Addons.GetAddonDetails', { addonid: HELPER_ID, properties: ['enabled', 'version'] });
    return { installed: true, enabled: !!r?.addon?.enabled, version: r?.addon?.version || '' };
  } catch {
    return { installed: false, enabled: false, version: '' };
  }
}

async function helperReady() {
  return (await helperStatus()).enabled;
}

const MAX_SUBS_SENT = 8;

// Hands everything to the helper through Kodi's own JSON-RPC, then plays its plugin URL.
// Kodi refuses JSON-RPC requests over 64 KB (MAX_HTTP_POST_SIZE); stay well under it.
const STAGE_LIMIT = 48 * 1024;
const PART_LIMIT = 40 * 1024;

function utf8Length(s) {
  return new TextEncoder().encode(s).length;
}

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

async function sendParts(id, parts) {
  for (let index = 0; index < parts.length; index++) {
    await kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'stagepart', data: { id, index, text: parts[index] } });
  }
}

function versionAtLeast(v, min) {
  const a = String(v || '0').split('.').map(Number), b = min.split('.').map(Number);
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if ((a[k] || 0) !== (b[k] || 0)) return (a[k] || 0) > (b[k] || 0);
  }
  return true;
}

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

// Open through Kodi's video playlist. With a bare Player.Open of a plugin address
// Kodi may keep the music playlist current; it then reports the video player as
// player 0, and subtitle and audio commands fail ("Failed to execute method").
// Kodi's video playlist is the queue: what plays now and what comes after it (as in the
// phone app). Where the video player is in it, or null when it isn't playing from it.
async function queuePosition() {
  const players = await kodiRpc('Player.GetActivePlayers');
  const p = (players || []).find(x => x.type === 'video');
  if (!p) return null;
  const pr = await kodiRpc('Player.GetProperties', { playerid: p.playerid, properties: ['playlistid', 'position'] });
  return pr?.playlistid === 1 && pr.position >= 0 ? pr.position : null;
}

// Queued items Kodi can't name yet (a helper item is named once it plays): the page title.
async function rememberLabel(file, label) {
  if (!label) return;
  const { queueLabels = {} } = await chrome.storage.session.get('queueLabels');
  queueLabels[file] = label;
  const keys = Object.keys(queueLabels);
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete queueLabels[k];
  await chrome.storage.session.set({ queueLabels });
}

// queue: added after what is queued, started at once when nothing plays from the queue.
// Otherwise played now: while the queue plays it takes the current item's place and the
// rest of the queue still follows; with no queue playing it starts a new one.
// One at a time: a second video queued before the first has started would find Kodi idle
// and start a new queue, losing the first.
let opening = Promise.resolve();
function openVideo(file, queue = false, label = '') {
  const p = opening.then(() => openVideoNow(file, queue, label));
  opening = p.catch(() => {});
  return p;
}

// Player.Open returns before the player runs: the next video waits until the queue plays
// (10 s at most: a video that fails to open doesn't hold the next one for long).
async function untilQueuePlays() {
  for (let i = 0; i < 40; i++) {
    if ((await queuePosition().catch(() => null)) != null) return;
    await new Promise(r => setTimeout(r, 250));
  }
}

async function openVideoNow(file, queue, label) {
  await rememberLabel(file, label).catch(() => {});
  // Other add-ons' links (YouTube) are opened directly: adding them to a playlist makes
  // Kodi run the add-on just to list the item, which can hang it. Our helper is fine there.
  const otherPlugin = /^plugin:/i.test(file) && !/^plugin:\/\/plugin\.video\.sharekodi\//i.test(file);
  if (otherPlugin) {
    if (queue) throw new Error(t('err_queue_plugin'));
    return kodiRpc('Player.Open', { item: { file } });
  }
  // A failed read is not "idle": taking it for one would clear the queue.
  const at = await queuePosition();
  if (at != null) {
    if (queue) return kodiRpc('Playlist.Add', { playlistid: 1, item: { file } });
    await kodiRpc('Playlist.Insert', { playlistid: 1, position: at + 1, item: { file } });
    await kodiRpc('Player.GoTo', { playerid: 1, to: at + 1 });
    return kodiRpc('Playlist.Remove', { playlistid: 1, position: at }); // the one it replaced
  }
  try {
    await kodiRpc('Playlist.Clear', { playlistid: 1 }); // what is left from an earlier queue has played
    await kodiRpc('Playlist.Add', { playlistid: 1, item: { file } });
    const opened = await kodiRpc('Player.Open', { item: { playlistid: 1, position: 0 } });
    await untilQueuePlays();
    return opened;
  } catch (e) {
    if (queue) throw e;
    return kodiRpc('Player.Open', { item: { file } });
  }
}

// What comes after the current item, while the queue plays.
async function upNext() {
  const at = await queuePosition();
  if (at == null) return [];
  const [r, { queueLabels = {} }] = await Promise.all([
    kodiRpc('Playlist.GetItems', { playlistid: 1, properties: ['title', 'file'] }),
    chrome.storage.session.get('queueLabels')
  ]);
  return (r?.items || []).slice(at + 1).map((it, i) => ({
    position: at + 1 + i,
    label: queueLabels[it.file] || it.title || (/^plugin:/.test(it.file || '') ? '' : it.label) || it.file || 'Video'
  }));
}

async function playViaHelper(tg) {
  const media = tg.subtitles || (tg.tabId != null ? (await getMedia())[tg.tabId] || [] : []);
  const allSubs = media.filter(m => m.kind === SUBTITLE);
  const frameSubs = allSubs.filter(m => m.frameId === tg.frameId);
  // The same subtitle is often caught twice (its address and the player's copy in memory): one each.
  const seen = new Set();
  const subtitles = (frameSubs.length ? frameSubs : allSubs).filter(s => {
    const key = s.content ? 'c:' + s.content.replace(/\r/g, '').replace(/^\uFEFF/, '').trim() : 'u:' + s.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(-MAX_SUBS_SENT)
    .map(s => ({ url: /^https?:/i.test(s.url) ? s.url : '', lang: s.lang || '', label: s.label || '', content: s.content || '' }));

  const headers = await buildHeaders(tg.file, tg.referer);
  // The playlist text came from the page, so a page could point its segments at
  // another site. The helper sends these headers with every segment: no cookies then.
  if (tg.content && headers.Cookie && !sameHostOnly(tg.content, tg.file)) delete headers.Cookie;

  const kind = tg.content ? tg.kind : await realKind(tg.file, tg.referer, tg.kind, tg.page ?? await tabUrl(tg.tabId));
  const id = crypto.randomUUID().replace(/-/g, '');
  const data = {
    id,
    url: tg.content ? '' : tg.file,
    kind: { HLS: 'hls', DASH: 'dash' }[kind] || 'file',
    headers,
    subtitles,
    playlist: tg.content || '',
    title: tg.title || ''
  };
  const version = (await helperStatus()).version;
  // From 1.4.0 the helper applies them when the video starts, also later from the queue.
  if (versionAtLeast(version, '1.4.0')) {
    const p = await chrome.storage.sync.get({ audioLang: '', subLang: '', subOnlyIfForeign: true });
    if (p.audioLang || p.subLang) data.langPrefs = p;
    tg.prefsByHelper = true;
  }
  if (utf8Length(JSON.stringify(data)) > STAGE_LIMIT) {
    // Kodi's JSON-RPC takes at most 64 KB per request: send big items in parts.
    if (versionAtLeast(version, '1.0.2')) {
      // the whole item, packed: playlist and subtitle texts together
      const parts = splitForRpc(JSON.stringify(data));
      await sendParts(id, parts);
      await kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'stage', data: { id, parts: parts.length, packed: true } });
      return openVideo(`plugin://${HELPER_ID}/?id=${id}`, tg.queue, tg.queueLabel);
    }
    // older helpers: subtitles only by address
    data.subtitles = data.subtitles.filter(x => x.url).map(x => ({ ...x, content: '' }));
    if (data.playlist && versionAtLeast(version, '1.0.1')) {
      const parts = splitForRpc(data.playlist);
      data.playlist = '';
      data.parts = parts.length;
      await sendParts(id, parts);
    } else if (data.playlist && /^https?:/i.test(tg.file)) {
      data.playlist = '';
      data.url = tg.file;
    } else if (data.playlist) {
      throw new Error(t('err_helper_update'));
    }
  }
  await kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'stage', data });
  return openVideo(`plugin://${HELPER_ID}/?id=${id}`, tg.queue, tg.queueLabel);
}

async function playOnKodi(tg, helper) {
  let result;
  if (tg.file.startsWith('plugin://')) {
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
    // Kodi itself asks on the TV before turning this on.
    case 'Settings.SetSettingValue': return p.setting === 'addons.unknownsources' && p.value === true;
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
  const { host } = await chrome.storage.sync.get({ host: '' });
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

async function liveStop() {
  liveGen++;
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'live-stop' }).catch(() => {});
  kodiRpc('JSONRPC.NotifyAll', { sender: 'sharekodi', message: 'live-stop', data: {} }).catch(() => {});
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
      case 'list': return (await getMedia())[msg.tabId] || [];
      case 'send': {
        const entry = ((await getMedia())[msg.tabId] || []).find(m => m.url === msg.url) || null;
        const tg = target(msg.url, entry?.referer ?? msg.referer, entry, msg.tabId ?? null);
        tg.queue = !!msg.queue;
        const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
        tg.queueLabel = queueLabel(tab?.title, entry, tg.label);
        if (msg.tabId == null) tg.page = tg.file; // typed by the user: their own choice of host
        return playOnKodi(tg);
      }
      case 'upNext': return upNext();
      case 'queuePlay': return kodiRpc('Player.GoTo', { playerid: 1, to: msg.position });
      case 'queueRemove': return kodiRpc('Playlist.Remove', { playlistid: 1, position: msg.position });
      case 'queueClear': { // everything after the current item, from the end so positions don't shift
        for (const it of (await upNext()).reverse()) await kodiRpc('Playlist.Remove', { playlistid: 1, position: it.position });
        return true;
      }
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
      case 'ping': return kodiRpc('JSONRPC.Ping');
      default: throw new Error(t('err_unknown'));
    }
  })().then(
    result => reply({ ok: true, result }),
    e => reply({ ok: false, error: e.message })
  );
  return true; // async reply
});
