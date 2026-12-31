import * as Clipboard from 'expo-clipboard';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { c } from '../theme';
import { Button, Card, Label, Note, NoteText, ui } from './common';
import { Key } from './Key';

type Props = { link: string; setLink: (v: string) => void; note: Note; onSend: () => void };

// Layout B's send tab. A link shared from another app also lands here.
export function SendTab({ link, setLink, note, onSend }: Props) {
  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) setLink(text.trim());
  };
  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Card>
        <Label>{"Kodi'ye gönder"}</Label>
        <View style={ui.row}>
          <TextInput
            style={[ui.input, { flex: 1 }]}
            value={link}
            onChangeText={setLink}
            placeholder="YouTube ya da video bağlantısı"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={onSend}
            accessibilityLabel="Bağlantı"
          />
          <Key icon="clipboard-outline" label="Panodan yapıştır" size={48} onPress={paste} />
        </View>
        <Button title="Kodi'de oynat" primary onPress={onSend} />
        <NoteText note={note} />
      </Card>
      <View style={{ paddingHorizontal: 4 }}>
        <NoteText
          note={{
            kind: 'idle',
            text:
              'Başka bir uygulamada (YouTube, Chrome…) Paylaş → ShareKodi seçersen bağlantı doğrudan Kodi\'ye gider. ' +
              'Şimdilik YouTube ve doğrudan video bağlantıları (.m3u8, .mp4) çalışıyor.',
          }}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 16 },
});
