import { Ionicons } from '@expo/vector-icons';
import { useIncomingShare } from './src/incomingShare';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { saveVisit } from './src/history';
import { HistoryTab } from './src/ui/HistoryTab';
import { parseFound } from './src/finder/finds';
import { playFound } from './src/finder/play';
import { showKodiCard } from './modules/kodi-card';
import { KodiSettings, KodiStatus, authHeaders, baseUrl, blockedLink, kodiStatus, onLangApplied, openVideo, pageUrl, resetKodiState, resolveLink } from './src/kodi';
import { SavedKodi, kodiName } from './src/lists';
import { langNote } from './src/langNote';
import { useSettings } from './src/settings';
import { c } from './src/theme';
import { NONE, Note } from './src/ui/common';
import { tick } from './src/ui/feedback';
import { useKeyboardVisible } from './src/ui/keyboard';
import { Picker } from './src/ui/Picker';
import { BrowserBar, Finder, FinderStatus } from './src/ui/Finder';
import { Offline } from './src/ui/Offline';
import { PlayingTab } from './src/ui/PlayingTab';
import { RemoteTab } from './src/ui/RemoteTab';
import { SendTab } from './src/ui/SendTab';
import { SettingsScreen } from './src/ui/SettingsScreen';
import { t } from './src/i18n';

type Tab = 'playing' | 'remote' | 'send' | 'history';
const TABS: { id: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'playing', label: t('tab_playing'), icon: 'play-circle-outline' },
  { id: 'remote', label: t('tab_remote'), icon: 'radio-button-on-outline' },
  { id: 'send', label: t('tab_send'), icon: 'paper-plane-outline' },
  { id: 'history', label: t('tab_history'), icon: 'time-outline' },
];
const POLL_MS = 1500;

