import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { lastBrowsed, removeFavorite, saveFavorite, useFavorites } from '../favorites';
import { pageUrl } from '../kodi';
import { c } from '../theme';
import { Button, Card, Label, NONE, Note, NoteText, ui } from './common';
import { tick } from './feedback';
import { Key } from './Key';
import { t } from '../i18n';

type Props = {
  link: string;
  setLink: (v: string) => void;
  note: Note;
  onSend: () => void;
  onOpenPage: (url: string) => void; // in the in-app browser
};

// A favourite is named by its site; the rest of the address tells two of one site apart.
function names(url: string) {
  try {
    const u = new URL(url);
    return { name: u.hostname.replace(/^www\./, ''), path: (u.pathname + u.search).replace(/^\/$/, '') };
  } catch {
    return { name: url, path: '' };
  }
}

// Layout B's send tab. A link shared from another app also lands here.
export function SendTab({ link, setLink, note, onSend, onOpenPage }: Props) {
  const favorites = useFavorites();
  const [favNote, setFavNote] = useState<Note>(NONE);
  // the address in the box, or else the page last open in the browser
  const addFavorite = () => {
    const url = link.trim() ? pageUrl(link) : lastBrowsed();
    if (!url) return setFavNote({ kind: 'err', text: t('fav_need_url') });
    saveFavorite(url);
    setFavNote({ kind: 'ok', text: t('fav_saved', { name: names(url).name }) });
  };
  const askRemove = (url: string) => {
    tick();
    Alert.alert(t('fav_remove'), t('fav_remove_confirm', { url }), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('remove'),
        style: 'destructive',
        onPress: () => {
          setFavNote(NONE);
          removeFavorite(url);
        },
      },
    ]);
  };
  // The keyboard would cover the browser that may open for the link, and its list of videos.
  const send = () => {
    Keyboard.dismiss();
    onSend();
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) setLink(text.trim());
  };
  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      <Card>
        <Label>{t('send_to_kodi')}</Label>
        <View style={ui.row}>
          <TextInput
            style={[ui.input, { flex: 1 }]}
            value={link}
            onChangeText={setLink}
            placeholder={t('link_ph')}
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={send}
            accessibilityLabel={t('link_label')}
          />
          <Key icon="clipboard-outline" label={t('paste')} size={48} onPress={paste} />
        </View>
        <Button title={t('play_on_kodi')} primary onPress={send} />
        <NoteText note={note} />
      </Card>
      <Card gap={8}>
        <Label>{t('fav_title')}</Label>
        {favorites.map(url => {
          const { name, path } = names(url);
          return (
            <Pressable
              key={url}
              onPress={() => {
                tick();
                Keyboard.dismiss();
                onOpenPage(url);
              }}
              onLongPress={() => askRemove(url)}
              accessibilityRole="button"
              accessibilityLabel={t('fav_open', { name, path })}
              accessibilityHint={t('fav_hold_hint')}
              accessibilityActions={[{ name: 'delete', label: t('fav_remove') }]}
              onAccessibilityAction={() => askRemove(url)}
              style={({ pressed }) => [styles.favorite, pressed && { backgroundColor: c.keyHi }]}
            >
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              {path ? (
                <Text style={ui.help} numberOfLines={1}>
                  {path}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        <Text style={ui.help}>
          {t(favorites.length ? 'fav_help' : 'fav_empty')}
        </Text>
        <Button title={t('fav_add')} onPress={addFavorite} />
        <NoteText note={favNote} />
      </Card>
      <View style={{ paddingHorizontal: 4 }}>
        <NoteText
          note={{
            kind: 'idle',
            text: t('share_help'),
          }}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 16 },
  favorite: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: c.body },
  name: { color: c.ink, fontSize: 15, fontWeight: '600' },
});
