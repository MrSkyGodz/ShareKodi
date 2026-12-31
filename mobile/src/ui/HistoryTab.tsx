import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Found, SUBTITLE, describe, quality, shortUrl, subtitles } from '../finder/finds';
import { playFound } from '../finder/play';
import { Visit, clearHistory, useHistory } from '../history';
import type { KodiSettings } from '../kodi';
import { c } from '../theme';
import { Button, Card, ui } from './common';
import { tick } from './feedback';

type Props = {
  s: KodiSettings;
  onOpen: (page: string) => void; // opens the page (or sends the link) again
  onSent: (text: string) => void;
  onError: (text: string) => void;
  onNote: (text: string) => void; // a short message, the tab stays
};

function when(at: number) {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} ${time}`;
}

function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// Past visits with what they found, newest first; a find goes to Kodi again with one tap.
export function HistoryTab({ s, onOpen, onSent, onError, onNote }: Props) {
  const visits = useHistory();

  const send = async (v: Visit, f: Found, queue = false) => {
    tick();
    try {
      await playFound(s, f, subtitles(v.items), v.title, queue);
      if (queue) onNote(`Sıraya eklendi: ${describe(f)}`);
      else onSent(`Kodi'de açıldı: ${describe(f)}`);
    } catch (e: any) {
      onError(e.message);
    }
  };

  if (!visits.length) {
    return (
      <View style={styles.page}>
        <Card>
          <Text style={ui.help}>{'Henüz geçmiş yok. Gönderdiğin bağlantılar ve sayfalarda bulunan videolar burada görünür; yalnızca bu telefonda tutulur.'}</Text>
        </Card>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardDismissMode="on-drag">
      {visits.map(v => {
        const videos = v.items.filter(f => f.kind !== SUBTITLE);
        return (
          <Card key={v.id} gap={8}>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={2}>
                  {v.title || host(v.page)}
                </Text>
                <Text style={ui.help}>{`${when(v.at)} · ${host(v.page)}`}</Text>
              </View>
              <Pressable
                onPress={() => {
                  tick();
                  onOpen(v.page);
                }}
                accessibilityRole="button"
                accessibilityLabel="Tekrar aç"
                style={({ pressed }) => [styles.icon, pressed && { backgroundColor: c.keyHi }]}
              >
                <Ionicons name="refresh" size={22} color={c.led} />
              </Pressable>
            </View>
            {videos.map(f => (
              <Pressable
                key={f.kind + f.url}
                onPress={() => send(v, f)}
                accessibilityRole="button"
                accessibilityLabel={`${f.kind} ${describe(f)} Kodi'ye gönder`}
                style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.keyHi }]}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.chips}>
                    <Text style={styles.badge}>{f.kind}</Text>
                    {quality(f) ? <Text style={styles.chip}>{quality(f)}</Text> : null}
                  </View>
                  <Text style={styles.itemText} numberOfLines={1} ellipsizeMode="head">
                    {shortUrl(f.url)}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    tick();
                    send(v, f, true);
                  }}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`${describe(f)} sıraya ekle`}
                  style={({ pressed }) => [styles.queue, pressed && { backgroundColor: c.keyHi }]}
                >
                  <Ionicons name="list-outline" size={20} color={c.led} />
                </Pressable>
                <Ionicons name="paper-plane-outline" size={20} color={c.led} />
              </Pressable>
            ))}
          </Card>
        );
      })}
      <Button
        title="Geçmişi temizle"
        onPress={() => {
          tick();
          clearHistory();
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, paddingBottom: 32 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: c.ink, fontSize: 16, fontWeight: '700' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  queue: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: c.body },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { color: c.ledInk, backgroundColor: c.led, fontSize: 12, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  chip: { color: c.muted, fontSize: 12 },
  itemText: { color: c.ink, fontSize: 14 },
});
