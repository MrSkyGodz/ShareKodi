import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useIncomingShare } from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { KodiSettings, NowPlaying, kodiVersion, nowPlaying, openVideo, remote, resolveLink } from './src/kodi';
import { useSettings } from './src/settings';
import { c } from './src/theme';

type Tab = 'remote' | 'settings';
type Status = { kind: 'idle' | 'ok' | 'err'; text: string };

const IDLE: Status = { kind: 'idle', text: '' };

function clock(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export default function App() {
  const { settings, save, loaded } = useSettings();
  const [picked, setTab] = useState<Tab | null>(null);
  // A link shared from another app (Share → ShareKodi). Waits until the saved Kodi is loaded.
  const { sharedPayloads, clearSharedPayloads } = useIncomingShare();
  const shared = loaded ? (sharedPayloads.map(p => p.value?.trim()).find(Boolean) ?? '') : '';
  // A share always lands on the remote (when a Kodi is set up); otherwise the picked tab,
  // or on first run (no Kodi yet) the settings.
  const tab: Tab = shared && settings.host ? 'remote' : picked ?? (loaded && !settings.host ? 'settings' : 'remote');

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Text style={styles.brand}>ShareKodi</Text>
          <View style={styles.tabs}>
            <TabButton label="Kumanda" active={tab === 'remote'} onPress={() => setTab('remote')} />
            <TabButton label="Ayarlar" active={tab === 'settings'} onPress={() => setTab('settings')} />
          </View>
        </View>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          {tab === 'remote' ? (
            <RemoteTab s={settings} shared={shared} onSharedTaken={clearSharedPayloads} />
          ) : (
            <SettingsTab key={JSON.stringify(settings)} s={settings} onSave={async next => { await save(next); setTab('remote'); }} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </SafeAreaProvider>
  );
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tab, active && styles.tabActive]} accessibilityRole="tab" accessibilityState={{ selected: active }}>
      <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
    </Pressable>
  );
}

// ---------- remote: send a link, now playing, keys ----------

