import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Found, SUBTITLE, describe, kindLabel, quality, shortUrl, subtitles } from '../finder/finds';
import { playFound } from '../finder/play';
import { Visit, applyRetention, clearHistory, useHistory } from '../history';
import type { KodiSettings } from '../kodi';
import { HISTORY_HOURS_DEFAULT, HISTORY_HOURS_KEY, HISTORY_KEEP, usePref } from '../prefs';
import { pruneVisits, searchVisits } from '../pure';
import { c } from '../theme';
import { Button, Card, ui } from './common';
import { tick } from './feedback';
import { Picker } from './Picker';
import { locale, t } from '../i18n';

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
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`;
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
  const [query, setQuery] = useState('');
  const [keep, setKeep] = usePref<string>(HISTORY_HOURS_KEY, HISTORY_HOURS_DEFAULT);
  const [picking, setPicking] = useState(false);
  const found = searchVisits(visits, query);

  const chooseKeep = (v: string) => {
    const apply = () => {
      setKeep(v);
      applyRetention(Number(v));
    };
    // A shorter time deletes for good: ask first when it would. (An event handler: the clock is fine here.)
    const lost = visits.length - pruneVisits(visits, Number(v), Date.now()).length;
    if (!lost) return apply();
    Alert.alert(t('hist_delete_title'), t('hist_delete_body', { n: lost }), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('clear'), style: 'destructive', onPress: apply },
    ]);
  };

  const askClear = () =>
    Alert.alert(t('hist_clear'), t('hist_clear_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('clear'), style: 'destructive', onPress: () => clearHistory() },
    ]);

  const retention = (
    <>
      <Pressable
        onPress={() => {
          tick();
          setPicking(true);
        }}
        accessibilityRole="button"
        style={({ pressed }) => [styles.keep, pressed && { backgroundColor: c.keyHi }]}
      >
        <Text style={[ui.help, { flex: 1 }]} maxFontSizeMultiplier={1.4}>
          {t('hist_keep')}
        </Text>
        <Text style={styles.keepValue} maxFontSizeMultiplier={1.4}>
          {HISTORY_KEEP.find(o => o.value === keep)?.label}
        </Text>
        <Ionicons name="chevron-down" size={16} color={c.muted} />
      </Pressable>
      {picking ? <Picker<string> title={t('hist_keep')} value={keep} options={HISTORY_KEEP} onPick={chooseKeep} onClose={() => setPicking(false)} /> : null}
    </>
  );

  const send = async (v: Visit, f: Found, queue = false) => {
    tick();
    try {
      await playFound(s, f, subtitles(v.items), v.title, queue);
      if (queue) onNote(t('queued_find', { what: describe(f) }));
      else onSent(t('opened_find', { what: describe(f) }));
    } catch (e: any) {
      onError(e.message);
    }
  };

  if (!visits.length) {
    return (
      <View style={styles.page}>
        <Card>
          <Text style={ui.help}>
            {keep === '0'
              ? t('hist_off')
              : t('hist_empty')}
          </Text>
        </Card>
        {retention}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={c.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('hist_search_ph')}
          placeholderTextColor={c.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel={t('hist_search')}
          maxFontSizeMultiplier={1.4}
          style={styles.searchInput}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel={t('hist_search_clear')} style={styles.icon}>
            <Ionicons name="close" size={20} color={c.muted} />
          </Pressable>
        ) : null}
      </View>
      {retention}
      {found.length ? null : <Text style={ui.help}>{t('hist_no_match')}</Text>}
      {found.map(v => {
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
                accessibilityLabel={t('hist_reopen')}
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
                accessibilityLabel={t('send_find', { what: `${kindLabel(f.kind)} ${describe(f)}` })}
                style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.keyHi }]}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.chips}>
                    <Text style={styles.badge} maxFontSizeMultiplier={1.4}>{kindLabel(f.kind)}</Text>
                    {quality(f) ? <Text style={styles.chip} maxFontSizeMultiplier={1.4}>{quality(f)}</Text> : null}
                  </View>
                  <Text style={styles.itemText} maxFontSizeMultiplier={1.6} numberOfLines={1} ellipsizeMode="head">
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
                  accessibilityLabel={t('queue_find', { what: describe(f) })}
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
        title={t('hist_clear')}
        onPress={() => {
          tick();
          askClear();
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.key, borderRadius: 12, paddingLeft: 14 },
  searchInput: { flex: 1, minHeight: 48, color: c.ink, fontSize: 16 },
  keep: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 12 },
  keepValue: { color: c.ink, fontSize: 14, fontWeight: '600' },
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
