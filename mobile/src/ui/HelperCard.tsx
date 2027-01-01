import { Ionicons } from '@expo/vector-icons';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { REPO_URL, STEPS, SetupState, StepId, setup, setupState } from '../helperSetup';
import { KodiSettings, remote } from '../kodi';
import { c } from '../theme';
import { Button, Card, NONE, Note, NoteText } from './common';
import { DPad } from './DPad';
import { tick } from './feedback';
import { Key } from './Key';

const POLL_MS = 3000;
const WAIT_POLL_MS = 2000; // while Kodi reads the repository
const GIVE_UP_MS = 60000;

const TEXT: Record<StepId, { title: string; body: string }> = {
  unknown: {
    title: 'Bilinmeyen kaynaklara izin ver',
    body: "Bu ayar kapalıyken Kodi zip'ten kurulum yapmaz. Televizyonda çıkan uyarıda Evet'i seç.",
  },
  source: {
    title: 'ShareKodi kaynağını ekle',
    body: 'Televizyonda Dosya yöneticisi açılır: Kaynak ekle → <Yok>. Klavye açılınca "Adresi yaz"a bas, sonra Tamam.',
  },
  repo: {
    title: 'Repoyu kur',
    body: 'Eklentiler ekranı "Zip dosyasından yükle" üzerinde açılır: Tamam → ShareKodi → repository.sharekodi zip dosyası.',
  },
  helper: {
    title: "ShareKodi Helper'ı kur",
    body: "Dokunun; TV'de Evet deyin.",
  },
};

