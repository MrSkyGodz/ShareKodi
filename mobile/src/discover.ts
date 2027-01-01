// Finds Kodi on the local network, like the extension's options page: Kodi's usual hostnames,
// then a /24 scan. The phone knows its own address, so its subnet goes first.
// Each host is asked two ways at once: POST /jsonrpc on the web port, and Kodi's JSON-RPC
// WebSocket on 9090, which needs no password and tells the web port. The web port alone
// can't be read where a password is set and the 401 reply hangs (Expo Go on iOS), and it
// only finds Kodi on the port typed in. The password is never sent while scanning.
import * as Network from 'expo-network';

export type Found = { host: string; port: number; open: boolean };

const HOSTNAMES = ['kodi.local', 'libreelec.local', 'coreelec.local', 'osmc.local'];
const COMMON_SUBNETS = ['192.168.1', '192.168.0', '192.168.2', '192.168.178', '10.0.0'];
const PROBE_TIMEOUT = 1500;
const CONCURRENCY = 48;

// open: true = Kodi answered "pong" (no password), false = it asks for one (realm XBMC/Kodi).
export async function probe(host: string, port: number, https = false): Promise<Found | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT);
  try {
    const res = await fetch(`${https ? 'https' : 'http'}://${host}:${port}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'JSONRPC.Ping' }),
      signal: ctrl.signal,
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

const WS_PORT = 9090;

// Kodi's JSON-RPC WebSocket ("Allow remote control from applications on other systems").
export function probeWs(host: string): Promise<Found | null> {
  return new Promise(resolve => {
    let ws: WebSocket;
    const done = (r: Found | null) => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      resolve(r);
    };
    const timer = setTimeout(() => done(null), PROBE_TIMEOUT);
    const ask = (id: number, setting: string) =>
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'Settings.GetSettingValue', params: { setting } }));
    const got: Record<number, any> = {};
    try {
      ws = new WebSocket(`ws://${host}:${WS_PORT}/jsonrpc`);
    } catch {
      done(null);
      return;
    }
    ws.onopen = () => {
      ask(1, 'services.webserverport');
      ask(2, 'services.webserverauthentication');
    };
    ws.onmessage = e => {
      let m: any;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m?.jsonrpc !== '2.0' || !(m.id in { 1: 1, 2: 1 })) return; // Kodi's own notifications
      got[m.id] = m.result?.value;
      if (1 in got && 2 in got) {
        const port = Number(got[1]);
        done(port > 0 ? { host, port, open: got[2] === false } : null);
      }
    };
    ws.onerror = () => done(null);
    ws.onclose = () => done(null);
  });
}

// Both ways at once; the WebSocket's answer wins, as it knows the web port.
async function probeBoth(host: string, port: number, https?: boolean): Promise<Found | null> {
  const [web, ws] = await Promise.all([probe(host, port, https), probeWs(host)]);
  return ws ?? web;
}

async function pool<T>(items: T[], work: (x: T) => Promise<Found | null>, stop: () => boolean, onFound: (f: Found) => void) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length && !stop()) {
        const r = await work(items[next++]);
        if (r) onFound(r);
      }
    }),
  );
}

export async function subnets(savedHost: string): Promise<string[]> {
  const list: string[] = [];
  const add = (ip: string | null | undefined) => {
    const m = ip?.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/);
    if (m && m[1] !== '0.0.0' && !list.includes(m[1])) list.push(m[1]);
  };
  // The phone's own address only means "the home network" on Wi-Fi (on mobile data it is the carrier's).
  const net = await Network.getNetworkStateAsync().catch(() => null);
  if (net?.type === Network.NetworkStateType.WIFI || net?.type === Network.NetworkStateType.ETHERNET) {
    add(await Network.getIpAddressAsync().catch(() => null));
  }
  add(savedHost);
  COMMON_SUBNETS.forEach(n => add(`${n}.1`));
  return list;
}

// Calls onFound for each Kodi as it answers, onStep with what is being scanned.
// When the phone's own subnet holds a Kodi, the common guesses are skipped.
export async function scan(opts: {
  port: number;
  https?: boolean;
  savedHost: string;
  stop: () => boolean;
  onFound: (f: Found) => void;
  onStep: (text: string) => void;
}) {
  const { port, stop, onStep } = opts;
  const seen = new Set<string>();
  const onFound = (f: Found) => {
    if (seen.has(f.host)) return;
    seen.add(f.host);
    opts.onFound(f);
  };
  onStep('Bilinen adlar deneniyor…');
  await pool(HOSTNAMES, h => probeBoth(h, port, opts.https), stop, onFound);
  const nets = await subnets(opts.savedHost);
  for (const [i, net] of nets.entries()) {
    if (stop() || (i > 0 && seen.size)) break;
    onStep(`${net}.x taranıyor (port ${port})…`);
    const hosts = Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`);
    await pool(hosts, h => probeBoth(h, port, opts.https), stop, onFound);
  }
}
