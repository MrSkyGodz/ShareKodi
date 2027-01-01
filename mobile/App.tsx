import { Ionicons } from '@expo/vector-icons';
import { useIncomingShare } from './src/incomingShare';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { saveVisit } from './src/history';
import { HistoryTab } from './src/ui/HistoryTab';
import { parseFound } from './src/finder/finds';
import { playFound } from './src/finder/play';
import { KodiSettings, KodiStatus, blockedLink, kodiStatus, onLangApplied, openVideo, pageUrl, resolveLink } from './src/kodi';
import { langNote } from './src/langNote';
import { useSettings } from './src/settings';
import { c } from './src/theme';
import { NONE, Note } from './src/ui/common';
import { tick } from './src/ui/feedback';
import { useKeyboardVisible } from './src/ui/keyboard';
import { BrowserBar, Finder, FinderStatus } from './src/ui/Finder';
import { Offline } from './src/ui/Offline';
import { PlayingTab } from './src/ui/PlayingTab';
import { RemoteTab } from './src/ui/RemoteTab';
import { SendTab } from './src/ui/SendTab';
import { SettingsScreen } from './src/ui/SettingsScreen';

type Tab = 'playing' | 'remote' | 'send' | 'history';
const TABS: { id: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'playing', label: 'Oynatılan', icon: 'play-circle-outline' },
  { id: 'remote', label: 'Kumanda', icon: 'radio-button-on-outline' },
  { id: 'send', label: 'Gönder', icon: 'paper-plane-outline' },
  { id: 'history', label: 'Geçmiş', icon: 'time-outline' },
];
const POLL_MS = 1500;

