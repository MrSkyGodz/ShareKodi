// ShareKodi options: Kodi connection (with network discovery), helper add-on status,
// audio / subtitle language, cookies and interface language. Everything saves on change.
const $ = id => document.getElementById(id);
const DEFAULTS = {
  host: '', port: 8080, user: 'kodi', sendCookies: false, fileSize: true,
  audioLang: '', subLang: '', subOnlyIfForeign: true, uiLang: '', https: false, historyHours: 24
};
// Same codes as LANGS in background.js.
const LANG_CODES = ['tr', 'en', 'de', 'fr', 'es', 'it', 'ru', 'ar', 'ja', 'ko', 'pt', 'nl'];

let toastTimer = null;
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').classList.add('show');
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2200);
}

function setResult(text, kind = '') {
  $('testResult').textContent = text;
  $('testResult').className = 'result ' + kind;
}

async function msg(o) {
  return (await chrome.runtime.sendMessage(o)) || { ok: false, error: t('err_unknown') };
}

// ---------- selects (rebuilt when the interface language changes) ----------

function fillSelects(s) {
  const fill = (select, first, value) => {
    select.textContent = '';
    for (const [v, text] of first) select.add(new Option(text, v));
    for (const c of LANG_CODES) select.add(new Option(t('lang_' + c), c));
    select.value = value;
  };
  fill($('audioLang'), [['', t('opt_keep')]], s.audioLang);
  fill($('subLang'), [['', t('opt_keep')], ['off', t('opt_sub_off')]], s.subLang);

  const ui = $('uiLang');
  ui.textContent = '';
  ui.add(new Option(t('opt_ui_auto', { l: browserLang() === 'tr' ? 'Türkçe' : 'English' }), ''));
  ui.add(new Option(t('opt_ui_tr'), 'tr'));
  ui.add(new Option(t('opt_ui_en'), 'en'));
  ui.value = s.uiLang;
}

// ---------- load / save ----------

async function load() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  $('host').value = s.host;
  $('port').value = s.port;
  $('user').value = s.user;
  // stored on this device only; until the background has moved it, it may still be in sync
  $('pass').value = (await chrome.storage.local.get('pass')).pass ?? (await chrome.storage.sync.get({ pass: '' })).pass;
  $('https').checked = s.https;
  $('sendCookies').checked = s.sendCookies;
  $('fileSize').checked = s.fileSize;
  $('subOnlyIfForeign').checked = s.subOnlyIfForeign;
  fillSelects(s);
  return s;
}