function RemoteTab({ s, shared, onSharedTaken }: { s: KodiSettings; shared: string; onSharedTaken: () => void }) {
  const [link, setLink] = useState('');
  const [status, setStatus] = useState<Status>(IDLE);
  const [playing, setPlaying] = useState<NowPlaying>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (!s.host || busy.current) return;
    busy.current = true;
    try {
      setPlaying(await nowPlaying(s));
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      busy.current = false;
    }
  }, [s]);

  useEffect(() => {
    const id = setInterval(refresh, 1500);
    const first = setTimeout(refresh, 0);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [refresh]);

  const run = async (fn: (s: KodiSettings) => Promise<unknown>) => {
    try {
      await fn(s);
      setStatus(IDLE);
      refresh();
    } catch (e: any) {
      setStatus({ kind: 'err', text: e.message });
    }
  };

  const send = async (raw: string = link) => {
    const r = resolveLink(raw);
    if (!r) {
      setStatus({
        kind: 'err',
        text: 'Bu bir sayfa bağlantısı. Sayfanın içindeki videoyu bulmak bir sonraki aşamada gelecek; şimdilik YouTube ya da doğrudan video (.m3u8, .mp4) bağlantıları gider.',
      });
      return;
    }
    setStatus({ kind: 'idle', text: 'Gönderiliyor…' });
    try {
      await openVideo(s, r.file);
      setStatus({ kind: 'ok', text: `${r.label} Kodi'de açıldı.` });
      setLink('');
      refresh();
    } catch (e: any) {
      setStatus({ kind: 'err', text: e.message });
    }
  };

  // Share → ShareKodi: put the link in the box and send it straight away.
  const takeShared = useEffectEvent((text: string) => {
    onSharedTaken();
    setLink(text);
    send(text);
  });
  useEffect(() => {
    if (!shared) return;
    const t = setTimeout(() => takeShared(shared), 0);
    return () => clearTimeout(t);
  }, [shared]);

  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) setLink(text.trim());
  };

  return (
    <View style={{ gap: 18 }}>
      <View style={styles.statusRow}>
        <View style={[styles.dot, { backgroundColor: online == null ? c.edge : online ? c.good : c.bad }]} />
        <Text style={styles.muted}>
          {!s.host ? 'Kodi ayarlanmadı' : online == null ? 'Bağlanıyor…' : online ? `${s.host}:${s.port}` : 'Kodi\'ye ulaşılamıyor'}
        </Text>
      </View>

      {/* send */}
      <View style={styles.card}>
        <Text style={styles.label}>{"Kodi'ye gönder"}</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={link}
            onChangeText={setLink}
            placeholder="YouTube ya da video bağlantısı"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={() => send()}
          />
          <IconKey icon="clipboard-outline" label="Panodan yapıştır" onPress={paste} small />
        </View>
        <Pressable style={({ pressed }) => [styles.primary, pressed && { backgroundColor: c.ledHi }, !link && { opacity: 0.5 }]} onPress={() => send()} disabled={!link}>
          <Ionicons name="play" size={18} color={c.ledInk} />
          <Text style={styles.primaryText}>{"Kodi'de oynat"}</Text>
        </Pressable>
        {status.text ? (
          <Text style={[styles.note, status.kind === 'err' && { color: c.bad }, status.kind === 'ok' && { color: c.good }]}>{status.text}</Text>
        ) : null}
      </View>

      {/* now playing */}
      {playing ? (
        <View style={styles.card}>
          <Text style={styles.label}>Şu an oynayan</Text>
          <Text style={styles.title} numberOfLines={2}>{playing.title || 'Adsız'}</Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: playing.total ? `${Math.min(100, (playing.time / playing.total) * 100)}%` : '0%' }]} />
          </View>
          <View style={styles.timeRow}>
            <Text style={styles.time}>{clock(playing.time)}</Text>
            <Text style={styles.time}>{playing.total ? clock(playing.total) : 'canlı'}</Text>
          </View>
        </View>
      ) : null}

      {/* d-pad */}
      <View style={styles.pad}>
        <View style={styles.padRow}>
          <IconKey icon="arrow-undo" label="Geri" onPress={() => run(remote.back)} small />
          <IconKey icon="chevron-up" label="Yukarı" onPress={() => run(remote.up)} />
          <IconKey icon="home-outline" label="Ana menü" onPress={() => run(remote.home)} small />
        </View>
        <View style={styles.padRow}>
          <IconKey icon="chevron-back" label="Sol" onPress={() => run(remote.left)} />
          <Pressable style={({ pressed }) => [styles.ok, pressed && { backgroundColor: c.ledHi }]} onPress={() => run(remote.select)} accessibilityLabel="Tamam" accessibilityRole="button">
            <Text style={styles.okText}>OK</Text>
          </Pressable>
          <IconKey icon="chevron-forward" label="Sağ" onPress={() => run(remote.right)} />
        </View>
        <View style={styles.padRow}>
          <IconKey icon="menu" label="Menü" onPress={() => run(remote.menu)} small />
          <IconKey icon="chevron-down" label="Aşağı" onPress={() => run(remote.down)} />
          <IconKey icon="information-circle-outline" label="Bilgi" onPress={() => run(remote.info)} small />
        </View>
      </View>

      {/* transport + volume */}
      <View style={styles.row}>
        <IconKey icon="play-back" label="30 sn geri" onPress={() => run(remote.back30)} />
        <IconKey icon={playing && !playing.paused ? 'pause' : 'play'} label="Oynat / duraklat" onPress={() => run(remote.playPause)} />
        <IconKey icon="stop" label="Durdur" onPress={() => run(remote.stop)} />
        <IconKey icon="play-forward" label="30 sn ileri" onPress={() => run(remote.fwd30)} />
      </View>
      <View style={styles.row}>
        <IconKey icon="volume-low" label="Sesi kıs" onPress={() => run(remote.volDown)} />
        <IconKey icon="volume-mute" label="Sessiz" onPress={() => run(remote.mute)} />
        <IconKey icon="volume-high" label="Sesi aç" onPress={() => run(remote.volUp)} />
      </View>
    </View>
  );
}

function IconKey({ icon, label, onPress, small }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; small?: boolean }) {
  const size = small ? 48 : 64;
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={6}
      style={({ pressed }) => [styles.key, { width: size, height: size, borderRadius: size / 2 }, pressed && { backgroundColor: c.keyHi }]}
    >
      <Ionicons name={icon} size={small ? 20 : 26} color={c.ink} />
    </Pressable>
  );
}

