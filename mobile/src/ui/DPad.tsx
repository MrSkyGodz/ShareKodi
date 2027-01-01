import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { tick } from './feedback';
import type { Dir } from './TouchPad';
import { t } from '../i18n';

const SIZE = 236;
const ARM = 72;
const OK = 92;
const MID = (SIZE - ARM) / 2;

// One round pad like a TV remote's: four arrows around a central OK.
export function DPad({ onMove, onSelect }: { onMove: (d: Dir) => void; onSelect: () => void }) {
  // Where less room is left (the keyboard is up), the ring shrinks to fit.
  const [scale, setScale] = useState(1);
  const arrow = (d: Dir, icon: keyof typeof Ionicons.glyphMap, label: string, pos: object) => (
    <Pressable
      onPress={() => {
        tick();
        onMove(d);
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.arm, pos, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={30} color={c.ink} />
    </Pressable>
  );
  return (
    <View style={styles.wrap} onLayout={e => setScale(Math.min(1, e.nativeEvent.layout.height / SIZE))}>
      <View style={[styles.ring, scale < 1 && { transform: [{ scale }] }]}>
        {arrow('up', 'chevron-up', t('up'), { top: 4, left: MID })}
        {arrow('down', 'chevron-down', t('down'), { bottom: 4, left: MID })}
        {arrow('left', 'chevron-back', t('left'), { left: 4, top: MID })}
        {arrow('right', 'chevron-forward', t('right'), { right: 4, top: MID })}
        <Pressable
          onPress={() => {
            tick();
            onSelect();
          }}
          accessibilityRole="button"
          accessibilityLabel={t('ok')}
          style={({ pressed }) => [styles.ok, pressed && styles.okPressed]}
        >
          <Text style={styles.okText} maxFontSizeMultiplier={1.3}>OK</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, minHeight: 110, alignItems: 'center', justifyContent: 'center' },
  ring: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: c.key },
  arm: { position: 'absolute', width: ARM, height: ARM, borderRadius: ARM / 2, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: c.keyHi },
  ok: {
    position: 'absolute',
    left: (SIZE - OK) / 2,
    top: (SIZE - OK) / 2,
    width: OK,
    height: OK,
    borderRadius: OK / 2,
    backgroundColor: c.led,
    alignItems: 'center',
    justifyContent: 'center',
  },
  okPressed: { backgroundColor: c.ledHi },
  okText: { color: c.ledInk, fontSize: 20, fontWeight: '800' },
});