async function save() {
  // Accept "http://192.168.1.50:8080/" too: keep only the host part (an https:// address turns HTTPS on).
  const typed = $('host').value.trim();
  if (/^https:\/\//i.test(typed)) $('https').checked = true;
  else if (/^http:\/\//i.test(typed)) $('https').checked = false;
  let host = $('host').value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  let port = Number($('port').value) || 8080;
  const m = host.match(/^(.+):(\d+)$/);
  if (m) { host = m[1]; port = Number(m[2]); }
  $('host').value = host;
  $('port').value = port;

  await chrome.storage.local.set({ pass: $('pass').value });
  await chrome.storage.sync.remove('pass');
  await chrome.storage.sync.set({
    host,
    port,
    user: $('user').value.trim(),
    https: $('https').checked,
    sendCookies: $('sendCookies').checked,
    fileSize: $('fileSize').checked,
    audioLang: $('audioLang').value,
    subLang: $('subLang').value,
    subOnlyIfForeign: $('subOnlyIfForeign').checked,
    uiLang: $('uiLang').value,
    historyHours: Number($('historyHours').value)
  });
}

async function showHistoryCount() {
  const res = await chrome.runtime.sendMessage({ type: 'history' }).catch(() => null);
  const n = res?.ok ? res.result.visits.length : 0;
  $('historyInfo').textContent = n ? t('opt_history_count', { n }) : '';
  $('historyClear').disabled = !n;
}

// ---------- connection test and helper status ----------

let testSeq = 0;

async function testConnection({ quiet = false } = {}) {
  const seq = ++testSeq;
  if (!$('host').value.trim()) {
    $('connPill').textContent = '';
    return;
  }
  if (!quiet) setResult(t('opt_testing'));
  const res = await msg({ type: 'rpc', method: 'XBMC.GetInfoLabels', params: { labels: ['System.FriendlyName'] } });
  if (seq !== testSeq) return; // a newer test started meanwhile
  if (res.ok) {
    const name = res.result?.['System.FriendlyName'] || $('host').value;
    if (!quiet) setResult(t('opt_test_ok', { name }), 'ok');
    $('connPill').textContent = name;
    $('connPill').className = 'pill on';
    showHelper();
  } else {
    const certProblem = $('https').checked &&
      res.error === t('err_unreachable_https', { host: `${$('host').value}:${$('port').value}` });
    if (!quiet || certProblem) {
      setResult(res.error, 'error');
      if (certProblem) {
        // one click to the page where the browser asks to trust Kodi's own certificate
        const a = document.createElement('a');
        a.href = `https://${$('host').value}:${$('port').value}/`;
        a.target = '_blank';
        a.textContent = t('opt_cert_open');
        $('testResult').append(' ', a);
      }
    }
    if (quiet && !certProblem) setResult('');
    $('connPill').textContent = t('conn_off');
    $('connPill').className = 'pill off';
  }
}

async function showHelper() {
  const res = await msg({ type: 'helper' });
  const h = res.ok ? res.result : {};
  $('helperStatus').textContent = h.enabled ? t('opt_helper_on', { v: h.version })
    : h.installed ? t('opt_helper_disabled') : t('opt_helper_missing');
  $('helperStatus').className = h.enabled ? 'state on' : 'state';
  $('wizard').hidden = !!h.enabled || !res.ok;
  if (!h.enabled && res.ok) startWizard();
  else stopWizard();
}

// ---------- helper setup wizard ----------
// Kodi's remote API can't install add-ons, so each step opens the right screen on the TV
// and the list ticks itself off as Kodi reports the step done.

const REPO_URL = 'https://mrskygodz.github.io/ShareKodi/';
const STEPS = ['wizUnknown', 'wizSource', 'wizRepo', 'wizHelper'];
let wizardTimer = null;

async function rpc(method, params) {
  const r = await msg({ type: 'rpc', method, params });
  if (!r.ok) throw new Error(r.error);
  return r.result;
}

async function wizardState() {
  const ok = p => p.then(() => true, () => false);
  const [unknown, sources, repo, helper] = await Promise.all([
    rpc('Settings.GetSettingValue', { setting: 'addons.unknownsources' }).then(r => r.value === true, () => false),
    rpc('Files.GetSources', { media: 'files' }).then(r => (r.sources || []).some(x => /mrskygodz\.github\.io\/sharekodi/i.test(x.file)), () => false),
    ok(rpc('Addons.GetAddonDetails', { addonid: 'repository.sharekodi' })),
    rpc('Addons.GetAddonDetails', { addonid: 'plugin.video.sharekodi', properties: ['enabled'] }).then(r => r.addon, () => null)
  ]);
  return {
    // once the helper is installed, only enabling it is left
    wizUnknown: unknown || !!helper,
    // a source isn't needed any more once the repository is in
    wizSource: sources || repo || !!helper,
    wizRepo: repo || !!helper,
    wizHelper: !!helper?.enabled,
    helperInstalled: !!helper
  };
}

async function refreshWizard() {
  let st;
  try { st = await wizardState(); } catch { return; }
  let current = null;
  for (const id of STEPS) {
    const done = st[id];
    if (!done && !current) current = id;
    $(id).dataset.state = done ? 'done' : id === current ? 'current' : 'todo';
  }
  $('wizEnableBtn').hidden = !(st.helperInstalled && !st.wizHelper);
  $('wizHelperBtn').hidden = st.helperInstalled;
  if (st.wizHelper) showHelper(); // finished: show the plain status again
}

function startWizard() {
  if (wizardTimer) return;
  refreshWizard();
  wizardTimer = setInterval(() => { if (!document.hidden) refreshWizard(); }, 3000);
}

function stopWizard() {
  clearInterval(wizardTimer);
  wizardTimer = null;
}

function wizNote(text, kind = '') {
  $('wizNote').textContent = text;
  $('wizNote').className = 'wiz-note ' + kind;
}

async function wizAction(fn, note) {
  try {
    await fn();
    if (note) wizNote(note);
    setTimeout(refreshWizard, 800);
  } catch (e) {
    wizNote(e.message, 'error');
  }
}

// Kodi's on-screen keyboard dialog: the address is typed only into that.
const KEYBOARD_WINDOW = 10103;

async function typeAddress() {
  try {
    const r = await rpc('GUI.GetProperties', { properties: ['currentwindow'] });
    if (r?.currentwindow?.id !== KEYBOARD_WINDOW) return wizNote(t('wiz2_note_nokbd'), 'error');
    await rpc('Input.SendText', { text: REPO_URL, done: true });
    wizNote(t('wiz2_note_typed'));
    setTimeout(refreshWizard, 800);
  } catch (e) {
    wizNote(e.message, 'error');
  }
}

// Once Kodi has read the repository's list, opening the helper's address makes Kodi ask
// "download this add-on?". Kodi needs a while after the repository is installed.
async function installHelper() {
  const id = 'plugin.video.sharekodi';
  $('wizHelperBtn').disabled = true;
  try {
    if (!(await wizardState()).wizRepo) return wizNote(t('wiz4_need_repo'), 'error');
    wizNote(t('wiz4_wait'));
    for (let i = 0; i < 20; i++) {
      const r = await rpc('Addons.GetAddons', { type: 'xbmc.python.pluginsource', installed: false, properties: ['name'] })
        .catch(() => null); // an older Kodi: by hand, below
      if (!r) break;
      if ((r.addons || []).some(a => a.addonid === id)) {
        await rpc('GUI.ActivateWindow', { window: 'videos', parameters: [`plugin://${id}/`, 'return'] });
        wizNote(t('wiz4_note'));
        return;
      }
      await new Promise(done => setTimeout(done, 3000));
    }
    await rpc('GUI.ActivateWindow', { window: 'addonbrowser', parameters: ['addons://repos/'] });
    wizNote(t('wiz4_note_manual'));
  } catch (e) {
    wizNote(e.message, 'error');
  } finally {
    $('wizHelperBtn').disabled = false;
  }
}

function wireWizard() {
  $('repoUrl').textContent = REPO_URL;
  $('wizUnknownBtn').onclick = () => wizAction(
    () => rpc('Settings.SetSettingValue', { setting: 'addons.unknownsources', value: true }), t('wiz1_note'));
  $('wizFilesBtn').onclick = () => wizAction(() => rpc('GUI.ActivateWindow', { window: 'filemanager' }), t('wiz2_note_open'));
  $('wizTypeBtn').onclick = typeAddress;
  $('wizRepoBtn').onclick = () => wizAction(
    () => rpc('GUI.ActivateWindow', { window: 'addonbrowser', parameters: ['addons://install/'] }), t('wiz3_note'));
  $('wizHelperBtn').onclick = installHelper;
  $('wizEnableBtn').onclick = () => wizAction(
    () => rpc('Addons.SetAddonEnabled', { addonid: 'plugin.video.sharekodi', enabled: true }), '');
}

// ---------- network discovery ----------
// Browsers can't send UDP (SSDP / mDNS queries), so discovery is HTTP probing:
// first the usual hostnames of Kodi boxes, then a /24 subnet scan. Each host is asked two
// ways at once, as in the phone app: POST /jsonrpc on the typed web port, and Kodi's JSON-RPC
// WebSocket on 9090, which needs no password and tells Kodi's web port, so a Kodi on another
// web port is found too.

const HOSTNAMES = ['kodi.local', 'libreelec.local', 'coreelec.local', 'osmc.local', 'kodi', 'libreelec', 'coreelec', 'osmc'];
const COMMON_SUBNETS = ['192.168.1', '192.168.0', '192.168.2', '192.168.178', '192.168.100', '192.168.50', '192.168.88', '10.0.0', '10.0.1', '172.16.0'];
const SUBNET_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const PROBE_TIMEOUT = 1500;
const CONCURRENCY = 64;

let scanning = false;
let stopRequested = false;

// Returns {host, port, open, off?} if a Kodi answers there, else null.
// open: true = it answered "pong" (no password set in Kodi),
//       false = it asks for a password (realm "XBMC"/"Kodi"). The password is never sent while scanning.
async function probe(host, port, scheme = 'http') {
  try {
    const headers = { 'Content-Type': 'application/json' };
    const res = await fetch(`${scheme}://${host}:${port}/jsonrpc`, {
      method: 'POST',
      credentials: 'omit', // never pops a browser login dialog on 401
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'JSONRPC.Ping' }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT)
    });
    if (res.status === 401) {
      return /xbmc|kodi/i.test(res.headers.get('www-authenticate') || '') ? { host, port, open: false } : null;
    }
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.result === 'pong' ? { host, port, open: true } : null;
  } catch {
    return null;
  }
}

