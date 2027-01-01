import { useEffect, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { bump } from './feedback';

type Props = {
  value: number;
  max: number;
  onCommit: (v: number) => void; // once, when the finger lets go
  label: string;
  format: (v: number) => string;
  step: number; // for screen readers' increment / decrement
  disabled?: boolean;
  big?: boolean;
  color?: string;
};

// A bar you drag: the thumb follows the finger, a bubble shows the target, and one command
// goes to Kodi on release. Until Kodi's reported value catches up, the target stays on screen
// so a status poll that was already in flight does not snap the thumb back.
export function Slider({ value, max, onCommit, label, format, step, disabled, big, color = c.led }: Props) {
  const [drag, setDrag] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const width = useRef(1);
  const left = useRef(0);
  const live = useRef({ max, onCommit, disabled });
  useEffect(() => {
    live.current = { max, onCommit, disabled };
  });

  useEffect(() => () => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
  }, []);

  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !live.current.disabled,
      onMoveShouldSetPanResponder: () => !live.current.disabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        left.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        bump();
        setDrag(at(e.nativeEvent.pageX));
      },
      onPanResponderMove: (_, g) => setDrag(at(g.moveX)),
      onPanResponderRelease: (_, g) => {
        const v = at(g.moveX || g.x0);
        setDrag(null);
        hold(v);
        bump();
        live.current.onCommit(v);
      },
      onPanResponderTerminate: () => setDrag(null),
    }),
  );

  // Shows the chosen value until Kodi's reported value catches up, at most a few seconds.
  function hold(v: number) {
    setTarget(v);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => setTarget(null), 4000);
  }

  function at(pageX: number) {
    return Math.min(1, Math.max(0, (pageX - left.current) / width.current)) * live.current.max;
  }

  // Drop the held target once Kodi reports a value near it (or after a few seconds).
  const shown = drag ?? (target != null && Math.abs(value - target) > step / 2 ? target : value);
  const pct = max > 0 ? Math.min(100, (shown / max) * 100) : 0;
  const h = big ? 8 : 6;
  const thumb = big ? 24 : 20;

  return (
    <View
      style={[styles.box, { opacity: disabled ? 0.45 : 1 }]}
      onLayout={e => (width.current = Math.max(1, e.nativeEvent.layout.width))}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: Math.round(max), now: Math.round(shown), text: format(shown) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => {
        if (disabled) return;
        const v = Math.min(max, Math.max(0, value + (e.nativeEvent.actionName === 'increment' ? step : -step)));
        hold(v);
        onCommit(v);
      }}
      {...pan.panHandlers}
    >
      <View pointerEvents="none" style={[styles.track, { height: h, borderRadius: h / 2 }]}>
        <View style={{ width: `${pct}%`, height: h, borderRadius: h / 2, backgroundColor: color }} />
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.thumb,
          { width: thumb, height: thumb, borderRadius: thumb / 2, marginLeft: -thumb / 2, left: `${pct}%`, backgroundColor: color },
          drag != null && { transform: [{ scale: 1.25 }] },
        ]}
      />
      {drag != null ? (
        <View pointerEvents="none" style={[styles.bubble, { left: `${pct}%` }]}>
          <Text style={styles.bubbleText} maxFontSizeMultiplier={1.3}>
            {format(drag)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The side margin keeps the ends of the bar out of Android's edge "back" swipe zone.
  box: { height: 44, justifyContent: 'center', marginHorizontal: 16 },
  track: { backgroundColor: c.line, overflow: 'hidden' },
  thumb: { position: 'absolute' },
  bubble: { position: 'absolute', bottom: 40, width: 64, marginLeft: -32, backgroundColor: c.led, borderRadius: 6, paddingVertical: 3 },
  bubbleText: { color: c.ledInk, fontSize: 13, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'] },
});
