import { Ionicons } from '@expo/vector-icons';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { HOOK_JS } from '../finder/hookSource';
import { Found, SUBTITLE, addFound, autoPick, describe, howLabel, kindLabel, parseFound, quality, readFileNote, shortUrl, ranked, subtitles } from '../finder/finds';
import { noteBrowsed, saveFavorite, useFavorites } from '../favorites';
import { saveVisit } from '../history';
import { HelperStatus, helperStatus, playFound } from '../finder/play';
import { KodiSettings } from '../kodi';
import { c } from '../theme';
import { tick } from './feedback';
import { t } from '../i18n';

// The page is first searched hidden; once what it plays has settled, or after a while
// with nothing, the page is shown with the list, and the user picks what goes to Kodi.
const HIDDEN_MS = 20000; // nothing found: show the page
const TICK_MS = 500;

type Phase = 'hidden' | 'visible';

// Runs in every frame before the page's own scripts, as the extension's content scripts do.
// It forwards hook.js's finds, stops pop-up windows, while the search is hidden keeps
// every player muted, and pauses every player (iframes too) when the browser is put away.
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
  function pauseAll() {
    document.querySelectorAll('video, audio').forEach(function (v) { try { v.pause(); } catch (e) {} });
    for (var i = 0; i < window.frames.length; i++) { try { window.frames[i].postMessage('__skPause', '*'); } catch (e) {} }
  }
  // Shown: every frame stops keeping its players going (each frame has its own flag).
  function showAll() {
    window.__skHidden = false;
    for (var i = 0; i < window.frames.length; i++) { try { window.frames[i].postMessage('__skShow', '*'); } catch (e) {} }
  }
  window.__skPause = pauseAll;
  window.__skShow = showAll;
  window.addEventListener('message', function (e) {
    if (e.data === '__skPause') pauseAll();
    else if (e.data === '__skShow') showAll();
  });
  window.addEventListener('sharekodi:page', function (e) {
    if (window !== window.top || typeof e.detail !== 'string') return;
    var p; try { p = JSON.parse(e.detail); } catch (x) { return; }
    if (p && typeof p === 'object') post({ t: 'page', title: p.title, image: p.image });
  });
  window.addEventListener('sharekodi:found', function (e) {
    if (typeof e.detail !== 'string') return;
    var it; try { it = JSON.parse(e.detail); } catch (x) { return; }
    if (!it || typeof it !== 'object') return;
    it.t = 'found'; it.referer = location.href; it.ua = navigator.userAgent;
    post(it);
  });
  setInterval(function () {
    if (!window.__skHidden) return;
    document.querySelectorAll('video, audio').forEach(function (v) {
      v.muted = true;
      if (v.paused && v.play) { try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
    });
  }, 1000);
})();
`;
// Each new document starts hidden or not as the search is now.
const inject = (hidden: boolean) => `window.__skHidden = ${hidden};\n${BRIDGE}\n${HOOK_JS}\ntrue;`;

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
  onHide: () => void; // put the browser away, kept where it is; closing it is the app's bar
  showSignal: number; // bumps when the user asks to see the page
  onVisible: () => void;
  open: boolean; // false: put away after a send, kept where it was to come back to
};

export function Finder({ s, url, onSent, onHide, showSignal, onVisible, open }: Props) {
  const [phase, setPhase] = useState<Phase>('hidden');
  const [source] = useState({ uri: url }); // one object, so the page isn't reloaded on each render
  const [finds, setFinds] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [queued, setQueued] = useState('');
  const [title, setTitle] = useState('');
  const [page, setPage] = useState({ title: '', image: '' }); // the page's own name and preview picture
  const [current, setCurrent] = useState(url);
  const web = useRef<React.ComponentRef<typeof WebView>>(null);
  const [helper, setHelper] = useState<HelperStatus>({ enabled: false, version: '' });
  const started = useRef(0);
  const done = useRef(false);
  const loaded = useRef(false); // the first page has loaded: from then on, no jumping to other sites while hidden
  const [canGoBack, setCanGoBack] = useState(false);
  const [folded, setFolded] = useState(false);
  const favorite = useFavorites().includes(current);

  useEffect(() => {
    if (/^https?:/i.test(current)) noteBrowsed(current);
  }, [current]);

  useEffect(() => {
    started.current = Date.now();
    helperStatus(s).then(setHelper);
  }, [s]);

  // queue: added to what Kodi plays next; the browser stays open for more.
  const send = async (f: Found, queue = false) => {
    if (done.current) return;
    done.current = true;
    setBusy(true);
    setError('');
    setQueued('');
    try {
      await playFound(s, f, subtitles(finds), page.title || title, queue, page.image);
      if (queue) setQueued(t('queued_find', { what: describe(f) }));
      else onSent(t('opened_find', { what: describe(f) }));
    } catch (e: any) {
      setError(e.message);
      show();
    } finally {
      done.current = false; // the browser stays: another video can be sent from it later
      setBusy(false);
    }
  };

  const show = () => {
    web.current?.injectJavaScript('window.__skShow ? window.__skShow() : (window.__skHidden = false); true;');
    setPhase('visible');
    onVisible();
  };

  // Back: back in the page, then put the browser away.
  const back = () => {
    if (canGoBack) web.current?.goBack();
    else onHide();
  };
  const backEvent = useEffectEvent(back);
  useEffect(() => {
    if (open) return;
    web.current?.injectJavaScript('window.__skPause && window.__skPause(); true;');
  }, [open]);
  useEffect(() => {
    if (phase !== 'visible' || !open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      backEvent();
      return true;
    });
    return () => sub.remove();
  }, [phase, open]);
  const showEvent = useEffectEvent(show);
  useEffect(() => {
    if (showSignal) showEvent();
  }, [showSignal]);

  // The hidden search: show the list when a real stream has settled, or after a while.
  const step = useEffectEvent((now: number) => {
    if (phase === 'visible' || done.current || busy) return;
    if (autoPick(finds, helper.enabled, now) || now - started.current > HIDDEN_MS) show();
  });
  useEffect(() => {
    const id = setInterval(() => step(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let raw: unknown;
    try {
      raw = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    const m = raw as { t?: string; title?: unknown; image?: unknown };
    if (m?.t === 'page') {
      const image = typeof m.image === 'string' && /^https?:/i.test(m.image) ? m.image.slice(0, 2000) : '';
      setPage({ title: typeof m.title === 'string' ? m.title.slice(0, 200) : '', image });
      return;
    }
    const f = parseFound(raw);
    if (!f) return;
    setFinds(list => addFound(list, f));
    if ((f.kind === 'Dosya' || f.kind === 'HLS') && !f.note && s.fileSize !== false && /^https?:/i.test(f.url) && !sized.current.has(f.url)) {
      sized.current.add(f.url);
      readFileNote(f).then(note => {
        if (note) setFinds(list => list.map(x => (x.url === f.url && !x.note ? { ...x, note } : x)));
      });
    }
  };
  const sized = useRef(new Set<string>());

  // This visit in the history, kept up to date while the page finds more.
  const visitId = useRef(0);
  useEffect(() => {
    if (!finds.some(f => !f.ad && f.kind !== SUBTITLE)) return;
    visitId.current ||= Date.now();
    saveVisit({ id: visitId.current, page: url, title, at: visitId.current, items: finds });
  }, [finds, title, url]);

  const hidden = phase !== 'visible' || !open;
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
            <Pressable onPress={onHide} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('browser_down')} style={styles.icon}>
              <Ionicons name="chevron-down" size={26} color={c.ink} />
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
              onPress={() => {
                tick();
                saveFavorite(current);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t(favorite ? 'fav_added' : 'fav_add')}
              style={styles.icon}
            >
              <Ionicons name={favorite ? 'star' : 'star-outline'} size={24} color={favorite ? c.led : c.ink} />
            </Pressable>
            <Pressable
              onPress={back}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('back')}
              style={styles.icon}
            >
              <Ionicons name="arrow-back" size={24} color={c.ink} />
            </Pressable>
            <Pressable onPress={() => web.current?.reload()} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('reload')} style={styles.icon}>
              <Ionicons name="refresh" size={24} color={c.ink} />
            </Pressable>
          </View>
        )}
        <WebView
          ref={web}
          style={{ flex: 1, backgroundColor: c.body }}
          source={source}
          injectedJavaScriptBeforeContentLoaded={inject(phase !== 'visible')}
          injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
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
            if (phase === 'visible') web.current?.injectJavaScript('window.__skShow ? window.__skShow() : (window.__skHidden = false); true;');
          }}
          onNavigationStateChange={n => {
            setCanGoBack(n.canGoBack);
            // Another page (the next episode): its own finds and its own visit in the history.
            if (loaded.current && /^https?:/i.test(n.url) && n.url.split('#')[0] !== current.split('#')[0]) {
              setFinds([]);
              sized.current.clear();
              visitId.current = 0;
              setTitle('');
              setPage({ title: '', image: '' });
            }
            if (/^https?:/i.test(n.url)) setCurrent(n.url);
            if (n.title) setTitle(n.title.slice(0, 200));
          }}
        />
        {hidden ? null : (
          <View style={styles.panel}>
            {/* folds down to this line, so the page can be used */}
            <Pressable
              onPress={() => {
                tick();
                setFolded(v => !v);
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: !folded }}
              accessibilityLabel={t(folded ? 'finds_show' : 'finds_hide')}
              style={styles.fold}
            >
              <Text style={[styles.label, { flex: 1, marginBottom: 0 }]}>
                {list.length ? t(folded ? 'finds_count' : 'finds_count_tap', { n: list.length }) : t('finds')}
              </Text>
              <Ionicons name={folded ? 'chevron-up' : 'chevron-down'} size={20} color={c.muted} />
            </Pressable>
            {folded ? null : busy ? (
              <View style={styles.row}>
                <ActivityIndicator color={c.led} />
                <Text style={styles.text}>{t('finds_sending')}</Text>
              </View>
            ) : list.length ? (
              <ScrollView style={{ maxHeight: 220 }}>
                {list.map(f => (
                  <Pressable
                    key={f.kind + f.url}
                    onPress={() => {
                      tick();
                      send(f);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('send_find', { what: `${kindLabel(f.kind)} ${describe(f)}` })}
                    style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.keyHi }]}
                  >
                    <View style={styles.itemBody}>
                      <View style={styles.chips}>
                        <Text style={[styles.badge, f.ad && styles.badgeAd]}>{f.ad ? t('ad') : kindLabel(f.kind)}</Text>
                        {quality(f) ? <Text style={styles.chip}>{quality(f)}</Text> : null}
                        {f.referer && f.referer !== current ? <Text style={styles.chip}>iframe</Text> : null}
                        {f.how ? <Text style={styles.chip}>{howLabel(f)}</Text> : null}
                      </View>
                      <Text style={styles.itemText} numberOfLines={1} ellipsizeMode="head">
                        {shortUrl(f.url)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => {
                        tick();
                        send(f, true);
                      }}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel={t('queue_find', { what: describe(f) })}
                      style={({ pressed }) => [styles.queue, pressed && { backgroundColor: c.keyHi }]}
                    >
                      <Ionicons name="list-outline" size={20} color={c.led} />
                    </Pressable>
                    <Ionicons name="paper-plane-outline" size={20} color={c.led} />
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <Text style={styles.text}>
                {t('finds_none')}
              </Text>
            )}
            {error ? <Text style={[styles.text, { color: c.bad }]}>{error}</Text> : null}
            {queued && !error ? <Text style={[styles.text, { color: c.muted }]}>{queued}</Text> : null}
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

// The browser put away after a send: back to it, or close it.
export function BrowserBar({ url, onOpen, onClose }: { url: string; onOpen: () => void; onClose: () => void }) {
  let label = url;
  try {
    label = new URL(url).host;
  } catch {}
  return (
    <View style={styles.status}>
      <Ionicons name="globe-outline" size={22} color={c.muted} />
      <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>
        {label}
      </Text>
      <Pressable onPress={onOpen} accessibilityRole="button" hitSlop={8} style={styles.statusBtn}>
        <Text style={styles.statusBtnText}>{t('browser_return')}</Text>
      </Pressable>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('browser_close')} hitSlop={8} style={styles.icon}>
        <Ionicons name="close" size={22} color={c.muted} />
      </Pressable>
    </View>
  );
}

// Searching: the page is laid out at full size (a zero-size view may not load or play)
// but drawn see-through, under the app, and takes no touches.
export function FinderStatus({ onShow, onCancel }: { onShow: () => void; onCancel: () => void }) {
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      <ActivityIndicator color={c.led} />
      <Text style={[styles.text, { flex: 1 }]}>{t('searching_page')}</Text>
      <Pressable onPress={onShow} accessibilityRole="button" hitSlop={8} style={styles.statusBtn}>
        <Text style={styles.statusBtnText}>{t('page_open')}</Text>
      </Pressable>
      <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel={t('search_stop')} hitSlop={8} style={styles.icon}>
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
  queue: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  panel: { backgroundColor: c.key, padding: 12, gap: 8, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { color: c.muted, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  fold: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  text: { color: c.ink, fontSize: 14, lineHeight: 20 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 10, borderRadius: 10, backgroundColor: c.body, marginBottom: 6 },
  badge: { color: c.ledInk, backgroundColor: c.led, fontSize: 12, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  badgeAd: { backgroundColor: c.edge, color: c.ink },
  itemBody: { flex: 1, gap: 4, paddingVertical: 8 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: { color: c.muted, fontSize: 12 },
  itemText: { color: c.ink, fontSize: 14 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 12, backgroundColor: c.key },
  statusBtn: { paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', borderRadius: 10, backgroundColor: c.keyHi },
  statusBtnText: { color: c.led, fontWeight: '700' },
});
