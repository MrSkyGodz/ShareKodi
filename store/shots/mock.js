// Example data for store screenshots: stands in for the extension's background in the popup.
// shot.html and promo.html load the real page with this script first;
// window.MOCK = { lang, paused, sub (subtitle index), noHelper }.
(() => {
  const M = window.MOCK || {}, tr = M.lang !== 'en';
  const film = tr ? 'Gece Yolculuğu' : 'Night Voyage';
  const poster = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300">
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1d3a"/><stop offset=".6" stop-color="#3a2a5c"/><stop offset="1" stop-color="#e0805a"/></linearGradient></defs>
    <rect width="200" height="300" fill="url(#s)"/><circle cx="140" cy="70" r="22" fill="#f6e7c1"/>
    <path d="M0 230 L40 200 L80 222 L120 190 L160 215 L200 196 V300 H0Z" fill="#150f22"/>
    <path d="M60 240 h80 l-10 14 h-60z" fill="#f6e7c1" opacity=".9"/>
    <text x="100" y="286" font-family="Georgia, serif" font-size="19" fill="#fff" text-anchor="middle">${film}</text></svg>`);
  const ep = n => tr ? `${film} · ${n}. Bölüm` : `${film} · Episode ${n}`;
  const rpc = {
    'Player.GetActivePlayers': [{ playerid: 1, type: 'video' }],
    'XBMC.GetInfoLabels': { 'System.FriendlyName': 'Salon' },
    'Application.GetProperties': { volume: 64, muted: false },
    'Player.GetItem': { item: { title: ep(1), file: 'plugin://plugin.video.sharekodi/?id=1', thumbnail: 'image://poster/' } },
    'Player.GetProperties': {
      time: { hours: 0, minutes: 42, seconds: 10 }, totaltime: { hours: 1, minutes: 48, seconds: 32 }, percentage: 38.8, speed: M.paused ? 0 : 1,
      subtitleenabled: true, currentsubtitle: [{ index: 0, language: 'tur', name: '' }, { index: 1, language: 'eng', name: '' }][M.sub || 0],
      subtitles: [{ index: 0, language: 'tur', name: '' }, { index: 1, language: 'eng', name: '' }],
      currentaudiostream: { index: 0, language: 'eng', name: '' },
      audiostreams: [{ index: 0, language: 'eng', name: '' }, { index: 1, language: 'tur', name: '' }]
    }
  };
  const found = [
    { url: 'https://cdn.streamhost.net/v/9f2a/master.m3u8', kind: 'HLS', frameId: 1, how: 'ağ', note: 'res=1920x1080', t: 1 },
    { url: 'https://cdn.streamhost.net/v/9f2a/1080p.mp4', kind: 'Dosya', frameId: 1, how: 'oynatıcı', note: 'res=1920x1080', t: 2 },
    { url: 'https://cdn.streamhost.net/v/9f2a/720p.mp4', kind: 'Dosya', frameId: 1, how: 'ağ', note: 'res=1280x720', t: 3 },
    { url: 'https://cdn.streamhost.net/v/9f2a/tr.vtt', kind: 'Altyazı', lang: 'tr', frameId: 1, how: 'ağ', t: 4 },
  ];
  const answers = {
    rpc: m => rpc[m.method] ?? {},
    art: () => poster,
    list: () => found,
    upNext: () => [2, 3, 4].map((n, i) => ({ position: i + 1, label: ep(n) })),
    kodiList: () => ({ list: [{ id: 1, host: '192.168.1.20', name: 'Salon' }, { id: 2, host: '192.168.1.21', name: tr ? 'Yatak odası' : 'Bedroom' }], id: 1 }),
    helper: () => (M.noHelper ? { installed: false, enabled: false } : { installed: true, enabled: true, version: '1.5.3' }),
    sleepState: () => null,
    liveState: () => ({ state: 'off' }),
    history: () => ({ items: [] })
  };
  window.chrome = {
    runtime: { sendMessage: async m => ({ ok: true, result: answers[m.type] ? answers[m.type](m) : null }), getURL: x => x, openOptionsPage() {} },
    storage: {
      local: { get: async d => d, set: async () => {} },
      sync: { get: async d => ({ ...(typeof d === 'object' ? d : {}), uiLang: tr ? 'tr' : 'en' }), set: async () => {} },
      session: { onChanged: { addListener() {} } },
      onChanged: { addListener() {} }
    },
    tabs: { query: async () => [{ id: 1, url: 'https://example.com/watch/night-voyage' }], create() {} },
    i18n: { getUILanguage: () => (tr ? 'tr' : 'en') },
    tabCapture: {}
  };
})();
