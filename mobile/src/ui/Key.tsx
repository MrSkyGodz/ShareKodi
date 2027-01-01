import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet } from 'react-native';
import { c } from '../theme';
import { bump, tick } from './feedback';

type Props = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  size?: number;
  primary?: boolean;
  onLongPress?: () => void;
  hint?: string;
};

export function Key({ icon, label, onPress, size = 52, primary, onLongPress, hint }: Props) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      onLongPress={
        onLongPress &&
        (() => {
          bump();
          onLongPress();
        })
      }
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityRole="button"
      hitSlop={6}
      style={({ pressed }) => [
        styles.key,
        { width: size, height: size, borderRadius: size / 2 },
        primary && styles.primary,
        pressed && (primary ? styles.primaryPressed : styles.pressed),
      ]}
    >
      <Ionicons name={icon} size={Math.round(size * 0.44)} color={primary ? c.ledInk : c.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  key: { backgroundColor: c.key, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: c.keyHi },
  primary: { backgroundColor: c.led },
  primaryPressed: { backgroundColor: c.ledHi },
});
