import { Pressable, StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';

export type Note = { kind: 'idle' | 'ok' | 'err'; text: string };
export const NONE: Note = { kind: 'idle', text: '' };

export function NoteText({ note }: { note: Note }) {
  if (!note.text) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[ui.note, note.kind === 'err' && { color: c.bad }, note.kind === 'ok' && { color: c.good }]}>
      {note.text}
    </Text>
  );
}

export function Button({ title, onPress, primary, flex }: { title: string; onPress: () => void; primary?: boolean; flex?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        primary ? ui.primary : ui.secondary,
        flex && { flex: 1 },
        pressed && { backgroundColor: primary ? c.ledHi : c.keyHi },
      ]}
    >
      <Text style={primary ? ui.primaryText : ui.secondaryText} maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
    </Pressable>
  );
}

export function Label({ children }: { children: string }) {
  return <Text style={ui.label}>{children}</Text>;
}

export function Card({ children, gap = 12 }: { children: React.ReactNode; gap?: number }) {
  return <View style={[ui.card, { gap }]}>{children}</View>;
}

export const ui = StyleSheet.create({
  card: { backgroundColor: c.key, borderRadius: 16, padding: 16 },
  label: { color: c.muted, fontSize: 13, fontWeight: '600' },
  input: {
    backgroundColor: c.body,
    color: c.ink,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.edge,
  },
  primary: { backgroundColor: c.led, borderRadius: 12, minHeight: 48, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: c.ledInk, fontSize: 16, fontWeight: '700' },
  secondary: {
    backgroundColor: c.body,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.edge,
  },
  secondaryText: { color: c.ink, fontSize: 15, fontWeight: '600' },
  note: { color: c.muted, fontSize: 14, lineHeight: 20 },
  help: { color: c.muted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
