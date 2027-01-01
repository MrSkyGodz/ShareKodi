// ShareKodi — runs inside the page itself (MAIN world), in every frame, from document_start.
//
// Finds video sources the network watcher in background.js can miss:
//   1. playlists with a disguised address (.txt, /api/..., no extension): recognised
//      by their content (#EXTM3U, <MPD) in fetch / XMLHttpRequest responses;
//   2. playlists that exist only in memory (blob: URLs): for an HLS master playlist the
//      best quality variant usually still has a real address, which Kodi can play;
//   3. videos not played yet: <video>/<source> addresses, og:video meta tags, and
//      player configs / JSON-LD in inline <script>s (e.g. file: "https://.../master.m3u8");
//   4. requests the site routes through its own service worker (no tab id in webRequest);
//   5. subtitles: <track> elements and subtitle tracks listed in HLS master playlists.
//
// Each find is sent to bridge.js as a "sharekodi:found" event whose detail is a JSON string
// (only primitives cross from the page world to the extension world).
(() => {
  if (window.__shareKodiHook) return;
  window.__shareKodiHook = true;

  const MEDIA_URL_RE = /\.(m3u8|mpd|mp4|m4v|webm|mkv|mov)(?:[?#]|$)/i;
  const M3U8_URL_RE = /\.m3u8(?:[?#]|$)/i;
  const TEXT_URL_RE = /https?:\/\/[^\s"'<>()]+?\.(?:m3u8|mpd|mp4|m4v|webm|mkv|mov)(?:\?[^\s"'<>()]*)?/gi;
  // Root-relative stream paths inside quotes, e.g. "/hls/master.m3u8" in an API answer.
  const REL_STREAM_RE = /["'](\/[^\s"'<>()]+?\.(?:m3u8|mpd)(?:\?[^\s"'<>()]*)?)["']/gi;
  // Responses that are never a playlist: don't spend time peeking into them.
  // text/html is not skipped: some servers label playlists and subtitles that way (PHP's default).
  const NOT_PLAYLIST_CT = /image\/|font\/|text\/css|javascript|video\/|audio\/|application\/(?:wasm|pdf|zip)/i;
  const JSON_CT = /json/i;
  const MAX_PEEK = 2048;
  const MAX_JSON = 2 * 1024 * 1024;
  const MAX_BLOB = 1024 * 1024;
  const MAX_SUB = 1024 * 1024;
  const SUB_URL_RE = /\.(vtt|srt|ass|ssa)(?:[?#]|$)/i;
  const TEXT_SUB_RE = /https?:\/\/[^\s"'<>()]+?\.(?:vtt|srt|ass|ssa)(?:\?[^\s"'<>()]*)?/gi;
  const REL_SUB_RE = /["'](\/[^\s"'<>()]+?\.(?:vtt|srt|ass|ssa)(?:\?[^\s"'<>()]*)?)["']/gi;
  const SUBTITLE = 'Altyazı';

  // Subtitles are recognised by their content too, so an address without an
  // extension (an API path, a blob) still counts.
  function subtitleFormat(head) {
    const s = String(head || '').replace(/^\uFEFF/, '').trimStart();
    if (s.startsWith('WEBVTT')) return 'vtt';
    if (/^\[Script Info\]/i.test(s)) return 'ass';
    if (/^\d+\s*\r?\n\d\d:\d\d:\d\d[,.]\d{3}\s*-->/.test(s)) return 'srt';
    return '';
  }

  // The page already downloaded the subtitle (with its own login), so its text
  // travels along: the helper then needs no access to the site.
  // Without a language of its own, a subtitle takes the page's (<html lang="tr">),
  // so Kodi shows it as Turkish and the language preference can pick it.
  function pageLang() {
    return (document.documentElement.lang || '').split(/[-_]/)[0].toLowerCase();
  }
  function reportSubtitle(url, text, how) {
    const lang = pageLang();
    if (!text || text.length > MAX_SUB) { report(url, SUBTITLE, how, { lang }); return; }
    report(url, SUBTITLE, how, { content: text, lang });
  }

  const sent = new Set();

  // extra: { note, lang, label } — optional strings shown in the popup;
  //        { content } — the playlist text, for playlists that exist only in memory.
  // The page's own name and preview picture (what a shared link shows), for Kodi's player screen.
  // Top frame only; sent as "sharekodi:page" when it changes.
  let lastPage = '';
  function reportPage() {
    try {
      if (window !== window.top) return;
      const meta = sel => document.querySelector(sel)?.getAttribute('content')?.trim() || '';
      const title = (meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]') || document.title || '').trim();
      let image = meta('meta[property="og:image"]') || meta('meta[property="og:image:url"]') || meta('meta[name="twitter:image"]') ||
        document.querySelector('video[poster]')?.getAttribute('poster') || '';
      try { image = image ? new URL(image, location.href).href : ''; } catch { image = ''; }
      if (!/^https?:/i.test(image) || image.length > 2000) image = '';
      const detail = JSON.stringify({ title: title.slice(0, 200), image });
      if (detail === lastPage || (!title && !image)) return;
      lastPage = detail;
      window.dispatchEvent(new CustomEvent('sharekodi:page', { detail }));
    } catch { /* no document yet */ }
  }

  function report(url, kind, how, extra = {}) {
    reportPage(); // what the page shows when a video turns up (single-page sites change it)
    try {
      if (!url) return;
      const abs = new URL(url, location.href).href;
      const allowed = /^https?:/i.test(abs) || (abs.startsWith('blob:') && extra.content);
      // A find that carries playlist text or a quality note may upgrade an earlier plain one.
      const key = extra.content ? 'content:' + abs : extra.note ? 'note:' + abs : abs;
      if (!allowed || sent.has(key)) return;
      sent.add(key);
      sent.add(abs);
      window.dispatchEvent(new CustomEvent('sharekodi:found', {
        detail: JSON.stringify({ url: abs, kind: kind || '', how, ...extra })
      }));
    } catch { /* bad URL */ }
  }

  function playlistKind(head) {
    const s = head.trimStart();
    if (s.startsWith('#EXTM3U')) return 'HLS';
    if (/^(?:<\?xml[^>]*>\s*)?<MPD[\s>]/i.test(s)) return 'DASH';
    return '';
  }

  // ---------- HLS master playlists ----------

  // #EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS="a,b",AUDIO="aud" -> { BANDWIDTH: '800000', ... }
  function hlsAttrs(line) {
    const out = {};
    const body = line.slice(line.indexOf(':') + 1);
    for (const m of body.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
      out[m[1]] = m[2].replace(/^"|"$/g, '');
    }
    return out;
  }

  function resolveUrl(uri, base) {
    try {
      const u = new URL(uri, base).href;
      return /^https?:/i.test(u) ? u : '';
    } catch { return ''; }
  }

  // Highest-bandwidth variant of a master playlist, or null if it is not a master.
  function bestVariant(text, base) {
    const lines = text.split(/\r?\n/).map(l => l.trim());
    const audioWithUri = new Set();
    for (const l of lines) {
      if (!l.startsWith('#EXT-X-MEDIA:')) continue;
      const a = hlsAttrs(l);
      if (a.TYPE === 'AUDIO' && a.URI && a['GROUP-ID']) audioWithUri.add(a['GROUP-ID']);
    }
    let best = null;
    lines.forEach((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF:')) return;
      const a = hlsAttrs(l);
      const uri = lines.slice(i + 1).find(n => n && !n.startsWith('#'));
      const url = uri && resolveUrl(uri, base);
      if (!url) return;
      const bw = Number(a.BANDWIDTH || a['AVERAGE-BANDWIDTH'] || 0);
      if (!best || bw > best.bw) {
        best = { url, bw, separateAudio: !!a.AUDIO && audioWithUri.has(a.AUDIO), resolution: a.RESOLUTION || '' };
      }
    });
    return best;
  }

  function reportSubtitleTracks(text, base) {
    for (const l of text.split(/\r?\n/)) {
      if (!l.startsWith('#EXT-X-MEDIA:')) continue;
      const a = hlsAttrs(l);
      if (a.TYPE !== 'SUBTITLES' || !a.URI) continue;
      const url = resolveUrl(a.URI, base);
      if (url) report(url, 'Altyazı', 'liste', { lang: a.LANGUAGE || '', label: a.NAME || '' });
    }
  }

  // Kodi will read the playlist from another place, so every address in it must be absolute.
  function absolutize(text, base) {
    const abs = u => { try { return new URL(u, base).href; } catch { return u; } };
    return text.split(/\r?\n/).map(line => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${abs(u)}"`);
      return abs(t);
    }).join('\n');
  }

  // text: an HLS playlist the page loaded; url: where it came from (http(s) or blob:).
  function handleHls(text, url) {
    const inMemory = !/^https?:/i.test(url);
    const base = inMemory ? location.href : url;
    reportSubtitleTracks(text, base);
    if (!inMemory) {
      // A master playlist with a real address: note its best quality ("res=1920x1080").
      const v = bestVariant(text, base);
      if (v && v.resolution) report(url, 'HLS', 'liste', { note: 'res=' + v.resolution });
      return;
    }

    // The whole playlist travels along: the Kodi helper can play it as it is
    // (all qualities, separate audio, subtitles). Without the helper, Kodi gets the
    // best variant's real address instead, when there is one.
    const content = absolutize(text, base);
    const v = bestVariant(text, base);
    if (v) {
      // note codes, put into words by the popup: "res=1920x1080;sepaudio"
      const notes = [];
      if (v.resolution) notes.push('res=' + v.resolution);
      if (v.separateAudio) notes.push('sepaudio');
      report(v.url, 'HLS', 'bellek listesi', { note: notes.join(';'), content });
    } else {
      // A segment list with no address of its own: only the Kodi helper can play it.
      report(url, 'HLS', 'bellek listesi', { note: 'memonly', content });
    }
  }

  // ---------- 1. fetch / XHR responses ----------

  async function firstChunkText(res) {
    // Read only the first chunk of a clone: the page's own copy is untouched.
    const reader = res.clone().body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    return value ? new TextDecoder().decode(value) : '';
  }

  // Called synchronously from fetch's own .then, before the page reads the body:
  // the copy has to be made now, cloning fails once the page has started reading.
  function inspectResponse(page, url) {
    try {
      if (MEDIA_URL_RE.test(url) && !M3U8_URL_RE.test(url)) { report(url, '', 'istek'); return; }
      const ct = page.headers.get('content-type') || '';
      const byUrl = M3U8_URL_RE.test(url) || SUB_URL_RE.test(url);
      if (!page.body || (!byUrl && NOT_PLAYLIST_CT.test(ct))) return;
      const size = Number(page.headers.get('content-length') || 0);
      if (JSON_CT.test(ct) && size > MAX_JSON) return;
      readCopy(page.clone(), url, ct, size);
    } catch { /* never break the page */ }
  }

  async function readCopy(res, url, ct, size) {
    try {
      if (M3U8_URL_RE.test(url)) {
        report(url, '', 'istek');
        handleHls(await firstChunkText(res), url);
        return;
      }
      if (SUB_URL_RE.test(url)) { reportSubtitle(url, size <= MAX_SUB ? await res.text() : '', 'istek'); return; }
      if (JSON_CT.test(ct)) {
        // API answers often carry the stream address: {"source": "https://.../master.m3u8"}
        scanText(await res.text(), 'api yanıtı');
        return;
      }
      // Peek at the first chunk; read the rest only for a subtitle.
      const reader = res.body.getReader();
      const first = await reader.read();
      const head = first.value ? new TextDecoder().decode(first.value) : '';
      if (subtitleFormat(head.slice(0, MAX_PEEK)) && size <= MAX_SUB) {
        const chunks = [first.value];
        let total = first.value.length;
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          chunks.push(r.value);
          total += r.value.length;
          if (total > MAX_SUB) { reader.cancel().catch(() => {}); report(url, SUBTITLE, 'istek'); return; }
        }
        reportSubtitle(url, new TextDecoder().decode(await new Blob(chunks).arrayBuffer()), 'istek');
        return;
      }
      reader.cancel().catch(() => {});
      if (subtitleFormat(head.slice(0, MAX_PEEK))) { report(url, SUBTITLE, 'istek'); return; }
      const kind = playlistKind(head.slice(0, MAX_PEEK));
      if (!kind) return;
      report(url, kind, 'gizli liste');
      if (kind === 'HLS') handleHls(head, url);
    } catch { /* never break the page */ }
  }

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args);
      p.then(res => {
        const reqUrl = args[0] instanceof Request ? args[0].url : String(args[0]);
        inspectResponse(res, res.url || reqUrl);
      }, () => {});
      return p;
    };
  }

  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const origOpen = XHR.prototype.open;
    XHR.prototype.open = function (method, url, ...rest) {
      try {
        this.__skUrl = new URL(url, location.href).href;
        this.addEventListener('load', onXhrLoad);
      } catch { /* ignore */ }
      return origOpen.call(this, method, url, ...rest);
    };
  }

  function xhrText(xhr) {
    if (xhr.responseType === '' || xhr.responseType === 'text') return xhr.responseText;
    if (xhr.responseType === 'arraybuffer' && xhr.response) {
      return new TextDecoder().decode(new Uint8Array(xhr.response, 0, Math.min(MAX_JSON, xhr.response.byteLength)));
    }
    return '';
  }

  function onXhrLoad() {
    try {
      const url = this.responseURL || this.__skUrl;
      if (M3U8_URL_RE.test(url)) { report(url, '', 'istek'); handleHls(xhrText(this), url); return; }
      if (MEDIA_URL_RE.test(url)) { report(url, '', 'istek'); return; }
      if (SUB_URL_RE.test(url)) { reportSubtitle(url, xhrText(this), 'istek'); return; }
      const ct = this.getResponseHeader('content-type') || '';
      if (NOT_PLAYLIST_CT.test(ct)) return;
      if (this.responseType === 'json') { scanText(JSON.stringify(this.response), 'api yanıtı'); return; }
      const text = xhrText(this);
      if (JSON_CT.test(ct)) {
        if (text.length <= MAX_JSON) scanText(text, 'api yanıtı');
        return;
      }
      if (subtitleFormat(text.slice(0, MAX_PEEK))) { reportSubtitle(url, text, 'istek'); return; }
      const kind = playlistKind(text.slice(0, MAX_PEEK));
      if (!kind) return;
      report(url, kind, 'gizli liste'); // ignored by report() when url is blob:
      if (kind === 'HLS') handleHls(text, url);
    } catch { /* ignore */ }
  }

  // ---------- 2. playlists created in memory ----------

  const origCreateObjectURL = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const blobUrl = origCreateObjectURL.apply(this, arguments);
    try {
      if (obj instanceof Blob && obj.size > 0 && obj.size <= MAX_BLOB && !/^(image|font|video|audio)\//i.test(obj.type)) {
        obj.slice(0, MAX_BLOB).text().then(text => {
          if (playlistKind(text.slice(0, MAX_PEEK)) === 'HLS') handleHls(text, blobUrl);
          else if (subtitleFormat(text.slice(0, MAX_PEEK))) reportSubtitle(blobUrl, text, 'bellek listesi');
        }, () => {});
      }
    } catch { /* ignore */ }
    return blobUrl;
  };

  // .ass renderers (JASSUB, SubtitlesOctopus) hand the file or its address to a
  // worker, whose own downloads this script can't see.
  const W = window.Worker;
  if (W && W.prototype.postMessage) {
    const origPost = W.prototype.postMessage;
    W.prototype.postMessage = function (msg) {
      try {
        if (msg && typeof msg === 'object' && !(msg instanceof ArrayBuffer)) {
          for (const [k, v] of Object.entries(msg)) {
            if (typeof v !== 'string' || !v) continue;
            if (/^sub(?:Url|File|titleUrl)?$/i.test(k) && /^(https?:|blob:|\/)/i.test(v) && !subtitleFormat(v)) {
              if (v.startsWith('blob:')) continue; // its content was caught at createObjectURL
              report(v, SUBTITLE, 'oynatıcı');
            } else if (v.length <= MAX_SUB && subtitleFormat(v.slice(0, MAX_PEEK))) {
              report('blob:' + location.origin + '/sub-' + v.length, SUBTITLE, 'bellek listesi', { content: v });
            }
          }
        }
      } catch { /* ignore */ }
      return origPost.apply(this, arguments);
    };
  }

  // ---------- 3. the page's own markup ----------

  function scanText(text, how = 'sayfa kodu') {
    if (!text || !/\.(?:m3u8|mpd|mp4|m4v|webm|mkv|mov|vtt|srt|ass|ssa)/i.test(text)) return;
    const clean = text.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/');
    for (const m of clean.matchAll(TEXT_SUB_RE)) report(m[0], SUBTITLE, how);
    for (const m of clean.matchAll(REL_SUB_RE)) report(m[1], SUBTITLE, how);
    for (const m of clean.matchAll(TEXT_URL_RE)) report(m[0], '', how);
    for (const m of clean.matchAll(REL_STREAM_RE)) report(m[1], '', how);
  }

  function scanDom() {
    try {
      document.querySelectorAll('video, audio, source').forEach(el => {
        const src = el.currentSrc || el.src || el.getAttribute('src');
        if (src && !src.startsWith('blob:')) report(src, '', 'oynatıcı');
        for (const a of el.attributes) {
          if (a.name.startsWith('data-') && MEDIA_URL_RE.test(a.value)) report(a.value, '', 'oynatıcı');
        }
      });
      document.querySelectorAll('track[src]').forEach(t => {
        if (/^(subtitles|captions|)$/i.test(t.kind || '')) {
          report(t.src, 'Altyazı', 'oynatıcı', { lang: t.srclang || '', label: t.label || '' });
        }
      });
      document.querySelectorAll(
        'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player:stream"]'
      ).forEach(m => report(m.content, '', 'sayfa kodu'));
      document.querySelectorAll('script:not([src])').forEach(s => scanText(s.textContent));
    } catch { /* ignore */ }
  }

  // Media events don't bubble, but a capturing listener on the document sees them all.
  // loadstart fires whenever a player sets a new src, also when the page assigns it from script.
  document.addEventListener('loadstart', e => {
    const el = e.target;
    const src = el && (el.currentSrc || el.src);
    if (src && !src.startsWith('blob:')) report(src, '', 'oynatıcı');
    scanDom();
  }, true);
  document.addEventListener('play', scanDom, true);

  document.addEventListener('DOMContentLoaded', () => { scanDom(); reportPage(); });
  window.addEventListener('load', () => { scanDom(); reportPage(); setTimeout(scanDom, 3000); });
})();