export default function App() {
  const { settings, kodis, save, select, remove, loaded } = useSettings();
  const [switching, setSwitching] = useState(false);
  const [tab, setTab] = useState<Tab>('playing');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupClosed, setSetupClosed] = useState(false); // first-run settings closed without a Kodi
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
  const kodiGen = useRef(0); // bumps when the Kodi in use changes: older answers are dropped
  const busy = useRef(-1); // the kodiGen being polled
  const [failure, setFailure] = useState(''); // why Kodi counts as unreachable
  const fails = useRef(0);

  // First run (no Kodi yet) opens the settings, which start looking for Kodi on the network.
  const showSettings = settingsOpen || (loaded && !settings.host && !setupClosed);

  // ---- Kodi status, polled while the main screen is up ----
  const refresh = useCallback(async () => {
    const gen = kodiGen.current;
    if (!settings.host || busy.current === gen) return;
    busy.current = gen;
    try {
      const next = await kodiStatus(settings);
      if (gen !== kodiGen.current) return;
      setStatus(next);
      setOnline(true);
      // Android: the lock-screen card follows Kodi by itself from here.
      if (next.playing) {
        showKodiCard(baseUrl(settings), authHeaders(settings).Authorization ?? '', next.playing.file, {
          back: t('back30'), play: t('play'), pause: t('pause'), fwd: t('fwd30'), where: t('card_on_kodi'),
        });
      }
      fails.current = 0;
    } catch (e: any) {
      if (gen !== kodiGen.current) return;
      // While connected one failed poll is a hiccup (a video changing), two are an outage.
      const n = ++fails.current;
      setFailure(e.message);
      setOnline(was => (was && n < 2 ? was : false));
    } finally {
      if (busy.current === gen) busy.current = -1;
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
    const id = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  const run = (fn: (s: KodiSettings) => Promise<unknown>) => {
    fn(settings)
      .then(() => setTimeout(refresh, 250))
      .catch((e: Error) => setToast(e.message));
  };

  // A page to search for its video, or (a favourite) to browse right away.
  const openPage = (url: string, shown = false) => {
    setSendNote({ kind: 'idle', text: t('searching_page') });
    setPageShown(false);
    setShowSignal(shown ? 1 : 0);
    setBrowserOpen(true);
    setPage({ url, id: Date.now() });
  };

  const send = async (raw: string) => {
    if (blockedLink(raw)) {
      setTab('send');
      setSendNote({ kind: 'err', text: t('blocked_plugin') });
      return;
    }
    const r = resolveLink(raw);
    if (!r) {
      const url = pageUrl(raw);
      setTab('send');
      if (!url) {
        setSendNote({ kind: 'err', text: t('link_not_found') });
        return;
      }
      openPage(url);
      return;
    }
    setSendNote({ kind: 'idle', text: t('sending') });
    try {
      // A direct video link goes the way a found video does: through the helper when there is one.
      // One with Kodi's own "|Header=value" tail is left as it is.
      const direct = r.file.includes('|') ? null : parseFound({ t: 'found', url: r.file });
      if (direct) await playFound(settings, direct, []);
      else await openVideo(settings, r.file);
      saveVisit({ id: Date.now(), page: raw.trim(), title: r.label, at: Date.now(), items: [] });
      setSendNote({ kind: 'ok', text: t('opened_named', { what: r.label }) });
      setLink('');
      setTab('playing');
      setTimeout(refresh, 800);
    } catch (e: any) {
      setTab('send');
      setSendNote({ kind: 'err', text: e.message });
    }
  };

  // Another Kodi (or a new address): nothing known about the last one stays.
  const resetKodi = () => {
    kodiGen.current++;
    fails.current = 0;
    resetKodiState();
    setStatus(null);
    setOnline(null);
    setFailure('');
    setToast('');
    setSendNote(NONE);
  };
  const switchKodi = (id: string) => {
    if (id === settings.id) return;
    resetKodi();
    select(id);
  };
  const removeSaved = (id: string) => {
    if (id === settings.id) {
      resetKodi();
      setPage(null);
      setSettingsOpen(kodis.length > 1); // stay here to see which one took its place
    }
    remove(id);
  };
  const saveConnection = async (next: SavedKodi) => {
    resetKodi();
    await save(next);
    setSettingsOpen(false);
    setTab('playing');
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
    const id = setTimeout(() => takeShared(shared), 0);
    return () => clearTimeout(id);
  }, [shared]);

  const chipText = !settings.host
    ? t('conn_unset')
    : online == null
      ? t('conn_connecting')
      : online
        ? kodiName(settings)
        : t('conn_unreachable');
  const many = kodis.length > 1;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar style="light" />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {/* header */}
          <View style={styles.header}>
            {showSettings ? (
              <>
                <Text style={styles.headTitle}>{t('settings')}</Text>
                <Pressable
                  onPress={() => {
                    setSettingsOpen(false);
                    setSetupClosed(true);
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('settings_close')}
                  style={styles.iconBtn}
                >
                  <Ionicons name="close" size={26} color={c.ink} />
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  onPress={() => (many ? setSwitching(true) : setSettingsOpen(true))}
                  accessibilityRole="button"
                  accessibilityLabel={t('chip_label', { name: chipText, action: t(many ? 'kodi_switch' : 'settings_open') })}
                  style={({ pressed }) => [styles.chip, pressed && { backgroundColor: c.keyHi }]}
                >
                  <View style={[styles.dot, { backgroundColor: online == null ? c.edge : online ? c.good : c.bad }]} />
                  <Text style={styles.chipText} numberOfLines={1}>
                    {chipText}
                  </Text>
                  {many ? <Ionicons name="chevron-down" size={16} color={c.muted} /> : null}
                </Pressable>
                <Pressable onPress={() => setSettingsOpen(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('settings')} style={styles.iconBtn}>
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
                kodis={kodis}
                onSelect={switchKodi}
                onRemove={removeSaved}
                onPrefs={save}
                onSave={saveConnection}
              />
            ) : !settings.host && (tab === 'playing' || tab === 'remote') ? (
              <Offline noKodi message={t('no_kodi_text')} onRetry={refresh} onSettings={() => setSettingsOpen(true)} />
            ) : online === false && (tab === 'playing' || tab === 'remote') ? (
              <Offline message={failure} onRetry={refresh} onSettings={() => setSettingsOpen(true)} />
            ) : tab === 'playing' ? (
              <PlayingTab s={settings} status={status} run={run} goSend={() => setTab('send')} onError={setToast} />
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
              <SendTab link={link} setLink={setLink} note={sendNote} onSend={() => send(link)} onOpenPage={url => openPage(url, true)} />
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
          {switching ? (
            <Picker<string>
              title={t('kodi_choose')}
              value={settings.id}
              options={kodis.map(k => ({ value: k.id, label: kodiName(k), detail: `${k.host}:${k.port}` }))}
              onPick={switchKodi}
              onClose={() => setSwitching(false)}
            />
          ) : null}

          {/* tabs */}
          {showSettings || keyboard ? null : (
            <View style={styles.tabs} accessibilityRole="tablist">
              {TABS.map(item => {
                const on = tab === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      tick();
                      setTab(item.id);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={item.label}
                    style={[styles.tab, on && styles.tabOn]}
                  >
                    <Ionicons name={item.icon} size={24} color={on ? c.led : c.muted} />
                    <Text style={[styles.tabText, on && { color: c.led }]} maxFontSizeMultiplier={1.3}>
                      {item.label}
                    </Text>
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
