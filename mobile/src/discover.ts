// Finds Kodi on the local network with the probes and lists the extension also uses
// (discoverCore.ts, from discover.js): Kodi's usual hostnames, then a /24 scan. The phone knows
// its own address, so its subnet goes first.
import * as Network from 'expo-network';
import { HOSTNAMES, probeBoth, runPool, subnetHosts, subnetsToScan, turnOnRemote } from './discoverCore';
import { t } from './i18n';

export { turnOnRemote };

// off: Kodi is there but remote control over HTTP is turned off, so it can't be used yet
export type Found = { host: string; port: number; open: boolean; off?: boolean };

const CONCURRENCY = 48;

async function subnets(savedHost: string): Promise<string[]> {
  // The phone's own address only means "the home network" on Wi-Fi (on mobile data it is the carrier's).
  const net = await Network.getNetworkStateAsync().catch(() => null);
  const home = net?.type === Network.NetworkStateType.WIFI || net?.type === Network.NetworkStateType.ETHERNET;
  const own = home ? await Network.getIpAddressAsync().catch(() => null) : null;
  return subnetsToScan('', [own, savedHost]);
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
  const search = (hosts: string[]) =>
    runPool(hosts, (h: string) => probeBoth(h, port, opts.https ? 'https' : 'http'), { lanes: CONCURRENCY, stop, onFound });
  onStep(t('scan_names'));
  await search(HOSTNAMES);
  for (const [i, net] of (await subnets(opts.savedHost)).entries()) {
    if (stop() || (i > 0 && seen.size)) break;
    onStep(t('scan_net', { net, port }));
    await search(subnetHosts(net));
  }
}
