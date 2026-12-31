import { Ionicons } from '@expo/vector-icons';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { HOOK_JS } from '../finder/hookSource';
import { Found, addFound, autoPick, describe, isAd, parseFound, ranked, subtitles } from '../finder/finds';
import { HelperStatus, helperStatus, playFound } from '../finder/play';
import { KodiSettings } from '../kodi';
import { c } from '../theme';
import { tick } from './feedback';

// The page is first searched hidden; if no real stream turns up the page is shown,
// so the user can close an ad, log in or press play, and pick from what was found.
const HIDDEN_MS = 20000; // nothing found: show the page
const FRAME_AFTER_MS = 10000; // nothing found on the page itself: try its player iframe
const FRAME_MS = 15000;
const TICK_MS = 500;

type Phase = 'hidden' | 'frame' | 'visible';
type Frame = { src: string; area: number };

// Runs in the page before its own scripts (main frame; on iOS in every frame).
// It forwards hook.js's finds, lists the page's iframes, stops pop-up windows and,
// while the search is hidden, keeps every player muted.
const BRIDGE = `
(function () {
  if (window.__skBridge) return;
  window.__skBridge = true;
  try { window.open = function () { return null; }; } catch (e) {}
  // iOS defines window.ReactNativeWebView in the main frame only; its handler under it works in every frame.
  function post(o) {
    var s = JSON.stringify(o);
    try {
      if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
      else window.webkit.messageHandlers.ReactNativeWebView.postMessage(s);
    } catch (e) {}
  }
  window.addEventListener('sharekodi:found', function (e) {
    if (typeof e.detail !== 'string') return;
    var it; try { it = JSON.parse(e.detail); } catch (x) { return; }
    if (!it || typeof it !== 'object') return;
    it.t = 'found'; it.referer = location.href; it.ua = navigator.userAgent;
    post(it);
  });
  function frames() {
    try {
      var list = [];
      document.querySelectorAll('iframe[src]').forEach(function (f) {
        var r = f.getBoundingClientRect();
        if (/^https?:/i.test(f.src)) list.push({ src: f.src, area: Math.round(r.width * r.height) });
      });
      if (window === window.top) post({ t: 'frames', list: list });
    } catch (e) {}
  }
  document.addEventListener('DOMContentLoaded', frames);
  window.addEventListener('load', function () { frames(); setTimeout(frames, 3000); });
  setInterval(function () {
    if (!window.__skHidden) return;
    document.querySelectorAll('video, audio').forEach(function (v) {
      v.muted = true;
      if (v.paused && v.play) { try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
    });
  }, 1000);
})();
`;
// Android adds the scripts above while the page is already starting, so its first requests
// can run before hook.js is listening. Once the page has loaded, the requests made before
// that moment that could be a playlist are asked for once more, through hook.js's fetch.
const REPLAY = `
(function () {
  if (window.__skReplay) return;
  window.__skReplay = true;
  var since = performance.now();
  var SKIP = /\\.(?:ts|m4s|m4a|m4v|mp4|aac|mp3|webm|jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|woff2?|ttf|otf|wasm|html?)(?:[?#]|$)|logout|signout|sign-out|delete|remove|unsubscribe/i;
  function replay() {
    try {
      var n = 0;
      performance.getEntriesByType('resource').forEach(function (e) {
        if (n >= 15 || e.startTime >= since) return;
        if (e.initiatorType !== 'fetch' && e.initiatorType !== 'xmlhttprequest') return;
        if (!/^https?:/i.test(e.name) || SKIP.test(e.name)) return;
        if (e.transferSize > 2097152) return;
        n++;
        fetch(e.name).catch(function () {});
      });
    } catch (x) {}
  }
  if (document.readyState === 'complete') setTimeout(replay, 300);
  else window.addEventListener('load', function () { setTimeout(replay, 300); });
})();
`;
// Each new document starts hidden or not as the search is now.
const inject = (hidden: boolean) => `window.__skHidden = ${hidden};\n${BRIDGE}\n${HOOK_JS}\n${REPLAY}\ntrue;`;

// "www.site.com" and "player.site.com" count as one site; so do "a.site.com.tr" and "site.com.tr".
const SECOND_LEVEL = /^(com|net|org|gov|edu|gen|web|bel|biz|info|tv|av|k12|co|ac|or|ne|go)$/;
function site(url: string) {
  try {
    const parts = new URL(url).hostname.split('.');
    const n = parts.length > 2 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.test(parts[parts.length - 2]) ? 3 : 2;
    return parts.slice(-n).join('.');
  } catch {
    return '';
  }
}