const WS_PORT = 9090;

// Kodi's JSON-RPC WebSocket ("Allow remote control from applications on other systems").
function probeWs(host) {
  return new Promise(resolve => {
    let ws;
    const got = {};
    const done = r => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve(r);
    };
    const timer = setTimeout(() => done(null), PROBE_TIMEOUT);
    try {
      ws = new WebSocket(`ws://${host}:${WS_PORT}/jsonrpc`);
    } catch {
      done(null);
      return;
    }
    const ask = (id, setting) => ws.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'Settings.GetSettingValue', params: { setting } }));
    ws.onopen = () => {
      ask(1, 'services.webserverport');
      ask(2, 'services.webserverauthentication');
      ask(3, 'services.webserver');
    };
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m?.jsonrpc !== '2.0' || ![1, 2, 3].includes(m.id)) return; // Kodi's own notifications
      got[m.id] = m.result?.value;
      if (1 in got && 2 in got && 3 in got) {
        const port = Number(got[1]);
        done(port > 0 ? { host, port, open: got[2] === false, off: got[3] === false } : null);
      }
    };
    ws.onerror = () => done(null);
    ws.onclose = () => done(null);
  });
}

// Both ways at once; the WebSocket's answer wins, as it knows the web port.
async function probeBoth(host, port, scheme) {
  const [web, ws] = await Promise.all([probe(host, port, scheme), probeWs(host)]);
  return ws || web;
}

