// ShareKodi — what was found on a page: ad detection, ranking, the merge rule, repeated
// subtitles, and how a find is shortly named. Shared by the extension (background.js, through
// importScripts) and the phone app (copied by mobile/scripts/sync-hook.mjs).
// One namespace: importScripts puts every top-level name into background.js's scope.
const Finds = (() => {
  const SUBTITLE = 'Altyazı';

  // Known ad and tracking networks, and ad-looking paths. A match is not dropped,
  // only put behind the real streams.
  const AD_RE =
    /(^|[./])(doubleclick\.net|googlesyndication\.com|googleadservices\.com|googleads\.|imasdk\.googleapis\.com|adnxs\.com|pubmatic\.com|spotxchange\.com|spotx\.tv|springserve\.com|adsrvr\.org|teads\.tv|smartadserver\.com|innovid\.com|moatads\.com|yandex\.ru\/ads|amazon-adsystem\.com|criteo\.|taboola\.com|outbrain\.com|exoclick\.com|juicyads\.com|trafficjunky\.|adtng\.com|vast\.|vid\.ad)|\/(ads?|adserver|advert|preroll|vast|vpaid)[/._-]/i;

  const isAd = url => AD_RE.test(url);
  // The app marks a find when it is parsed; the extension's entries are judged here.
  const isAdFind = f => f.ad ?? (isAd(f.url) || isAd(f.referer || ''));

  // Streams before files, the earliest first (an HLS master playlist is fetched before its
  // variants). Ads go last. Memory-only playlists need the helper.
  function ranked(list, helper) {
    const usable = list.filter(f => f.kind !== SUBTITLE && (helper || /^https?:/i.test(f.url)));
    const score = f => (isAdFind(f) ? 2 : 0) + (f.kind === 'Dosya' ? 1 : 0);
    return usable.map((f, i) => ({ f, i })).sort((a, b) => score(a.f) - score(b.f) || a.i - b.i).map(x => x.f);
  }

  // The same address found again: what to add to the earlier find, or null when nothing.
  function upgrade(old, f) {
    // now with the playlist text from memory: keep that
    if (f.content && !old.content) return { content: f.content, how: f.how, note: f.note || old.note, lang: old.lang || f.lang || '' };
    // the same playlist again with its quality read from it
    if (f.note && !old.note) return { note: f.note };
    return null;
  }

  // Segmented subtitles arrive as many small .vtt files from one folder: keep one per folder.
  // Other subtitles (one file per language, often from the same API folder) are all kept.
  function repeatedSegment(list, f) {
    const folder = u => u.split(/[?#]/)[0].replace(/[^/]*$/, '');
    const segment = u => /^https?:/i.test(u) && /\.vtt$/i.test(u.split(/[?#]/)[0]);
    return segment(f.url) && !list.some(m => m.url === f.url) &&
      list.some(m => m.kind === SUBTITLE && segment(m.url) && folder(m.url) === folder(f.url));
  }

  // The same subtitle is often caught twice (its address and the player's copy in memory): one each.
  function uniqueSubtitles(subs) {
    const seen = new Set();
    return subs.filter(s => {
      const key = s.content ? 'c:' + s.content.replace(/\r/g, '').replace(/^\uFEFF/, '').trim() : 'u:' + s.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // hook.js notes a playlist's resolution as "res=1920x1080": shown whole, so wide and
  // portrait videos read right too.
  const quality = note => /(?:^|;)res=(\d+x\d+)/.exec(note || '')?.[1] ?? '';

  // The address shortened so the file name stays visible ("cdn.x.net/…/1080p.mp4").
  function shortUrl(url) {
    try {
      const u = new URL(url);
      const parts = u.pathname.split('/').filter(Boolean);
      return [u.host, parts.length > 1 ? '…' : '', parts.pop()].filter(Boolean).join('/');
    } catch {
      return url;
    }
  }

  return { SUBTITLE, isAd, isAdFind, ranked, upgrade, repeatedSegment, uniqueSubtitles, quality, shortUrl };
})();
