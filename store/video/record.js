// Records store/video/video.html frame by frame with headless Chrome (DevTools protocol),
// then joins the frames with ffmpeg.
// usage: node record.js <lang> <out.mp4>   (the ui test server must serve the extension on :18190)
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');

const lang = process.argv[2] || 'tr';
const out = path.resolve(process.argv[3] || `sharekodi-${lang}.mp4`);
const FPS = 30, SECONDS = 24.5, PORT = 9333;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'skframes-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'skprofile-'));

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`, '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(200); }
  }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:18190/store/video/video.html?lang=${lang}` });
  await sleep(3000); // the popup in the iframe loads its fake Kodi state

  const total = Math.round(FPS * SECONDS);
  for (let f = 0; f < total; f++) {
    const t = f / FPS;
    await send('Runtime.evaluate', { expression: `render(${t})` });
    const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    fs.writeFileSync(path.join(frames, `f${String(f).padStart(4, '0')}.jpg`), Buffer.from(shot.result.data, 'base64'));
  }
  ws.close(); chrome.kill();

  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(frames, 'f%04d.jpg'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', out], { stdio: 'inherit' });
  fs.rmSync(frames, { recursive: true, force: true });
  console.log('wrote', out);
})().catch(e => { console.error(e); process.exit(1); });
