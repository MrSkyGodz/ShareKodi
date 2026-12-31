import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KodiSettings, remote } from '../kodi';
import { usePref } from '../prefs';
import { c } from '../theme';
import { DPad } from './DPad';
import { tick } from './feedback';
import { Key } from './Key';
import { Dir, TouchPad } from './TouchPad';

type Mode = 'pad' | 'keys';
const MOVE: Record<Dir, (s: KodiSettings) => Promise<unknown>> = {
  up: remote.up,
  down: remote.down,
  left: remote.left,
  right: remote.right,
};

// Layout B's remote tab: a touchpad or a round d-pad (the choice is remembered), and the menu keys.
export function RemoteTab({ run }: { run: (fn: (s: KodiSettings) => Promise<unknown>) => void }) {
  const [mode, setMode] = usePref<Mode>('remoteMode', 'pad');
  const onMove = (d: Dir) => run(MOVE[d]);
  const onSelect = () => run(remote.select);

  return (
    <View style={styles.wrap}>
      <View style={styles.seg} accessibilityRole="tablist">
        {(
          [
            ['pad', 'Dokunmatik'],
            ['keys', 'Tuşlar'],
          ] as const
        ).map(([m, label]) => (
          <Pressable
            key={m}
            onPress={() => {
              tick();
              setMode(m);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
            style={[styles.segBtn, mode === m && styles.segOn]}
          >
            <Text style={[styles.segText, mode === m && styles.segTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {mode === 'pad' ? <TouchPad onMove={onMove} onSelect={onSelect} /> : <DPad onMove={onMove} onSelect={onSelect} />}

      <View style={styles.keys}>
        <Key icon="arrow-undo" label="Geri" onPress={() => run(remote.back)} />
        <Key icon="home-outline" label="Ana menü" onPress={() => run(remote.home)} />
        <Key icon="menu" label="Menü" onPress={() => run(remote.menu)} />
        <Key icon="information-circle-outline" label="Bilgi" onPress={() => run(remote.info)} />
        <Key icon="volume-low" label="Sesi kıs" onPress={() => run(remote.volDown)} />
        <Key icon="volume-high" label="Sesi aç" onPress={() => run(remote.volUp)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 16, padding: 20, paddingBottom: 8 },
  seg: { flexDirection: 'row', alignSelf: 'center', backgroundColor: c.key, borderRadius: 12, padding: 4 },
  segBtn: { paddingHorizontal: 18, minHeight: 40, justifyContent: 'center', borderRadius: 9 },
  segOn: { backgroundColor: c.keyHi },
  segText: { color: c.muted, fontSize: 15, fontWeight: '600' },
  segTextOn: { color: c.ink },
  keys: { flexDirection: 'row', justifyContent: 'space-between' },
});
