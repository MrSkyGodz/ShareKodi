import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { bump, tick } from './feedback';

export type Dir = 'up' | 'down' | 'left' | 'right';

const STEP = 28; // px of travel per move
const TAP_MS = 350;
const HOLD_MS = 450; // swipe, then keep the finger down: the move repeats
const REPEAT_MS = 180;
const ARROW: Record<Dir, string> = { up: '↑', down: '↓', left: '←', right: '→' };

type Gesture = { x: number; y: number; t: number; moved: boolean; dir: Dir | null; timer: ReturnType<typeof setTimeout> | null };

// Swipe to move, tap for OK, swipe and hold to keep moving. Meant to be used while looking at the TV.
export function TouchPad({ onMove, onSelect }: { onMove: (d: Dir) => void; onSelect: () => void }) {
  const fns = useRef({ onMove, onSelect });
  useEffect(() => {
    fns.current = { onMove, onSelect };
  });
  const [shown, setShown] = useState<Dir | null>(null);
  const [fade] = useState(() => new Animated.Value(0));
  const g = useRef<Gesture>({ x: 0, y: 0, t: 0, moved: false, dir: null, timer: null });

  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        Object.assign(g.current, { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, t: Date.now(), moved: false });
      },
      onPanResponderMove: e => {
        const { pageX, pageY } = e.nativeEvent;
        const dx = pageX - g.current.x;
        const dy = pageY - g.current.y;
        if (Math.hypot(dx, dy) < STEP) return;
        const d: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        g.current.x = pageX;
        g.current.y = pageY;
        g.current.moved = true;
        if (d === g.current.dir) return; // same direction: the hold timer keeps repeating it
        stopRepeat();
        g.current.dir = d;
        move(d);
        g.current.timer = setTimeout(() => {
          g.current.timer = setInterval(() => move(d), REPEAT_MS);
        }, HOLD_MS);
      },
      onPanResponderRelease: () => {
        if (!g.current.moved && Date.now() - g.current.t < TAP_MS) {
          tick();
          fns.current.onSelect();
        }
        stopRepeat();
      },
      onPanResponderTerminate: () => stopRepeat(),
    }),
  );

  function stopRepeat() {
    if (g.current.timer) {
      clearTimeout(g.current.timer);
      clearInterval(g.current.timer);
    }
    g.current.timer = null;
    g.current.dir = null;
  }
  function move(d: Dir) {
    bump();
    setShown(d);
    fade.setValue(1);
    Animated.timing(fade, { toValue: 0, duration: 260, useNativeDriver: true }).start();
    fns.current.onMove(d);
  }

  useEffect(() => () => stopRepeat(), []);

  return (
    <View
      style={styles.pad}
      accessible
      accessibilityLabel="Dokunmatik panel: kaydır yön, dokun tamam"
      accessibilityHint="Ekran okuyucuyla Tuşlar modunu kullanın"
      {...pan.panHandlers}
    >
      <Text style={styles.hint} pointerEvents="none" maxFontSizeMultiplier={1.3}>
        {'Kaydır: yön\nDokun: OK\nKaydır ve tut: devam et'}
      </Text>
      <Animated.Text pointerEvents="none" allowFontScaling={false} style={[styles.arrow, { opacity: fade }]}>
        {shown ? ARROW[shown] : ''}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: {
    flex: 1,
    minHeight: 110, // room left with the keyboard up
    borderRadius: 24,
    backgroundColor: '#1a1c1f',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.edge,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  hint: { color: '#6c7077', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  arrow: { position: 'absolute', color: c.led, fontSize: 56, fontWeight: '300' },
});
