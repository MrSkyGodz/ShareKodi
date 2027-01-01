import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { Button, Card, ui } from './common';
import { t } from '../i18n';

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
          <Text style={styles.title}>{t('offline_title')}</Text>
        </View>
        <Text style={ui.note}>{message}</Text>
        <Text style={ui.note}>
          {t('offline_checks')}
        </Text>
        <Button title={t(trying ? 'retrying' : 'retry')} primary onPress={retry} />
        <Button title={t('settings_open')} onPress={onSettings} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20 },
  title: { color: c.ink, fontSize: 17, fontWeight: '700', flex: 1 },
});
