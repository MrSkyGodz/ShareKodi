import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { c } from '../theme';
import { tick } from './feedback';
import { t } from '../i18n';

// icon: a row that does something rather than choosing a value (shown first, no check mark)
export type Option<T> = { value: T; label: string; detail?: string; icon?: keyof typeof Ionicons.glyphMap };

// A list to pick one from, rising from the bottom of the screen.
export function Picker<T>({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: Option<T>[];
  value: T;
  onPick: (v: T) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('close')} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.head}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('close')} style={styles.close}>
            <Ionicons name="close" size={24} color={c.muted} />
          </Pressable>
        </View>
        <ScrollView>
          {options.map((o, i) => {
            const on = o.value === value;
            return (
              <Pressable
                key={i}
                onPress={() => {
                  tick();
                  onPick(o.value);
                  onClose();
                }}
                accessibilityRole={o.icon ? 'button' : 'radio'}
                accessibilityState={o.icon ? undefined : { selected: on }}
                style={({ pressed }) => [styles.row, o.icon && styles.action, pressed && { backgroundColor: c.keyHi }]}
              >
                {o.icon ? <Ionicons name={o.icon} size={22} color={c.led} style={styles.icon} /> : null}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.label, on && { color: c.led }]}>{o.label}</Text>
                  {o.detail ? <Text style={styles.detail}>{o.detail}</Text> : null}
                </View>
                {on ? <Ionicons name="checkmark" size={22} color={c.led} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  action: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line, marginTop: 4 },
  icon: { marginRight: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '70%', backgroundColor: c.key, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8 },
  title: { flex: 1, color: c.ink, fontSize: 18, fontWeight: '700' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 20, paddingVertical: 8, gap: 12 },
  label: { color: c.ink, fontSize: 16 },
  detail: { color: c.muted, fontSize: 13, marginTop: 2 },
});