// ---------- turning on remote control over the WebSocket ----------

// A WebSocket to Kodi for a few calls; each may wait for an answer on the TV.
function kodiSocket(host) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${host}:${WS_PORT}/jsonrpc`);
    const waiting = new Map();
    let id = 0;
    const fail = () => {
      clearTimeout(opening);
      const e = new Error(t('opt_remote_fail'));
      reject(e);
      for (const w of waiting.values()) w.reject(e);
      waiting.clear();
    };
    const opening = setTimeout(() => { fail(); ws.close(); }, PROBE_TIMEOUT * 2);
    ws.onerror = ws.onclose = fail;
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      const w = waiting.get(m?.id);
      if (!w) return; // Kodi's own notifications
      waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message || t('err_kodi')));
      else w.resolve(m.result);
    };
    ws.onopen = () => {
      clearTimeout(opening);
      resolve({
        close: () => ws.close(),
        call: (method, params) => new Promise((res, rej) => {
          const n = ++id;
          const timer = setTimeout(() => { waiting.delete(n); rej(new Error(t('opt_remote_fail'))); }, 90000);
          waiting.set(n, { resolve: r => { clearTimeout(timer); res(r); }, reject: err => { clearTimeout(timer); rej(err); } });
          ws.send(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }));
        })
      });
    };
  });
}

async function turnOnRemote(host, password) {
  const kodi = await kodiSocket(host);
  try {
    const get = async setting => (await kodi.call('Settings.GetSettingValue', { setting }))?.value;
    const set = (setting, value) => kodi.call('Settings.SetSettingValue', { setting, value });
    // the password first: the web server is never on without one
    await set('services.webserverpassword', password);
    await set('services.webserverauthentication', true).catch(() => {}); // on by default
    await set('services.webserver', true); // Kodi asks "Proceed?" on screen
    if (await get('services.webserver') !== true) throw new Error(t('opt_remote_declined'));
    return { port: Number(await get('services.webserverport')) || 8080, user: await get('services.webserverusername') || 'kodi' };
  } finally {
    kodi.close();
  }
}

// The found Kodi's row becomes a password box.
function remoteForm(li, host) {
  const form = document.createElement('form');
  form.className = 'remote-on';
  const input = document.createElement('input');
  input.type = 'password';
  input.required = true;
  input.autocomplete = 'new-password';
  input.placeholder = t('opt_remote_pass');
  input.setAttribute('aria-label', t('opt_remote_pass'));
  const button = document.createElement('button');
  button.className = 'btn small primary';
  button.textContent = t('opt_remote_on');
  form.append(input, button);
  form.onsubmit = async e => {
    e.preventDefault();
    button.disabled = true;
    setResult(t('opt_remote_wait'));
    try {
      const r = await turnOnRemote(host, input.value);
      $('host').value = host;
      $('port').value = r.port;
      $('user').value = r.user;
      $('pass').value = input.value;
      $('https').checked = false;
      await save();
      li.remove();
      await new Promise(done => setTimeout(done, 1500)); // the web server takes a moment to start
      testConnection();
    } catch (err) {
      setResult(err.message, 'error');
      button.disabled = false;
    }
  };
  li.replaceChildren(form);
  input.focus();
}

async function runPool(items, worker, onProgress) {
  let next = 0;
  let done = 0;
  const found = [];
  const lanes = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length && !stopRequested) {
      const r = await worker(items[next++]);
      if (r) found.push(r);
      onProgress(++done);
    }
  });
  await Promise.all(lanes);
  return found;
}

function subnetsToScan(typed, savedHost) {
  const list = [];
  const add = s => { if (SUBNET_RE.test(s) && !list.includes(s)) list.push(s); };
  add(typed.trim().replace(/\.$/, '').split('.').slice(0, 3).join('.'));
  const m = savedHost.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/);
  if (m) add(m[1]);
  COMMON_SUBNETS.forEach(add);
  return list;
}

// Rows are only added: a rebuild during the scan would wipe a password being typed into one.
function showFound(results) {
  const ul = $('found');
  for (const r of results) {
    const li = document.createElement('li');
    const addr = document.createElement('span');
    addr.className = 'addr';
    addr.textContent = `${r.host}:${r.port}`;
    const state = document.createElement('span');
    state.className = r.open ? 'state-ok' : 'state-lock';
    state.textContent = r.off ? t('opt_found_off') : r.open ? t('opt_found_open') : t('opt_found_locked');
    if (r.off) state.className = 'state-lock';
    addr.append(state);
    const pick = document.createElement('button');
    pick.className = 'btn small';
    pick.textContent = t(r.off ? 'opt_remote_on' : 'opt_pick');
    pick.onclick = async () => {
      if (r.off) return remoteForm(li, r.host);
      $('host').value = r.host;
      $('port').value = r.port;
      await save();
      if (r.open) {
        toast(t('opt_picked_open', { host: r.host }));
        testConnection();
      } else if ($('pass').value) {
        testConnection();
      } else {
        setResult(t('opt_picked_locked', { host: r.host }));
        $('pass').focus();
      }
    };
    li.append(addr, pick);
    ul.append(li);
  }
}

async function scan() {
  scanning = true;
  stopRequested = false;
  $('scan').disabled = true;
  $('stop').hidden = false;
  $('found').textContent = '';

  const port = Number($('port').value) || 8080;
  const scheme = $('https').checked ? 'https' : 'http';
  const say = text => { $('scanStatus').textContent = text; };
  const results = [];
  const seen = new Set();
  const collect = list => {
    const fresh = list.filter(r => !seen.has(r.host) && seen.add(r.host));
    results.push(...fresh);
    showFound(fresh);
  };

  say(t('opt_scan_names'));
  // 127.0.0.1: Kodi on this computer
  collect(await runPool(['127.0.0.1', ...HOSTNAMES], h => probeBoth(h, port, scheme), () => {}));

  for (const net of subnetsToScan($('subnet').value, $('host').value)) {
    if (stopRequested) break;
    const hosts = Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`);
    const found = await runPool(hosts, h => probeBoth(h, port, scheme), n => say(t('opt_scan_net', { net, port, n })));
    collect(found);
    if (found.length) break; // this is our network, no need to try the others
  }

  if (stopRequested) say(t('opt_scan_stopped'));
  else if (results.length) say(t('opt_scan_found', { n: results.length }));
  else say(t(scheme === 'https' ? 'opt_scan_none_https' : 'opt_scan_none', { port }));

  scanning = false;
  $('scan').disabled = false;
  $('stop').hidden = true;
}

