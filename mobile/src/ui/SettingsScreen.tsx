import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Found, scan } from '../discover';
import { kodiVersion } from '../kodi';
import { SavedKodi, kodiName } from '../lists';
import { c } from '../theme';
import { Button, Card, Label, NONE, Note, NoteText, ui } from './common';
import { tick } from './feedback';
import { HelperCard } from './HelperCard';
import { LANG_KEYS, langName } from './lang';
import { Picker } from './Picker';

// id '': a Kodi not saved yet
type Form = { id: string; name: string; host: string; port: string; user: string; pass: string; https?: boolean };
type TextField = 'name' | 'host' | 'port' | 'user';

const toForm = (k: SavedKodi): Form => ({ id: k.id, name: k.name || '', host: k.host, port: String(k.port), user: k.user, pass: k.pass, https: k.https });

const HTTP_SETTING = '"HTTP üzerinden uzaktan kontrole izin ver"';
const OTHERS_SETTING = '"Başka sistemlerdeki uygulamaların uzaktan kontrolüne izin ver"';

// Kodi connection, with network discovery like the extension's options page.
// Picking a found Kodi fills the form; nothing is saved until "Kaydet".
// onSave saves the connection and closes the screen; onPrefs saves a switch and stays.
// s is the selected one of the saved Kodis.
export function SettingsScreen({
  s,
  kodis,
  onSelect,
  onRemove,
  onSave,
  onPrefs,
}: {
  s: SavedKodi;
  kodis: SavedKodi[];
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onSave: (s: SavedKodi) => Promise<void>;
  onPrefs: (s: SavedKodi) => Promise<void>;
}) {
  const [form, setForm] = useState<Form>(() => toForm(s));
  const [note, setNote] = useState<Note>(NONE);
  const [found, setFound] = useState<Found[]>([]);
  const [scanning, setScanning] = useState(false);
  const [step, setStep] = useState('');
  const stop = useRef(false);
  const [langMenu, setLangMenu] = useState<'audio' | 'sub' | null>(null);
  const passRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const parsed = (f: Form = form): SavedKodi => ({
    ...s, // the preferences saved with the connection (file sizes, languages); a new one starts with these
    id: f.id,
    name: f.name.trim() || undefined,
    host: f.host.trim().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''),
    port: Number(f.port) || 8080,
    user: f.user.trim(),
    pass: f.pass,
    https: !!f.https || /^\s*https:/i.test(f.host),
  });

  const test = async (f: Form = form) => {
    setNote({ kind: 'idle', text: 'Deneniyor…' });
    try {
      setNote({ kind: 'ok', text: `Bağlandı: ${await kodiVersion(parsed(f))}` });
    } catch (e: any) {
      setNote({ kind: 'err', text: e.message });
    }
  };

  const search = async () => {
    stop.current = false;
    setScanning(true);
    setFound([]);
    setNote(NONE);
    const port = Number(form.port) || 8080;
    let n = 0;
    await scan({
      port,
      https: !!form.https,
      savedHost: form.host,
      stop: () => stop.current,
      onStep: setStep,
      onFound: f => {
        n++;
        setFound(list => [...list, f]);
      },
    });
    if (stop.current) return;
    setScanning(false);
    setStep(
      n
        ? ''
        : "Kodi bulunamadı. Kodi açık ve bu telefonla aynı ağda mı? Kodi'de Ayarlar → Hizmetler → Kontrol: " +
            `önce bir şifre belirleyin (kullanıcı adı: kodi), sonra ${HTTP_SETTING} seçeneğini açın. ` +
            `Kodi ${port} portunda aranır: Kodi'nin web portu farklıysa yukarıya yazıp tekrar ara ya da adresi elle gir.`,
    );
  };

  const pick = (f: Found) => {
    tick();
    // A saved address is edited; another one becomes a new entry, not a change to this one.
    const saved = kodis.find(k => k.host === f.host && k.port === f.port);
    const here = form.host === f.host; // the same Kodi, its port corrected
    // A saved Kodi's password does not go to another device.
    const other = !here && !!form.id;
    const next = saved
      ? toForm(saved)
      : { ...form, id: here ? form.id : '', name: here ? form.name : '', pass: other ? '' : form.pass, host: f.host, port: String(f.port) };
    setForm(next);
    // nothing answers on the web port yet: no test, just how to turn it on
    if (f.off) {
      setNote({
        kind: 'err',
        text:
          `${f.host} adresinde Kodi var ama HTTP üzerinden uzaktan kontrol kapalı. Kodi'de Ayarlar → Hizmetler → Kontrol: ` +
          `önce bir şifre belirleyin (kullanıcı adı: kodi), sonra ${HTTP_SETTING} seçeneğini açın ve bağlantıyı test edin.`,
      });
    } else if (f.open || next.pass) test(next);
    else {
      setNote({ kind: 'idle', text: `${f.host} şifre istiyor. Kodi'deki şifreyi gir, sonra Kaydet.` });
      passRef.current?.focus();
    }
  };

  const askRemove = (k: SavedKodi) => {
    tick();
    Alert.alert("Kodi'yi sil", `${kodiName(k)} kayıtlı Kodi'lerden silinsin mi?`, [
      { text: 'İptal', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () => {
          if (form.id === k.id) setForm({ ...form, id: '' });
          onRemove(k.id);
        },
      },
    ]);
  };

  // First run: start looking right away. Stop the scan when the screen closes.
  useEffect(() => {
    const first = s.host ? null : setTimeout(search, 0);
    return () => {
      if (first) clearTimeout(first);
      stop.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const field = (key: TextField, label: string, extra: object = {}) => (
    <View style={{ gap: 6 }}>
      <Label>{label}</Label>
      <TextInput
        style={ui.input}
        value={form[key]}
        onChangeText={v => setForm({ ...form, [key]: v })}
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
        {...extra}
      />
    </View>
  );

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Card>
        <View style={ui.row}>
          <Text style={styles.cardTitle}>{"Ağdaki Kodi'ler"}</Text>
          {scanning ? <ActivityIndicator color={c.led} /> : null}
        </View>
        {found.map(f => (
          <Pressable
            key={f.host}
            onPress={() => pick(f)}
            accessibilityRole="button"
            accessibilityLabel={f.off ? `${f.host}, uzaktan kontrol kapalı, nasıl açılır` : `${f.host} seç`}
            style={({ pressed }) => [styles.found, pressed && { backgroundColor: c.keyHi }]}
          >
            <Ionicons name="tv-outline" size={22} color={c.ink} />
            <View style={{ flex: 1 }}>
              <Text style={styles.foundHost}>{`${f.host}:${f.port}`}</Text>
              <Text style={[styles.foundState, { color: f.open && !f.off ? c.good : c.led }]}>
                {f.off ? 'Kodi bulundu, HTTP ile uzaktan kontrol kapalı' : f.open ? 'Şifresiz' : 'Şifre istiyor'}
              </Text>
            </View>
            <Text style={styles.pick}>{f.off ? 'Nasıl açılır' : 'Seç'}</Text>
          </Pressable>
        ))}
        {step ? <Text style={ui.note}>{step}</Text> : null}
        {scanning ? (
          <Button
            title="Durdur"
            onPress={() => {
              stop.current = true;
              setScanning(false);
              setStep('Durduruldu.');
            }}
          />
        ) : (
          <Button title={found.length ? 'Tekrar ara' : "Ağda Kodi ara"} onPress={search} />
        )}
      </Card>

      {kodis.length ? (
        <Card gap={8}>
          <Text style={styles.cardTitle}>{"Kayıtlı Kodi'ler"}</Text>
          {kodis.map(k => {
            const on = k.id === s.id;
            return (
              <View key={k.id} style={styles.saved}>
                <Pressable
                  onPress={() => {
                    tick();
                    if (on) setForm(toForm(k));
                    else onSelect(k.id);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${kodiName(k)} seç`}
                  style={({ pressed }) => [styles.found, styles.grow, pressed && { backgroundColor: c.keyHi }]}
                >
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? c.led : c.muted} />
                  <View style={styles.grow}>
                    <Text style={styles.foundHost}>{kodiName(k)}</Text>
                    <Text style={ui.help}>{`${k.host}:${k.port}`}</Text>
                  </View>
                </Pressable>
                <Pressable onPress={() => askRemove(k)} accessibilityRole="button" accessibilityLabel={`${kodiName(k)} sil`} style={styles.remove}>
                  <Ionicons name="trash-outline" size={22} color={c.muted} />
                </Pressable>
              </View>
            );
          })}
          <Button
            title="Yeni Kodi ekle"
            onPress={() => {
              setForm({ id: '', name: '', host: '', port: '8080', user: 'kodi', pass: '' });
              setNote({ kind: 'idle', text: 'Aşağıya yeni adresi yazın ya da ağda arayıp seçin, sonra Kaydet.' });
            }}
          />
        </Card>
      ) : null}

      <Card>
        {field('name', 'Ad (isteğe bağlı)', { placeholder: 'Salon', autoCapitalize: 'sentences' })}
        {field('host', 'Kodi adresi', { placeholder: '192.168.1.50', keyboardType: 'url' })}
        {field('port', 'Port', { placeholder: '8080', keyboardType: 'number-pad' })}
        {field('user', 'Kullanıcı adı', { placeholder: 'kodi' })}
        <View style={{ gap: 6 }}>
          <Label>Şifre</Label>
          <TextInput
            ref={passRef}
            style={ui.input}
            value={form.pass}
            onChangeText={v => setForm({ ...form, pass: v })}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Şifre"
          />
        </View>
        <View style={styles.switchRow}>
          <Text style={[ui.help, { flex: 1 }]}>
            {'HTTPS (yalnızca Kodi ya da önündeki sunucu HTTPS kullanıyorsa; telefonun tanıdığı bir sertifika gerekir)'}
          </Text>
          <Switch
            value={!!form.https}
            onValueChange={v => {
              tick();
              setForm({ ...form, https: v });
            }}
            trackColor={{ true: c.led, false: c.edge }}
            accessibilityLabel="HTTPS"
          />
        </View>
        <View style={ui.row}>
          <Button title="Bağlantıyı test et" onPress={() => test()} />
          <Button
            title="Kaydet"
            primary
            flex
            onPress={() => {
              const next = parsed();
              if (next.host) onSave(next);
              else setNote({ kind: 'err', text: 'Kodi adresini yazın.' });
            }}
          />
        </View>
        <NoteText note={note} />
      </Card>

      {s.host ? <HelperCard s={s} /> : null}

      {/* kept with the selected Kodi, so there has to be one */}
      {s.host ? (
        <>
          <Card>
            <View style={styles.switchRow}>
              <Text style={styles.cardTitle}>Bulunan videoların çözünürlüğünü göster</Text>
              <Switch
                value={s.fileSize !== false}
                onValueChange={v => {
                  tick();
                  onPrefs({ ...s, fileSize: v });
                }}
                trackColor={{ true: c.led, false: c.edge }}
                accessibilityLabel="Bulunan videoların çözünürlüğünü göster"
              />
            </View>
            <Text style={ui.help}>
              {'Listede videoların yanında 1920x1080 gibi boyutu yazar (MP4, WebM, MKV, AVI, FLV, TS dosyaları ve HLS listeleri). Bunun için her dosyanın başından küçük bir parça okunur; video indirilmez.'}
            </Text>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>Ses ve altyazı dili</Text>
            <Text style={ui.help}>{"Bir video Kodi'de açılınca bu dildeki ses ve altyazı seçilir; video o dili içermiyorsa değiştirilmez."}</Text>
            <PrefRow label="Ses dili" value={s.audioLang ? langName(s.audioLang) : 'Değiştirme'} onPress={() => setLangMenu('audio')} />
            <PrefRow
              label="Altyazı dili"
              value={s.subLang === 'off' ? 'Kapalı' : s.subLang ? langName(s.subLang) : 'Değiştirme'}
              onPress={() => setLangMenu('sub')}
            />
            <View style={styles.switchRow}>
              <Text style={[ui.help, { flex: 1 }]}>Ses zaten altyazı dilindeyse altyazıyı kapat</Text>
              <Switch
                value={s.subOnlyIfForeign !== false}
                onValueChange={v => {
                  tick();
                  onPrefs({ ...s, subOnlyIfForeign: v });
                }}
                trackColor={{ true: c.led, false: c.edge }}
                accessibilityLabel="Ses zaten altyazı dilindeyse altyazıyı kapat"
              />
            </View>
          </Card>
        </>
      ) : null}
      {langMenu ? (
        <Picker<string>
          title={langMenu === 'audio' ? 'Ses dili' : 'Altyazı dili'}
          value={(langMenu === 'audio' ? s.audioLang : s.subLang) || ''}
          options={[
            { value: '', label: 'Değiştirme (Kodi seçsin)' },
            ...(langMenu === 'sub' ? [{ value: 'off', label: 'Kapalı' }] : []),
            ...LANG_KEYS.map(k => ({ value: k, label: langName(k) })),
          ]}
          onPick={v => onPrefs(langMenu === 'audio' ? { ...s, audioLang: v } : { ...s, subLang: v })}
          onClose={() => setLangMenu(null)}
        />
      ) : null}

      <Text style={[ui.help, { paddingHorizontal: 4 }]}>
        {`Kodi'de: Ayarlar → Hizmetler → Kontrol → şifre belirleyin (kullanıcı adı: kodi) ve ${HTTP_SETTING}. ` +
          `Tarama sırasında şifre gönderilmez. ${OTHERS_SETTING} gerekmez: açıkken ağdaki her cihaz Kodi'yi şifresiz kontrol edebilir.`}
      </Text>
    </ScrollView>
  );
}

function PrefRow({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => [styles.prefRow, pressed && { backgroundColor: c.keyHi }]}
    >
      <Text style={styles.prefLabel}>{label}</Text>
      <Text style={styles.prefValue}>{value}</Text>
      <Ionicons name="chevron-forward" size={18} color={c.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  prefRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 10, backgroundColor: c.body },
  prefLabel: { flex: 1, color: c.ink, fontSize: 15 },
  prefValue: { color: c.led, fontSize: 15, fontWeight: '600' },
  page: { padding: 20, gap: 16, paddingBottom: 40 },
  cardTitle: { color: c.ink, fontSize: 17, fontWeight: '700', flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  grow: { flex: 1 },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.body, borderRadius: 12, padding: 12, minHeight: 56 },
  foundHost: { color: c.ink, fontSize: 16, fontWeight: '600' },
  foundState: { fontSize: 13 },
  pick: { color: c.led, fontSize: 15, fontWeight: '700' },
});
