import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { c } from '../theme';
import { tick } from './feedback';

type Props = { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; compact?: boolean; a11y?: string };

export function TrackButton({ icon, label, onPress, compact, a11y }: Props) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => [styles.track, compact && styles.trackCompact, pressed && { backgroundColor: c.keyHi }]}
    >
      <Ionicons name={icon} size={18} color={c.muted} />
      {label ? (
        <Text style={[styles.trackText, compact && { flex: 0 }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: c.key },
  trackCompact: { flex: 0, gap: 6, paddingHorizontal: 12 },
  trackText: { flex: 1, color: c.ink, fontSize: 14 },
});