// ---------- start ----------

async function init() {
  await initI18n();
  applyI18n();
  const s = await load();

  // Save on every change; connection fields also re-test quietly.
  for (const id of ['host', 'port', 'user', 'pass', 'https']) {
    $(id).addEventListener('change', async () => {
      await save();
      toast(t('opt_saved'));
      testConnection({ quiet: true });
    });
  }
  $('historyHours').value = String(s.historyHours);
  showHistoryCount();
  $('historyHours').addEventListener('change', async () => {
    await save();
    if ($('historyHours').value === '0') await chrome.runtime.sendMessage({ type: 'historyClear' });
    showHistoryCount();
    toast(t('opt_saved'));
  });
  $('historyClear').addEventListener('click', async () => {
    if (!confirm(t('opt_history_confirm'))) return;
    await chrome.runtime.sendMessage({ type: 'historyClear' });
    showHistoryCount();
    toast(t('opt_history_cleared'));
  });
  for (const id of ['audioLang', 'subLang', 'subOnlyIfForeign', 'sendCookies', 'fileSize']) {
    $(id).addEventListener('change', async () => { await save(); toast(t('opt_saved')); });
  }
  $('uiLang').addEventListener('change', async () => {
    await save();
    I18N_LANG = resolveLang($('uiLang').value);
    document.documentElement.lang = I18N_LANG;
    applyI18n();
    fillSelects(await chrome.storage.sync.get(DEFAULTS));
    $('connPill').textContent = '';
    wizNote(''); // notes from the old language
    showHistoryCount();
    setResult('');
    testConnection({ quiet: true });
    toast(t('opt_saved'));
  });

  wireWizard();
  $('test').onclick = async () => { await save(); testConnection(); };
  $('scan').onclick = () => { if (!scanning) scan(); };
  $('stop').onclick = () => { stopRequested = true; };
  $('subnet').addEventListener('keydown', e => { if (e.key === 'Enter' && !scanning) scan(); });

  if (s.host) testConnection({ quiet: true });
}

init();
