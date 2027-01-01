// CI: on a version tag (v1.4.1) every package takes that version; Android's
// versionCode is the run number, which always grows (Google Play needs that).
// The Kodi add-ons keep their own versions: Kodi only needs a bump when they change.
import fs from 'node:fs';

const { GITHUB_REF_TYPE, GITHUB_REF_NAME = '', GITHUB_RUN_NUMBER } = process.env;
const root = new URL('..', import.meta.url);
const edit = (file, change) => {
  const url = new URL(file, root);
  const json = JSON.parse(fs.readFileSync(url, 'utf8'));
  change(json);
  fs.writeFileSync(url, JSON.stringify(json, null, 2) + '\n');
};

let version = null;
if (GITHUB_REF_TYPE === 'tag') {
  const m = /^v(\d+(?:\.\d+){0,3})$/.exec(GITHUB_REF_NAME);
  if (!m) throw new Error(`Tag ${GITHUB_REF_NAME} is not a version like v1.4.1`);
  version = m[1];
}
const code = Number(GITHUB_RUN_NUMBER) || null;

edit('mobile/app.json', (c) => {
  if (version) c.expo.version = version;
  if (code) c.expo.android.versionCode = code;
});
if (version) edit('extension/manifest.json', (m) => { m.version = version; });
console.log('version', version ?? '(from the repo)', 'android versionCode', code ?? '(from the repo)');
