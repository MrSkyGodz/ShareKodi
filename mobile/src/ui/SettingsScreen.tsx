import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Found, scan, turnOnRemote } from '../discover';
import { kodiVersion } from '../kodi';
import { SavedKodi, kodiName } from '../lists';
import { c } from '../theme';
import { Button, Card, Label, NONE, Note, NoteText, ui } from './common';
import { tick } from './feedback';
import { HelperCard } from './HelperCard';
import { LANG_KEYS, langName } from './lang';
import { Picker } from './Picker';
import { t } from '../i18n';

// id '': a Kodi not saved yet
type Form = { id: string; name: string; host: string; port: string; user: string; pass: string; https?: boolean };
type TextField = 'name' | 'host' | 'port' | 'user';

const toForm = (k: SavedKodi): Form => ({ id: k.id, name: k.name || '', host: k.host, port: String(k.port), user: k.user, pass: k.pass, https: k.https });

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
  const [offHost, setOffHost] = useState<string | null>(null); // a found Kodi with remote control off
  const [busy, setBusy] = useState(false);
  // port, username and HTTPS: rarely changed, so folded away unless one already differs
  const [advanced, setAdvanced] = useState(() => (s.port !== 8080 && !!s.host) || (!!s.user && s.user !== 'kodi') || !!s.https);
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
    setNote({ kind: 'idle', text: t('trying') });
    try {
      setNote({ kind: 'ok', text: t('connected', { name: await kodiVersion(parsed(f)) }) });
    } catch (e: any) {
      setNote({ kind: 'err', text: e.message });
    }
  };

  const search = async () => {
    stop.current = false;
    setScanning(true);
    setFound([]);
    setOffHost(null);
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
        : t('scan_none', { port }),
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
    setOffHost(f.off ? f.host : null);
    // nothing answers on the web port yet: no test, just how to turn it on
    if (f.off) {
      setNote({
        kind: 'err',
        text: t('remote_off', { host: f.host }),
      });
    } else if (f.open || next.pass) test(next);
    else {
      setNote({ kind: 'idle', text: t('needs_pass_note', { host: f.host }) });
      passRef.current?.focus();
    }
  };

  // The password typed in the form becomes Kodi's; Kodi asks to confirm on the TV.
  const turnOn = async () => {
    if (!offHost || busy) return;
    if (!form.pass) {
      setNote({ kind: 'err', text: t('remote_pass_needed') });
      return;
    }
    setBusy(true);
    setNote({ kind: 'idle', text: t('remote_wait') });
    try {
      const r = await turnOnRemote(offHost, form.pass);
      const next = { ...form, host: offHost, port: String(r.port), user: r.user, https: false };
      setForm(next);
      setOffHost(null);
      await new Promise(done => setTimeout(done, 1500)); // the web server takes a moment to start
      await test(next);
    } catch (e: any) {
      const m = e?.message;
      setNote({ kind: 'err', text: m === 'fail' ? t('remote_fail') : m === 'declined' ? t('remote_declined') : m || t('remote_fail') });
    } finally {
      setBusy(false);
    }
  };

  const askRemove = (k: SavedKodi) => {
    tick();
    Alert.alert(t('kodi_delete_title'), t('kodi_delete_confirm', { name: kodiName(k) }), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('remove'),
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

  const addButton = (
    <Button
      title={t('kodi_add')}
      onPress={() => {
        setForm({ id: '', name: '', host: '', port: '8080', user: 'kodi', pass: '' });
        setNote({ kind: 'idle', text: t('kodi_add_note') });
      }}
    />
  );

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
          <Text style={styles.cardTitle}>{t('scan_title')}</Text>
          {scanning ? <ActivityIndicator color={c.led} /> : null}
        </View>
        {found.map(f => (
          <Pressable
            key={f.host}
            onPress={() => pick(f)}
            accessibilityRole="button"
            accessibilityLabel={f.off ? t('found_off_label', { host: f.host }) : t('select_named', { name: f.host })}
            style={({ pressed }) => [styles.found, pressed && { backgroundColor: c.keyHi }]}
          >
            <Ionicons name="tv-outline" size={22} color={c.ink} />
            <View style={{ flex: 1 }}>
              <Text style={styles.foundHost}>{`${f.host}:${f.port}`}</Text>
              <Text style={[styles.foundState, { color: f.open && !f.off ? c.good : c.led }]}>
                {t(f.off ? 'found_off' : f.open ? 'found_open' : 'found_locked')}
              </Text>
            </View>
            <Text style={styles.pick}>{t(f.off ? 'how_to_enable' : 'select')}</Text>
          </Pressable>
        ))}
        {step ? <Text style={ui.note}>{step}</Text> : null}
        {offHost ? (
          <>
            <NoteText note={note} />
            <TextInput
              style={ui.input}
              value={form.pass}
              onChangeText={v => setForm({ ...form, pass: v })}
              placeholder={t('remote_pass')}
              placeholderTextColor={c.muted}
              secureTextEntry
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={t('remote_pass')}
              onSubmitEditing={turnOn}
            />
            <Button primary title={t('remote_on')} onPress={turnOn} />
          </>
        ) : null}
        {scanning ? (
          <Button
            title={t('stop')}
            onPress={() => {
              stop.current = true;
              setScanning(false);
              setStep(t('scan_stopped'));
            }}
          />
        ) : (
          <Button title={t(found.length ? 'scan_again' : 'scan_start')} onPress={search} />
        )}
      </Card>

      {kodis.length > 1 ? (
        <Card gap={8}>
          <Text style={styles.cardTitle}>{t('saved_title')}</Text>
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
                  accessibilityLabel={t('select_named', { name: kodiName(k) })}
                  style={({ pressed }) => [styles.found, styles.grow, pressed && { backgroundColor: c.keyHi }]}
                >
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? c.led : c.muted} />
                  <View style={styles.grow}>
                    <Text style={styles.foundHost}>{kodiName(k)}</Text>
                    <Text style={ui.help}>{`${k.host}:${k.port}`}</Text>
                  </View>
                </Pressable>
                <Pressable onPress={() => askRemove(k)} accessibilityRole="button" accessibilityLabel={t('delete_named', { name: kodiName(k) })} style={styles.remove}>
                  <Ionicons name="trash-outline" size={22} color={c.muted} />
                </Pressable>
              </View>
            );
          })}
          {addButton}
        </Card>
      ) : kodis.length ? (
        addButton
      ) : null}

      <Card>
        {field('name', t('field_name'), { placeholder: t('field_name_ph'), autoCapitalize: 'sentences' })}
        {field('host', t('field_host'), { placeholder: '192.168.1.50', keyboardType: 'url' })}
        <View style={{ gap: 6 }}>
          <Label>{t('field_pass')}</Label>
          <TextInput
            ref={passRef}
            style={ui.input}
            value={form.pass}
            onChangeText={v => setForm({ ...form, pass: v })}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={t('field_pass')}
          />
        </View>
        <Pressable
          onPress={() => {
            tick();
            setAdvanced(!advanced);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: advanced }}
          style={styles.switchRow}
        >
          <Text style={[ui.help, { flex: 1 }]}>{t('advanced', { port: form.port || '8080', user: form.user || 'kodi' })}</Text>
          <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={18} color={c.muted} />
        </Pressable>
        {advanced ? (
          <>
            {field('port', t('field_port'), { placeholder: '8080', keyboardType: 'number-pad' })}
            {field('user', t('field_user'), { placeholder: 'kodi' })}
            <View style={styles.switchRow}>
              <Text style={[ui.help, { flex: 1 }]}>{t('https_help')}</Text>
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
          </>
        ) : null}
        <View style={ui.row}>
          <Button title={t('test_connection')} onPress={() => test()} />
          <Button
            title={t('save')}
            primary
            flex
            onPress={() => {
              const next = parsed();
              if (next.host) onSave(next);
              else setNote({ kind: 'err', text: t('host_required') });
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
              <Text style={styles.cardTitle}>{t('file_size')}</Text>
              <Switch
                value={s.fileSize !== false}
                onValueChange={v => {
                  tick();
                  onPrefs({ ...s, fileSize: v });
                }}
                trackColor={{ true: c.led, false: c.edge }}
                accessibilityLabel={t('file_size')}
              />
            </View>
            <Text style={ui.help}>
              {t('file_size_help')}
            </Text>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>{t('lang_title')}</Text>
            <Text style={ui.help}>{t('lang_help')}</Text>
            <PrefRow label={t('audio_lang')} value={s.audioLang ? langName(s.audioLang) : t('keep')} onPress={() => setLangMenu('audio')} />
            <PrefRow
              label={t('sub_lang')}
              value={s.subLang === 'off' ? t('off') : s.subLang ? langName(s.subLang) : t('keep')}
              onPress={() => setLangMenu('sub')}
            />
            <View style={styles.switchRow}>
              <Text style={[ui.help, { flex: 1 }]}>{t('sub_foreign')}</Text>
              <Switch
                value={s.subOnlyIfForeign !== false}
                onValueChange={v => {
                  tick();
                  onPrefs({ ...s, subOnlyIfForeign: v });
                }}
                trackColor={{ true: c.led, false: c.edge }}
                accessibilityLabel={t('sub_foreign')}
              />
            </View>
          </Card>
        </>
      ) : null}
      {langMenu ? (
        <Picker<string>
          title={t(langMenu === 'audio' ? 'audio_lang' : 'sub_lang')}
          value={(langMenu === 'audio' ? s.audioLang : s.subLang) || ''}
          options={[
            { value: '', label: t('keep_kodi') },
            ...(langMenu === 'sub' ? [{ value: 'off', label: t('off') }] : []),
            ...LANG_KEYS.map(k => ({ value: k, label: langName(k) })),
          ]}
          onPick={v => onPrefs(langMenu === 'audio' ? { ...s, audioLang: v } : { ...s, subLang: v })}
          onClose={() => setLangMenu(null)}
        />
      ) : null}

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