// The ShareKodi helper add-on on Kodi: its state, and a setup that opens each screen on the TV
// with a remote right under the steps, so the phone is all the user needs.
export function HelperCard({ s }: { s: KodiSettings }) {
  const [state, setState] = useState<SetupState | null>(null);
  const [open, setOpen] = useState(false);
  // a note belongs to the step it was given on
  const [note, setNoteFor] = useState<Note & { step?: StepId }>(NONE);

  // Kodi can sit on a request while one of its dialogs is open: don't pile more on top
  const busy = useRef(false);
  const load = () => {
    if (busy.current) return;
    busy.current = true;
    setupState(s)
      .then(setState, () => setState(null))
      .finally(() => (busy.current = false));
  };
  const refresh = useEffectEvent(load);
  // Only the helper is left and Kodi can't offer it yet.
  const waiting = open && !!state?.repo && !state.installed && !state.available;
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    refresh();
    if (!open) return;
    const id = setInterval(() => refresh(), waiting ? WAIT_POLL_MS : POLL_MS);
    return () => clearInterval(id);
  }, [open, s, waiting]);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setGaveUp(true), GIVE_UP_MS);
    return () => {
      clearTimeout(t);
      setGaveUp(false);
    };
  }, [waiting]);

  const act = async (fn: () => Promise<unknown>, text: string) => {
    tick();
    try {
      await fn();
      setNote({ kind: 'idle', text });
      setTimeout(load, 800);
    } catch (e: any) {
      setNote({ kind: 'err', text: e.message });
    }
  };

  // remote keys tick on their own
  const press = (fn: () => Promise<unknown>) => {
    fn().catch((e: any) => setNote({ kind: 'err', text: e.message }));
  };

  const typeAddress = async () => {
    tick();
    try {
      const typed = await setup.typeAddress(s);
      setNote(
        typed
          ? { kind: 'ok', text: "Adres yazıldı. Televizyondaki kaynak penceresinde Tamam düğmesine gidip bas; adı ShareKodi olarak kalabilir." }
          : { kind: 'err', text: 'Önce televizyonda Kaynak ekle → <Yok> seç; klavye açılınca tekrar dene.' },
      );
    } catch (e: any) {
      setNote({ kind: 'err', text: e.message });
    }
  };

  const ready = !!state?.helper;
  const current = state ? STEPS.find(id => !state[id]) : undefined;
  const setNote = (n: Note) => setNoteFor({ ...n, step: current });

  const actions = (id: StepId) => {
    switch (id) {
      case 'unknown':
        return <Button title="Kodi'de aç" onPress={() => act(() => setup.allowUnknown(s), "Televizyondaki uyarıda Evet'i seç.")} />;
      case 'source':
        return (
          <View style={styles.row}>
            <Button title="Dosya yöneticisi" onPress={() => act(() => setup.openFiles(s), 'Televizyonda: Kaynak ekle → <Yok>, sonra "Adresi yaz".')} />
            <Button title="Adresi yaz" primary onPress={typeAddress} />
          </View>
        );
      case 'repo':
        return <Button title="Eklentiler ekranını aç" onPress={() => act(() => setup.openInstall(s), "Televizyonda: Tamam → ShareKodi → repository.sharekodi.")} />;
      case 'helper':
        if (state?.installed) return <Button title="Etkinleştir" primary onPress={() => act(() => setup.enable(s), '')} />;
        if (state?.available) return <Button title="Helper'ı kur" primary onPress={() => act(() => setup.install(s), "TV'de Evet deyin.")} />;
        return gaveUp ? (
          <View style={{ gap: 10 }}>
            <Text style={styles.help}>
              {"Helper depoda görünmedi. Kodi internete bağlı mı? Depoları açıp ShareKodi Repository → Video eklentileri → ShareKodi Helper → Yükle'yi seçin."}
            </Text>
            <Button title="Depoları aç" onPress={() => act(() => setup.openRepo(s), 'Televizyonda: ShareKodi Repository → Video eklentileri → ShareKodi Helper → Yükle.')} />
          </View>
        ) : (
          <Text style={styles.help}>Kodi depoyu okuyor...</Text>
        );
    }
  };

  return (
    <Card>
      <View style={styles.head}>
        <Ionicons name={ready ? 'checkmark-circle' : 'extension-puzzle-outline'} size={24} color={ready ? c.good : c.led} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Kodi yardımcısı</Text>
          <Text style={[styles.status, { color: ready ? c.good : c.muted }]}>
            {state == null
              ? 'Durum okunamadı'
              : ready
                ? `Kurulu (${state.version})`
                : state.installed
                  ? 'Kurulu ama kapalı'
                  : 'Kurulu değil'}
          </Text>
        </View>
        {ready ? null : (
          <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" hitSlop={8} style={styles.toggle}>
            <Text style={styles.toggleText}>{open ? 'Kapat' : 'Kur'}</Text>
          </Pressable>
        )}
      </View>
      <Text style={styles.help}>
        {'Bellekteki listeleri, altyazıları ve tarayıcı bilgisi isteyen siteleri oynatır. Bir kez kurulunca kendini günceller.'}
      </Text>

      {open && !ready ? (
        <View style={{ gap: 12 }}>
          <Text style={styles.help}>
            {"Kodi uzaktan eklenti kurdurmuyor. Düğmeler doğru ekranı televizyonda açar; seçimi aşağıdaki kumandayla yaparsın. Biten adımlar kendiliğinden işaretlenir."}
          </Text>
          {STEPS.map((id, i) => {
            const done = !!state?.[id];
            const now = id === current;
            return (
              <View key={id} style={[styles.step, now && styles.stepNow]}>
                <View style={styles.stepHead}>
                  <View style={[styles.dot, done && styles.dotDone, now && styles.dotNow]}>
                    {done ? <Ionicons name="checkmark" size={16} color={c.body} /> : <Text style={styles.dotText}>{i + 1}</Text>}
                  </View>
                  <Text style={[styles.stepTitle, done && { color: c.muted }]}>{TEXT[id].title}</Text>
                </View>
                {now ? (
                  <View style={{ gap: 10 }}>
                    {id === 'helper' && !state?.installed && !state?.available ? null : (
                      <Text style={styles.help}>
                        {id === 'helper' && state?.installed ? "Yardımcı kurulu ama Kodi'de kapalı." : TEXT[id].body}
                      </Text>
                    )}
                    {id === 'source' ? <Text style={styles.url}>{REPO_URL}</Text> : null}
                    {actions(id)}
                  </View>
                ) : null}
              </View>
            );
          })}
          {note.step === current ? <NoteText note={note} /> : null}
          <View style={styles.remote}>
            <DPad
              onMove={d => press(() => remote[d](s))}
              onSelect={() => press(() => remote.select(s))}
            />
            <View style={styles.row}>
              <Key icon="arrow-undo" label="Geri" onPress={() => press(() => remote.back(s))} />
              <Key icon="home-outline" label="Ana menü" onPress={() => press(() => remote.home(s))} />
            </View>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { color: c.ink, fontSize: 17, fontWeight: '700' },
  status: { fontSize: 13, marginTop: 2 },
  toggle: { minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: 12, backgroundColor: c.body, alignItems: 'center', justifyContent: 'center' },
  toggleText: { color: c.led, fontSize: 15, fontWeight: '700' },
  help: { color: c.muted, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: 10, justifyContent: 'center' },
  step: { gap: 10, padding: 12, borderRadius: 12, backgroundColor: c.body },
  stepNow: { borderWidth: 1, borderColor: c.led },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepTitle: { color: c.ink, fontSize: 15, fontWeight: '600', flex: 1 },
  dot: { width: 26, height: 26, borderRadius: 13, backgroundColor: c.keyHi, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: c.good },
  dotNow: { backgroundColor: c.led },
  dotText: { color: c.ink, fontSize: 13, fontWeight: '700' },
  url: { color: c.ink, fontSize: 14, fontFamily: 'monospace' },
  remote: { gap: 12, paddingTop: 4 },
});
