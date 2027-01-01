import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KodiSettings, remote, sendText } from '../kodi';
import { usePref } from '../prefs';
import { isLink } from '../pure';
import { c } from '../theme';
import { DPad } from './DPad';
import { tick } from './feedback';
import { Key } from './Key';
import { useKeyboardVisible } from './keyboard';
import { Dir, TouchPad } from './TouchPad';

type Mode = 'pad' | 'keys';
const MOVE: Record<Dir, (s: KodiSettings) => Promise<unknown>> = {
  up: remote.up,
  down: remote.down,
  left: remote.left,
  right: remote.right,
};

// Layout B's remote tab: a touchpad or a round d-pad (the choice is remembered), and the menu keys.
type Props = {
  run: (fn: (s: KodiSettings) => Promise<unknown>) => void;
  onSendLink?: (url: string) => void; // a typed web address is played instead of typed
};

export function RemoteTab({ run, onSendLink }: Props) {
  const [mode, setMode] = usePref<Mode>('remoteMode', 'pad');
  const typing = useKeyboardVisible();
  const onMove = (d: Dir) => run(MOVE[d]);
  const onSelect = () => run(remote.select);
  const [text, setText] = useState('');
  const type = () => {
    const t = text.trim();
    if (!t) return;
    tick();
    if (onSendLink && isLink(t)) onSendLink(t);
    else run(k => sendText(k, t));
    setText(''); // the phone's keyboard stays up for the next text
  };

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
            <Text style={[styles.segText, mode === m && styles.segTextOn]} maxFontSizeMultiplier={1.4}>{label}</Text>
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

      {/* Kodi's search or keyboard box: type here instead of letter by letter */}
      <View style={styles.type}>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={type}
          placeholder="Kodi'ye yazı gönder (arama, klavye)"
          placeholderTextColor={c.muted}
          returnKeyType="send"
          submitBehavior="submit"
          autoCorrect={false}
          accessibilityLabel="Kodi'ye gönderilecek yazı"
          maxFontSizeMultiplier={1.4}
          style={styles.typeInput}
        />
        <Pressable onPress={type} accessibilityRole="button" accessibilityLabel={onSendLink && isLink(text) ? "Videoyu Kodi'de aç" : 'Yazıyı gönder'} style={styles.typeBtn}>
          <Ionicons name={onSendLink && isLink(text) ? 'play' : 'send'} size={20} color={c.led} />
        </Pressable>
        {typing ? (
          <Pressable onPress={() => Keyboard.dismiss()} accessibilityRole="button" accessibilityLabel="Klavyeyi kapat" style={styles.typeBtn}>
            <Ionicons name="chevron-down" size={22} color={c.muted} />
          </Pressable>
        ) : null}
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
  type: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.key, borderRadius: 12, paddingLeft: 14 },
  typeInput: { flex: 1, minHeight: 48, color: c.ink, fontSize: 16 },
  typeBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
