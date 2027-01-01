import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { Button, Card, ui } from './common';

type Props = { message: string; onRetry: () => Promise<unknown>; onSettings: () => void };

// Shown instead of the controls while Kodi doesn't answer.
// message: what the last poll failed with (a wrong password is not a network problem).
export function Offline({ message, onRetry, onSettings }: Props) {
  const [trying, setTrying] = useState(false);
  const retry = () => {
    setTrying(true);
    onRetry().finally(() => setTrying(false));
  };
  return (
    <View style={styles.page}>
      <Card>
        <View style={ui.row}>
          <Ionicons name="cloud-offline-outline" size={26} color={c.bad} />
          <Text style={styles.title}>{"Kodi'ye bağlanılamıyor"}</Text>
        </View>
        <Text style={ui.note}>{message}</Text>
        <Text style={ui.note}>
          {'• Kodi açık mı?\n• Telefon ve Kodi aynı Wi-Fi ağında mı?\n• Kodi\'de "HTTP üzerinden uzaktan kontrole izin ver" açık mı?'}
        </Text>
        <Button title={trying ? 'Deneniyor…' : 'Tekrar dene'} primary onPress={retry} />
        <Button title="Ayarları aç" onPress={onSettings} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20 },
  title: { color: c.ink, fontSize: 17, fontWeight: '700', flex: 1 },
});