// ---------- settings ----------

function SettingsTab({ s, onSave }: { s: KodiSettings; onSave: (s: KodiSettings) => Promise<void> }) {
  const [form, setForm] = useState({ ...s, port: String(s.port) });
  const [status, setStatus] = useState<Status>(IDLE);

  const parsed = (): KodiSettings => ({
    host: form.host.trim().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''),
    port: Number(form.port) || 8080,
    user: form.user.trim(),
    pass: form.pass,
  });

  const test = async () => {
    setStatus({ kind: 'idle', text: 'Deneniyor…' });
    try {
      const v = await kodiVersion(parsed());
      setStatus({ kind: 'ok', text: `Bağlandı: ${v}` });
    } catch (e: any) {
      setStatus({ kind: 'err', text: e.message });
    }
  };

  const field = (key: keyof typeof form, label: string, extra: object = {}) => (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={form[key]}
        onChangeText={v => setForm({ ...form, [key]: v })}
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        {...extra}
      />
    </View>
  );

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        {field('host', 'Kodi adresi', { placeholder: '192.168.1.50', keyboardType: 'url' })}
        {field('port', 'Port', { placeholder: '8080', keyboardType: 'number-pad' })}
        {field('user', 'Kullanıcı adı', { placeholder: 'kodi' })}
        {field('pass', 'Şifre', { secureTextEntry: true })}
        <View style={styles.inputRow}>
          <Pressable style={({ pressed }) => [styles.secondary, pressed && { backgroundColor: c.keyHi }]} onPress={test}>
            <Text style={styles.secondaryText}>Bağlantıyı test et</Text>
          </Pressable>
          <Pressable style={({ pressed }) => [styles.primary, { flex: 1 }, pressed && { backgroundColor: c.ledHi }]} onPress={() => onSave(parsed())}>
            <Text style={styles.primaryText}>Kaydet</Text>
          </Pressable>
        </View>
        {status.text ? (
          <Text style={[styles.note, status.kind === 'err' && { color: c.bad }, status.kind === 'ok' && { color: c.good }]}>{status.text}</Text>
        ) : null}
      </View>
      <Text style={styles.help}>
        {'Kodi\'de: Ayarlar → Hizmetler → Kontrol → "HTTP üzerinden uzaktan kontrole izin ver". ' +
          'Adres, Kodi\'nin çalıştığı cihazın yerel IP\'si (Kodi\'de Ayarlar → Sistem bilgisi → Ağ).'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.body },
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.line,
  },
  brand: { color: c.ink, fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  tabs: { flexDirection: 'row', backgroundColor: c.key, borderRadius: 10, padding: 3 },
  tab: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  tabActive: { backgroundColor: c.keyHi },
  tabText: { color: c.muted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: c.ink },
  page: { padding: 20, paddingBottom: 48 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  muted: { color: c.muted, fontSize: 13 },
  card: { backgroundColor: c.key, borderRadius: 14, padding: 16, gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
  label: { color: c.muted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6 },
  title: { color: c.ink, fontSize: 17, fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: {
    backgroundColor: c.body,
    color: c.ink,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.edge,
  },
  primary: {
    backgroundColor: c.led,
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: { color: c.ledInk, fontSize: 16, fontWeight: '700' },
  secondary: { backgroundColor: c.body, borderRadius: 10, paddingVertical: 13, paddingHorizontal: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: c.edge },
  secondaryText: { color: c.ink, fontSize: 15, fontWeight: '600' },
  note: { color: c.muted, fontSize: 14, lineHeight: 20 },
  help: { color: c.muted, fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  bar: { height: 4, backgroundColor: c.body, borderRadius: 2, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: c.led },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: c.muted, fontSize: 12, fontVariant: ['tabular-nums'] },
  pad: { gap: 14, alignItems: 'center', paddingVertical: 6 },
  padRow: { flexDirection: 'row', alignItems: 'center', gap: 22 },
  key: { backgroundColor: c.key, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: c.edge },
  ok: { width: 84, height: 84, borderRadius: 42, backgroundColor: c.led, alignItems: 'center', justifyContent: 'center' },
  okText: { color: c.ledInk, fontSize: 20, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-evenly' },
});
