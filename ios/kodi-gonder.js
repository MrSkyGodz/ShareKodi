// ShareKodi for iPhone: paste this into the Shortcuts action
// "Run JavaScript on Web Page" (Web Sayfasında JavaScript Çalıştır).
//
// Finds the video on the open Safari page and returns, through completion(),
// the "file" value to send to Kodi's Player.Open:
//   - YouTube                -> plugin://plugin.video.youtube/play/?video_id=...
//   - anything else          -> video address|User-Agent=...&Referer=...&Origin=...
//   - nothing usable         -> text starting with "HATA:" (shown to the user)
(function () {
  var STREAM = /\.(m3u8|mpd)(?:[?#]|$)/i;
  var FILE = /\.(mp4|m4v|webm|mkv|mov)(?:[?#]|$)/i;
  var SKIP = /\.(ts|m4s|aac|vtt|srt|key)(?:[?#]|$)|googlevideo\.com\/videoplayback/i;
  var found = [];       // { url, referer, score }
  var crossFrames = []; // iframes from other sites (their inside can't be read)

  function youtubeId(url) {
    try {
      var u = new URL(url);
      var host = u.hostname.replace(/^(www|m)\./, '');
      if (host === 'youtu.be') return u.pathname.slice(1, 12) || null;
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/watch') return u.searchParams.get('v');
        var m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
        return m ? m[1] : null;
      }
    } catch (e) { /* not a URL */ }
    return null;
  }

  function add(url, referer, score) {
    if (!url || !/^https?:/i.test(url) || SKIP.test(url)) return;
    found.push({ url: url, referer: referer, score: score });
  }

  function scan(win, depth) {
    var doc = win.document;
    var here = win.location.href;

    if (youtubeId(here)) add(here, '', 100);

    doc.querySelectorAll('video, audio').forEach(function (v) {
      add(v.currentSrc || v.src, here, 90); // blob: addresses are skipped by add()
      v.querySelectorAll('source').forEach(function (s) { add(s.src, here, 85); });
    });

    // Addresses the page has downloaded: HLS/DASH playlists, video files.
    var entries = win.performance && win.performance.getEntriesByType
      ? win.performance.getEntriesByType('resource') : [];
    entries.forEach(function (e) {
      if (STREAM.test(e.name)) add(e.name, here, 80);
      else if (FILE.test(e.name)) add(e.name, here, 60);
    });

    doc.querySelectorAll('iframe').forEach(function (f) {
      if (youtubeId(f.src)) { add(f.src, '', 70); return; }
      var inner = null;
      try { inner = f.contentWindow && f.contentWindow.document ? f.contentWindow : null; } catch (e) { /* other site */ }
      if (inner && depth < 4) scan(inner, depth + 1);
      else if (/^https?:/i.test(f.src)) crossFrames.push(f);
    });
  }

  function kodiFile(c) {
    var id = youtubeId(c.url);
    if (id) return 'plugin://plugin.video.youtube/play/?video_id=' + id;
    var headers = ['User-Agent=' + encodeURIComponent(navigator.userAgent)];
    if (c.referer) {
      headers.push('Referer=' + encodeURIComponent(c.referer));
      try { headers.push('Origin=' + encodeURIComponent(new URL(c.referer).origin)); } catch (e) { /* ignore */ }
    }
    return c.url + '|' + headers.join('&');
  }

  try {
    scan(window, 0);

    if (found.length) {
      // Highest score wins; on a tie the earliest one (HLS master playlist comes first).
      found.sort(function (a, b) { return b.score - a.score; });
      completion(kodiFile(found[0]));
      return;
    }

    if (crossFrames.length) {
      // The video is inside another site's iframe, which can't be read from here.
      // Open that iframe as its own page so the shortcut can be run there.
      crossFrames.sort(function (a, b) {
        return b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight;
      });
      var src = crossFrames[0].src;
      completion('HATA: Video başka bir siteden gömülü. Gömülü sayfa açılıyor; orada videoyu oynatıp kestirmeyi tekrar çalıştırın.');
      setTimeout(function () { location.href = src; }, 300);
      return;
    }

    completion('HATA: Sayfada video bulunamadı. Videoyu oynatmaya başlatıp tekrar deneyin.');
  } catch (e) {
    completion('HATA: ' + e.message);
  }
})();
