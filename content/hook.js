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
  const NOT_PLAYLIST_CT = /image\/|font\/|text\/css|javascript|text\/html|video\/|audio\/|application\/(?:wasm|pdf|zip)/i;
  const JSON_CT = /json/i;
  const MAX_PEEK = 2048;
  const MAX_JSON = 2 * 1024 * 1024;
  const MAX_BLOB = 1024 * 1024;

  const sent = new Set();

  // extra: { note, lang, label } — optional strings shown in the popup;
  //        { content } — the playlist text, for playlists that exist only in memory.
  function report(url, kind, how, extra = {}) {
    try {
      if (!url) return;
      const abs = new URL(url, location.href).href;
      const allowed = /^https?:/i.test(abs) || (abs.startsWith('blob:') && extra.content);
      // A find that carries playlist text may upgrade an earlier plain one with the same address.
      const key = extra.content ? 'content:' + abs : abs;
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
    if (!inMemory) return;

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

  async function inspectResponse(res, url) {
    try {
      if (M3U8_URL_RE.test(url)) {
        report(url, '', 'istek');
        if (res.body) handleHls(await firstChunkText(res), url);
        return;
      }
      if (MEDIA_URL_RE.test(url)) { report(url, '', 'istek'); return; }

      const ct = res.headers.get('content-type') || '';
      if (NOT_PLAYLIST_CT.test(ct) || !res.body) return;
      if (JSON_CT.test(ct)) {
        // API answers often carry the stream address: {"source": "https://.../master.m3u8"}
        if (Number(res.headers.get('content-length') || 0) > MAX_JSON) return;
        scanText(await res.clone().text(), 'api yanıtı');
        return;
      }
      const text = await firstChunkText(res);
      const kind = playlistKind(text.slice(0, MAX_PEEK));
      if (!kind) return;
      report(url, kind, 'gizli liste');
      if (kind === 'HLS') handleHls(text, url);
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
      const ct = this.getResponseHeader('content-type') || '';
      if (NOT_PLAYLIST_CT.test(ct)) return;
      if (this.responseType === 'json') { scanText(JSON.stringify(this.response), 'api yanıtı'); return; }
      const text = xhrText(this);
      if (JSON_CT.test(ct)) {
        if (text.length <= MAX_JSON) scanText(text, 'api yanıtı');
        return;
      }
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
        }, () => {});
      }
    } catch { /* ignore */ }
    return blobUrl;
  };

  // ---------- 3. the page's own markup ----------

  function scanText(text, how = 'sayfa kodu') {
    if (!text || !/\.(?:m3u8|mpd|mp4|m4v|webm|mkv|mov)/i.test(text)) return;
    const clean = text.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/');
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

  document.addEventListener('DOMContentLoaded', scanDom);
  window.addEventListener('load', () => { scanDom(); setTimeout(scanDom, 3000); });
})();
