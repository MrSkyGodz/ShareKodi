import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { c } from '../theme';
import { Button, Card, ui } from './common';
import { t } from '../i18n';

// noKodi: none saved yet, so the only way on is adding one
type Props = { message: string; onRetry: () => Promise<unknown>; onSettings: () => void; noKodi?: boolean };

// Shown instead of the controls while Kodi doesn't answer.
// message: what the last poll failed with (a wrong password is not a network problem).
export function Offline({ message, onRetry, onSettings, noKodi }: Props) {
  const [trying, setTrying] = useState(false);
  const retry = () => {
    setTrying(true);
    onRetry().finally(() => setTrying(false));
  };
  return (
    <View style={styles.page}>
      <Card>
        <View style={ui.row}>
          <Ionicons name={noKodi ? 'tv-outline' : 'cloud-offline-outline'} size={26} color={noKodi ? c.muted : c.bad} />
          <Text style={styles.title}>{t(noKodi ? 'no_kodi_title' : 'offline_title')}</Text>
        </View>
        <Text style={ui.note}>{message}</Text>
        {noKodi ? (
          <Button title={t('kodi_add_first')} primary onPress={onSettings} />
        ) : (
          <>
            <Text style={ui.note}>{t('offline_checks')}</Text>
            <Button title={t(trying ? 'retrying' : 'retry')} primary onPress={retry} />
            <Button title={t('settings_open')} onPress={onSettings} />
          </>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20 },
  title: { color: c.ink, fontSize: 17, fontWeight: '700', flex: 1 },
});
