// Finding Kodi on the network: the probes and candidate lists, shared by the extension's options
// page (options.js) and the phone app (copied by mobile/scripts/sync-hook.mjs).
// Each host is asked two ways at once: POST /jsonrpc on the web port, and Kodi's JSON-RPC
// WebSocket on 9090, which needs no password and tells the web port, so a Kodi on another web
// port is found too. The web port alone can't be read where a password is set and the 401 reply
// hangs (Expo Go on iOS). The password is never sent while scanning.

const HOSTNAMES = ['kodi.local', 'libreelec.local', 'coreelec.local', 'osmc.local', 'kodi', 'libreelec', 'coreelec', 'osmc'];
const COMMON_SUBNETS = ['192.168.1', '192.168.0', '192.168.2', '192.168.178', '192.168.100', '192.168.50', '192.168.88', '10.0.0', '10.0.1', '172.16.0'];
const PROBE_TIMEOUT = 1500;
const WS_PORT = 9090;

// Returns {host, port, open} if a Kodi answers there, else null.
// open: true = it answered "pong" (no password set in Kodi),
//       false = it asks for a password (realm "XBMC"/"Kodi").
// options: extra fetch options (the extension omits credentials).
async function probe(host, port, scheme = 'http', options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT);
  try {
    const res = await fetch(`${scheme}://${host}:${port}/jsonrpc`, {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'JSONRPC.Ping' }),
      signal: ctrl.signal
    });
    if (res.status === 401) {
      return /xbmc|kodi/i.test(res.headers.get('www-authenticate') || '') ? { host, port, open: false } : null;
    }
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.result === 'pong' ? { host, port, open: true } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Kodi's JSON-RPC WebSocket ("Allow remote control from applications on other systems").
// off: true = Kodi is there, but its web server (remote control via HTTP) is turned off.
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
async function probeBoth(host, port, scheme, options = {}) {
  const [web, ws] = await Promise.all([probe(host, port, scheme, options), probeWs(host)]);
  return ws || web;
}

// Runs work(item) on up to `lanes` items at a time until done or stop() says so.
async function runPool(items, work, { lanes, stop, onFound, onProgress = () => {} }) {
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => {
    while (next < items.length && !stop()) {
      const r = await work(items[next++]);
      if (r) onFound(r);
      onProgress(++done);
    }
  }));
}

// The /24 networks to scan, likeliest first: `typed` is what the user entered as a network
// ("192.168.1" or an address in it), `addresses` are IPv4 addresses known to be on the home
// network (this device's own first, then the saved Kodi), then the common guesses.
function subnetsToScan(typed, addresses) {
  const list = [];
  const add = net => {
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(net) && !/^(0|127)\./.test(net) && !list.includes(net)) list.push(net);
  };
  add(String(typed || '').trim().replace(/\.$/, '').split('.').slice(0, 3).join('.'));
  for (const a of addresses) add(String(a || '').match(/^(\d+\.\d+\.\d+)\.\d+$/)?.[1]);
  COMMON_SUBNETS.forEach(add);
  return list;
}

function subnetHosts(net) {
  return Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`);
}