type Props = {
  s: KodiSettings;
  url: string;
  onSent: (text: string) => void;
  onClose: () => void;
  showSignal: number; // bumps when the user asks to see the page
  onVisible: () => void;
};

export function Finder({ s, url, onSent, onClose, showSignal, onVisible }: Props) {
  const [phase, setPhase] = useState<Phase>('hidden');
  const [source, setSource] = useState<{ uri: string; headers?: Record<string, string> }>({ uri: url });
  const [finds, setFinds] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [current, setCurrent] = useState(url);
  const web = useRef<React.ComponentRef<typeof WebView>>(null);
  const frames = useRef<Frame[]>([]);
  const [helper, setHelper] = useState<HelperStatus>({ enabled: false, version: '' });
  const started = useRef(0);
  const done = useRef(false);
  const loaded = useRef(false); // the first page has loaded: from then on, no jumping to other sites while hidden
  const [canGoBack, setCanGoBack] = useState(false);

  useEffect(() => {
    started.current = Date.now();
    helperStatus(s).then(setHelper);
  }, [s]);

  const send = async (f: Found) => {
    if (done.current) return;
    done.current = true;
    setBusy(true);
    setError('');
    try {
      await playFound(s, f, subtitles(finds), title);
      onSent(`Kodi'de açıldı: ${describe(f)}`);
    } catch (e: any) {
      done.current = false;
      setBusy(false);
      setError(e.message);
      show();
    }
  };

  const show = () => {
    // After trying the player iframe on its own, show the shared page itself: that is
    // where the user logs in or closes an ad.
    if (phase === 'frame') setSource({ uri: url });
    else web.current?.injectJavaScript('window.__skHidden = false; true;');
    setPhase('visible');
    onVisible();
  };

  // Back: back in the page, then close the browser. On the shared page itself it closes,
  // since the history may still hold the player iframe tried on its own before.
  const back = () => {
    if (canGoBack && current !== url) web.current?.goBack();
    else onClose();
  };
  const backEvent = useEffectEvent(back);
  useEffect(() => {
    if (phase !== 'visible') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      backEvent();
      return true;
    });
    return () => sub.remove();
  }, [phase]);
  const showEvent = useEffectEvent(show);
  useEffect(() => {
    if (showSignal) showEvent();
  }, [showSignal]);

  // The hidden search: send when a real stream settles, else try the biggest player
  // iframe on its own (Android can't add our script into other sites' iframes), else show the page.
  const step = useEffectEvent(() => {
    if (phase === 'visible' || done.current || busy) return;
    const now = Date.now();
    const pick = autoPick(finds, helper.enabled, now);
    if (pick) {
      send(pick);
      return;
    }
    const waited = now - started.current;
    if (phase === 'hidden' && waited > FRAME_AFTER_MS && !finds.some(f => !f.ad)) {
      const frame = frames.current
        .filter(f => !isAd(f.src) && f.src !== current && f.area > 2500)
        .sort((a, b) => b.area - a.area)[0];
      if (frame) {
        started.current = now;
        setPhase('frame');
        setSource({ uri: frame.src, headers: { Referer: current } });
        return;
      }
    }
    if (phase === 'hidden' && waited > HIDDEN_MS) {
      show();
    } else if (phase === 'frame' && waited > FRAME_MS) {
      show();
    }
  });
  useEffect(() => {
    const id = setInterval(() => step(), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let raw: unknown;
    try {
      raw = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    const m = raw as { t?: string; list?: unknown };
    if (m?.t === 'frames' && Array.isArray(m.list)) {
      frames.current = m.list
        .filter((f: any) => f && typeof f.src === 'string' && /^https?:\/\//i.test(f.src) && typeof f.area === 'number')
        .slice(0, 30);
      return;
    }
    const f = parseFound(raw);
    if (f) setFinds(list => addFound(list, f));
  };

  const hidden = phase !== 'visible';
  const list = ranked(finds, helper.enabled);

  return (
    <View
      pointerEvents={hidden ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, hidden ? styles.hidden : styles.shown]}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    >
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
        {hidden ? null : (
          <View style={styles.bar}>
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Kapat" style={styles.icon}>
              <Ionicons name="close" size={26} color={c.ink} />
            </Pressable>
            <Text style={styles.host} numberOfLines={1}>
              {(() => {
                try {
                  return new URL(current).host;
                } catch {
                  return current;
                }
              })()}
            </Text>
            <Pressable
              onPress={back}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Geri"
              style={styles.icon}
            >
              <Ionicons name="arrow-back" size={24} color={c.ink} />
            </Pressable>
            <Pressable onPress={() => web.current?.reload()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Yenile" style={styles.icon}>
              <Ionicons name="refresh" size={24} color={c.ink} />
            </Pressable>
          </View>
        )}
        <WebView
          ref={web}
          style={{ flex: 1, backgroundColor: c.body }}
          source={source}
          injectedJavaScriptBeforeContentLoaded={inject(phase !== 'visible')}
          injectedJavaScriptBeforeContentLoadedForMainFrameOnly={Platform.OS === 'android'}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          setSupportMultipleWindows
          onOpenWindow={() => {
            /* no pop-up windows */
          }}
          onShouldStartLoadWithRequest={r => {
            if (!/^(https?|about|blob|data):/i.test(r.url)) return false;
            // While hidden, an ad must not move the page to another site.
            // Redirects before the first page has loaded (short links, 302s) are fine.
            if (phase === 'hidden' && loaded.current && r.isTopFrame && site(r.url) !== site(current) && !r.url.startsWith('about:')) return false;
            return true;
          }}
          onLoadEnd={() => {
            loaded.current = true;
            if (phase === 'visible') web.current?.injectJavaScript('window.__skHidden = false; true;');
          }}
          onNavigationStateChange={n => {
            setCanGoBack(n.canGoBack);
            if (/^https?:/i.test(n.url)) setCurrent(n.url);
            if (n.title) setTitle(n.title.slice(0, 200));
          }}
        />
        {hidden ? null : (
          <View style={styles.panel}>
            {busy ? (
              <View style={styles.row}>
                <ActivityIndicator color={c.led} />
                <Text style={styles.text}>{"Kodi'ye gönderiliyor…"}</Text>
              </View>
            ) : list.length ? (
              <ScrollView style={{ maxHeight: 220 }}>
                <Text style={styles.label}>{`Bulunan videolar (${list.length}) — göndermek için dokun`}</Text>
                {list.map(f => (
                  <Pressable
                    key={f.kind + f.url}
                    onPress={() => {
                      tick();
                      send(f);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${f.kind} ${describe(f)} Kodi'ye gönder`}
                    style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.keyHi }]}
                  >
                    <Text style={[styles.badge, f.ad && styles.badgeAd]}>{f.ad ? 'Reklam?' : f.kind}</Text>
                    <Text style={styles.itemText} numberOfLines={1}>
                      {describe(f)}
                    </Text>
                    <Ionicons name="paper-plane-outline" size={20} color={c.led} />
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <Text style={styles.text}>
                {'Henüz video bulunamadı. Reklamı kapatıp videoyu oynatın; gerekiyorsa giriş yapın. Bulunanlar burada görünür.'}
              </Text>
            )}
            {error ? <Text style={[styles.text, { color: c.bad }]}>{error}</Text> : null}
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

// Searching: the page is laid out at full size (a zero-size view may not load or play)
// but drawn see-through, under the app, and takes no touches.
export function FinderStatus({ onShow, onCancel }: { onShow: () => void; onCancel: () => void }) {
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      <ActivityIndicator color={c.led} />
      <Text style={[styles.text, { flex: 1 }]}>Sayfada video aranıyor…</Text>
      <Pressable onPress={onShow} accessibilityRole="button" hitSlop={8} style={styles.statusBtn}>
        <Text style={styles.statusBtnText}>Sayfayı aç</Text>
      </Pressable>
      <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Aramayı durdur" hitSlop={8} style={styles.icon}>
        <Ionicons name="close" size={22} color={c.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0, zIndex: -1 },
  shown: { backgroundColor: c.body, zIndex: 10, elevation: 24 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, minHeight: 52, backgroundColor: c.body },
  host: { flex: 1, color: c.ink, fontSize: 15, fontWeight: '600', paddingHorizontal: 4 },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  panel: { backgroundColor: c.key, padding: 12, gap: 8, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { color: c.muted, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  text: { color: c.ink, fontSize: 14, lineHeight: 20 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 10, borderRadius: 10, backgroundColor: c.body, marginBottom: 6 },
  badge: { color: c.ledInk, backgroundColor: c.led, fontSize: 12, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  badgeAd: { backgroundColor: c.edge, color: c.ink },
  itemText: { flex: 1, color: c.ink, fontSize: 14 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 12, backgroundColor: c.key },
  statusBtn: { paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', borderRadius: 10, backgroundColor: c.keyHi },
  statusBtnText: { color: c.led, fontWeight: '700' },
});
