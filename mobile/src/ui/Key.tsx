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
  disabled?: boolean;
};

export function Key({ icon, label, onPress, size = 52, primary, onLongPress, hint, disabled }: Props) {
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
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => [
        styles.key,
        { width: size, height: size, borderRadius: size / 2 },
        primary && styles.primary,
        pressed && (primary ? styles.primaryPressed : styles.pressed),
        disabled && { opacity: 0.35 },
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
