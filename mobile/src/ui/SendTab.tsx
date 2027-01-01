import * as Clipboard from 'expo-clipboard';
import { Keyboard, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { c } from '../theme';
import { Button, Card, Label, Note, NoteText, ui } from './common';
import { Key } from './Key';

type Props = { link: string; setLink: (v: string) => void; note: Note; onSend: () => void };

// Layout B's send tab. A link shared from another app also lands here.
export function SendTab({ link, setLink, note, onSend }: Props) {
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
});