export default function App() {
  const { settings, save, loaded } = useSettings();
  const [tab, setTab] = useState<Tab>('playing');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [status, setStatus] = useState<KodiStatus | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [link, setLink] = useState('');
  const [sendNote, setSendNote] = useState<Note>(NONE);
  const [toast, setToast] = useState('');
  const keyboard = useKeyboardVisible(); // the tab bar gives its room to the box being typed in
  // A page being searched for its video: hidden at first, shown when needed.
  const [page, setPage] = useState<{ url: string; id: number } | null>(null);
  const [pageShown, setPageShown] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(true); // false: put away after a send, still loaded
  const [showSignal, setShowSignal] = useState(0);
  const busy = useRef(false);
  const [failure, setFailure] = useState(''); // why Kodi counts as unreachable
  const fails = useRef(0);

  // First run (no Kodi yet) opens the settings, which start looking for Kodi on the network.
  const showSettings = settingsOpen || (loaded && !settings.host);

  // ---- Kodi status, polled while the main screen is up ----
  const refresh = useCallback(async () => {
    if (!settings.host || busy.current) return;
    busy.current = true;
    try {
      setStatus(await kodiStatus(settings));
      setOnline(true);
      fails.current = 0;
    } catch (e: any) {
      // While connected one failed poll is a hiccup (a video changing), two are an outage.
      const n = ++fails.current;
      setFailure(e.message);
      setOnline(was => (was && n < 2 ? was : false));
    } finally {
      busy.current = false;
    }
  }, [settings]);

  useEffect(() => {
    if (showSettings) return;
    const id = setInterval(refresh, POLL_MS);
    const first = setTimeout(refresh, 0);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [refresh, showSettings]);

  useEffect(() => onLangApplied(changes => setToast(langNote(changes))), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const run = (fn: (s: KodiSettings) => Promise<unknown>) => {
    fn(settings)
      .then(() => setTimeout(refresh, 250))
      .catch((e: Error) => setToast(e.message));
  };

  const send = async (raw: string) => {
    if (blockedLink(raw)) {
      setTab('send');
      setSendNote({ kind: 'err', text: 'Güvenlik için açılmadı: eklenti (plugin://) bağlantılarından yalnızca YouTube kabul edilir.' });
      return;
    }
    const r = resolveLink(raw);
    if (!r) {
      const url = pageUrl(raw);
      setTab('send');
      if (!url) {
        setSendNote({ kind: 'err', text: 'Bağlantı bulunamadı. http:// ya da https:// ile başlayan bir adres girin.' });
        return;
      }
      setSendNote({ kind: 'idle', text: 'Sayfada video aranıyor…' });
      setPageShown(false);
      setShowSignal(0);
      setBrowserOpen(true);
      setPage({ url, id: Date.now() });
      return;
    }
    setSendNote({ kind: 'idle', text: 'Gönderiliyor…' });
    try {
      // A direct video link goes the way a found video does: through the helper when there is one.
      // One with Kodi's own "|Header=value" tail is left as it is.
      const direct = r.file.includes('|') ? null : parseFound({ t: 'found', url: r.file });
      if (direct) await playFound(settings, direct, []);
      else await openVideo(settings, r.file);
      saveVisit({ id: Date.now(), page: raw.trim(), title: r.label, at: Date.now(), items: [] });
      setSendNote({ kind: 'ok', text: `${r.label} Kodi'de açıldı.` });
      setLink('');
      setTab('playing');
      setTimeout(refresh, 800);
    } catch (e: any) {
      setTab('send');
      setSendNote({ kind: 'err', text: e.message });
    }
  };

  // ---- Share → ShareKodi: waits until a Kodi is set up, then sends ----
  const { sharedPayloads, clearSharedPayloads } = useIncomingShare();
  const shared = loaded && settings.host ? (sharedPayloads.map(p => p.value?.trim()).find(Boolean) ?? '') : '';
  const takeShared = useEffectEvent((text: string) => {
    clearSharedPayloads();
    setSettingsOpen(false);
    setLink(text);
    send(text);
  });
  useEffect(() => {
    if (!shared) return;
    const t = setTimeout(() => takeShared(shared), 0);
    return () => clearTimeout(t);
  }, [shared]);

  const chipText = !settings.host
    ? 'Kodi ayarlanmadı'
    : online == null
      ? 'Bağlanıyor…'
      : online
        ? settings.host
        : "Kodi'ye ulaşılamıyor";

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar style="light" />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {/* header */}
          <View style={styles.header}>
            {showSettings ? (
              <>
                <Text style={styles.headTitle}>Ayarlar</Text>
                {settings.host ? (
                  <Pressable onPress={() => setSettingsOpen(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Ayarları kapat" style={styles.iconBtn}>
                    <Ionicons name="close" size={26} color={c.ink} />
                  </Pressable>
                ) : null}
              </>
            ) : (
              <>
                <Pressable
                  onPress={() => setSettingsOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Bağlı Kodi: ${chipText}. Ayarları aç`}
                  style={({ pressed }) => [styles.chip, pressed && { backgroundColor: c.keyHi }]}
                >
                  <View style={[styles.dot, { backgroundColor: online == null ? c.edge : online ? c.good : c.bad }]} />
                  <Text style={styles.chipText} numberOfLines={1}>
                    {chipText}
                  </Text>
                </Pressable>
                <Pressable onPress={() => setSettingsOpen(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Ayarlar" style={styles.iconBtn}>
                  <Ionicons name="settings-outline" size={24} color={c.muted} />
                </Pressable>
              </>
            )}
          </View>

          {/* body */}
          <View style={{ flex: 1 }}>
            {!loaded ? null : showSettings ? (
              <SettingsScreen
                key={JSON.stringify(settings)}
                s={settings}
                onPrefs={save}
                onSave={async next => {
                  await save(next);
                  setOnline(null);
                  fails.current = 0;
                  setSettingsOpen(false);
                  setTab('playing');
                }}
              />
            ) : online === false && (tab === 'playing' || tab === 'remote') ? (
              <Offline message={failure} onRetry={refresh} onSettings={() => setSettingsOpen(true)} />
            ) : tab === 'playing' ? (
              <PlayingTab s={settings} status={status} run={run} goSend={() => setTab('send')} />
            ) : tab === 'remote' ? (
              <RemoteTab run={run} onSendLink={url => send(url)} />
            ) : tab === 'history' ? (
              <HistoryTab
                s={settings}
                onOpen={page => send(page)}
                onSent={text => {
                  setToast(text);
                  setTab('playing');
                  setTimeout(refresh, 800);
                }}
                onError={setToast}
                onNote={setToast}
              />
            ) : (
              <SendTab link={link} setLink={setLink} note={sendNote} onSend={() => send(link)} />
            )}
          </View>

          {page && pageShown && !browserOpen ? (
            <BrowserBar url={page.url} onOpen={() => setBrowserOpen(true)} onClose={() => setPage(null)} />
          ) : null}
          {page && !pageShown ? (
            <FinderStatus onShow={() => setShowSignal(n => n + 1)} onCancel={() => {
                setPage(null);
                setSendNote({ kind: 'idle', text: '' });
              }}
            />
          ) : null}

          {toast ? (
            <Text style={styles.toast} accessibilityLiveRegion="polite" onPress={() => setToast('')}>
              {toast}
            </Text>
          ) : null}

          {/* tabs */}
          {showSettings || keyboard ? null : (
            <View style={styles.tabs} accessibilityRole="tablist">
              {TABS.map(t => {
                const on = tab === t.id;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => {
                      tick();
                      setTab(t.id);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={t.label}
                    style={[styles.tab, on && styles.tabOn]}
                  >
                    <Ionicons name={t.icon} size={24} color={on ? c.led : c.muted} />
                    <Text style={[styles.tabText, on && { color: c.led }]}>{t.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </KeyboardAvoidingView>
        {page && settings.host ? (
          <Finder
            key={page.id}
            s={settings}
            url={page.url}
            showSignal={showSignal}
            open={browserOpen}
            onVisible={() => {
              setPageShown(true);
              setSendNote({ kind: 'idle', text: '' });
            }}
            onHide={() => {
              setBrowserOpen(false);
              setSendNote({ kind: 'idle', text: '' });
            }}
            onSent={text => {
              setBrowserOpen(false);
              setSendNote({ kind: 'ok', text });
              setLink('');
              setTab('playing');
              setTimeout(refresh, 800);
            }}
          />
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.body },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4, minHeight: 56 },
  headTitle: { color: c.ink, fontSize: 22, fontWeight: '700', paddingLeft: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.key, borderRadius: 999, paddingHorizontal: 14, minHeight: 40, maxWidth: '75%' },
  chipText: { color: c.ink, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  toast: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#3a2422',
    color: '#ffd2cc',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    overflow: 'hidden',
  },
  tabs: { flexDirection: 'row', marginHorizontal: 12, marginBottom: 8, backgroundColor: '#1a1c1f', borderRadius: 18, padding: 6 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 56, borderRadius: 13 },
  tabOn: { backgroundColor: c.key },
  tabText: { color: c.muted, fontSize: 12, fontWeight: '600' },
});
