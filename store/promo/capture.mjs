// Remakes public/ui/*.png and src/rects.json from the real popup and options page.
// Serve the repo root first: python -m http.server 8769 --bind 127.0.0.1 ; then: node capture.mjs
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const KINDS = ['videos', 'videos-sent', 'remote', 'remote-paused', 'sub-menu', 'sub-picked', 'finder', 'wizard-1', 'wizard-2', 'wizard-3', 'wizard-4'];
const chrome = (args, url) => execFileSync(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=8000', ...args, url], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const rects = {};
for (const lang of ['tr', 'en']) {
  for (const kind of KINDS) {
    const url = `http://127.0.0.1:8769/store/shots/promo.html?kind=${kind}&lang=${lang}`;
    const out = chrome(['--window-size=552,900', '--dump-dom'], url).match(/<pre id="out">([^<]*)/)?.[1] || '';
    if (!out.startsWith('{')) throw new Error(`${lang}-${kind}: ${out || 'no result'}`);
    const r = JSON.parse(out);
    chrome([`--window-size=${r.w},${Math.ceil(r.h)}`, '--force-device-scale-factor=4', `--screenshot=${resolve('public/ui', `${lang}-${kind}.png`)}`], url);
    rects[`${lang}-${kind}`] = r;
    console.log(lang, kind, r.w, r.h);
  }
}
writeFileSync('src/rects.json', JSON.stringify(rects, null, 1) + '\n');
