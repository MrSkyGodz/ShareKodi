import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { lastBrowsed, removeFavorite, saveFavorite, useFavorites } from '../favorites';
import { pageUrl } from '../kodi';
import { c } from '../theme';
import { Button, Card, Label, NONE, Note, NoteText, ui } from './common';
import { tick } from './feedback';
import { Key } from './Key';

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
    if (!url) return setFavNote({ kind: 'err', text: 'Önce kutuya http:// ya da https:// ile başlayan bir adres yazın.' });
    saveFavorite(url);
    setFavNote({ kind: 'ok', text: `${names(url).name} favorilere eklendi.` });
  };
  const askRemove = (url: string) => {
    tick();
    Alert.alert('Favoriden çıkar', `${url} silinsin mi?`, [
      { text: 'İptal', style: 'cancel' },
      {
        text: 'Sil',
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
        <Label>{"Kodi'ye gönder"}</Label>
        <View style={ui.row}>
          <TextInput
            style={[ui.input, { flex: 1 }]}
            value={link}
            onChangeText={setLink}
            placeholder="Video ya da sayfa bağlantısı"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={send}
            accessibilityLabel="Bağlantı"
          />
          <Key icon="clipboard-outline" label="Panodan yapıştır" size={48} onPress={paste} />
        </View>
        <Button title="Kodi'de oynat" primary onPress={send} />
        <NoteText note={note} />
      </Card>
      <Card gap={8}>
        <Label>Favori siteler</Label>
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
              accessibilityLabel={`${name} ${path} sitesini aç`}
              accessibilityHint="Silmek için basılı tutun"
              accessibilityActions={[{ name: 'delete', label: 'Favoriden çıkar' }]}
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
          {favorites.length ? 'Açmak için dokun, silmek için basılı tut.' : 'Tarayıcıdaki yıldızla ya da aşağıdaki düğmeyle site ekleyin.'}
        </Text>
        <Button title="Favorilere ekle" onPress={addFavorite} />
        <NoteText note={favNote} />
      </Card>
      <View style={{ paddingHorizontal: 4 }}>
        <NoteText
          note={{
            kind: 'idle',
            text:
              'Başka bir uygulamada (YouTube, Chrome…) Paylaş → ShareKodi seçersen bağlantı doğrudan Kodi\'ye gider. ' +
              'YouTube ve doğrudan video bağlantıları hemen gider; başka sayfalarda video önce arka planda aranır, bulunamazsa sayfa açılır.',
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
