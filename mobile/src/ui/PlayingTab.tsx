import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { KodiSettings, KodiStatus, authHeaders, remote, seekTo } from '../kodi';
import { c } from '../theme';
import { Button } from './common';
import { clock, tick } from './feedback';
import { Key } from './Key';
import { Slider } from './Slider';

type Props = {
  s: KodiSettings;
  status: KodiStatus | null;
  run: (fn: (s: KodiSettings) => Promise<unknown>) => void;
  goSend: () => void;
};

// Layout B's first tab: what is playing, big, with a draggable timeline and volume.
export function PlayingTab({ s, status, run, goSend }: Props) {
  const p = status?.playing ?? null;
  const [artFailed, setArtFailed] = useState<string | null>(null);

  if (!p) {
    return (
      <View style={styles.empty}>
        <Ionicons name="tv-outline" size={56} color={c.edge} />
        <Text style={styles.emptyTitle}>{"Kodi'de şu an bir şey oynamıyor"}</Text>
        <Text style={styles.emptyText}>{'Bir bağlantı gönder ya da başka bir uygulamada Paylaş → ShareKodi seç.'}</Text>
        <Button title="Bağlantı gönder" primary onPress={goSend} />
      </View>
    );
  }

  const live = !p.total;
  const showArt = p.art && artFailed !== p.art;
  return (
    <View style={styles.wrap}>
      <View style={styles.art}>
        {showArt ? (
          <Image
            source={{ uri: p.art!, headers: authHeaders(s) }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setArtFailed(p.art)}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <Ionicons name="film-outline" size={48} color={c.edge} />
        )}
      </View>

      <View style={{ gap: 2 }}>
        <Text style={styles.title} numberOfLines={2}>
          {p.title || 'Adsız'}
        </Text>
        <Text style={styles.sub}>{p.paused ? 'Duraklatıldı' : 'Oynatılıyor'}</Text>
      </View>

      <View>
        <Slider
          big
          value={p.time}
          max={p.total}
          disabled={live}
          label="Video konumu"
          format={clock}
          step={10}
          onCommit={v => run(k => seekTo(k, v))}
        />
        <View style={styles.times}>
          <Text style={styles.time}>{clock(p.time)}</Text>
          <Text style={styles.time}>{live ? 'canlı yayın' : `-${clock(p.total - p.time)}`}</Text>
        </View>
      </View>

      <View style={styles.transport}>
        <Key icon="stop" label="Durdur" size={48} onPress={() => run(remote.stop)} />
        <Key icon="play-back" label="30 saniye geri" size={56} onPress={() => run(remote.back30)} />
        <Key icon={p.paused ? 'play' : 'pause'} label={p.paused ? 'Oynat' : 'Duraklat'} size={76} primary onPress={() => run(remote.playPause)} />
        <Key icon="play-forward" label="30 saniye ileri" size={56} onPress={() => run(remote.fwd30)} />
        <Key icon="information-circle-outline" label="Bilgi" size={48} onPress={() => run(remote.info)} />
      </View>

      <View style={styles.volume}>
        <Pressable
          onPress={() => {
            tick();
            run(remote.mute);
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={status?.muted ? 'Sesi aç' : 'Sessize al'}
          style={styles.mute}
        >
          <Ionicons name={status?.muted ? 'volume-mute' : 'volume-medium'} size={24} color={status?.muted ? c.bad : c.muted} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Slider
            value={status?.volume ?? 0}
            max={100}
            label="Ses"
            format={v => String(Math.round(v))}
            step={5}
            color={c.ink}
            onCommit={v => run(k => remote.setVolume(k, v))}
          />
        </View>
        <Text style={[styles.time, { width: 30, textAlign: 'right' }]}>{Math.round(status?.volume ?? 0)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 16, padding: 20, paddingBottom: 8 },
  art: {
    width: '100%',
    aspectRatio: 16 / 9,
    maxHeight: 260,
    borderRadius: 16,
    backgroundColor: c.key,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: c.ink, fontSize: 22, fontWeight: '700', letterSpacing: -0.3 },
  sub: { color: c.muted, fontSize: 14 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4, paddingHorizontal: 16 },
  time: { color: c.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mute: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  emptyTitle: { color: c.ink, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: c.muted, fontSize: 15, lineHeight: 21, textAlign: 'center', marginBottom: 8 },
});
