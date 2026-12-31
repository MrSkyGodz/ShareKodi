import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { KodiSettings, KodiStatus, authHeaders, clearUpNext, playQueued, remote, removeQueued, seekTo, setAudio, setSubtitle } from '../kodi';
import { c } from '../theme';
import { Button } from './common';
import { clock, tick } from './feedback';
import { Key } from './Key';
import { langName, trackLabel } from './lang';
import { Option, Picker } from './Picker';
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
  const [menu, setMenu] = useState<'sub' | 'audio' | null>(null);
  const { width } = useWindowDimensions();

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
  const queued = !!status?.next.length; // the cover gives its room to the list of what comes next
  // A set height, not aspectRatio: after the queue empties the cover was left squeezed by the layout.
  const artHeight = queued ? 72 : Math.min(260, Math.round(((width - 40) * 9) / 16));
  return (
    <View style={[styles.wrap, queued && { gap: 12 }]}>
      <View style={[styles.art, { height: artHeight }]}>
        {showArt ? (
          <Image
            source={{ uri: p.art!, headers: authHeaders(s) }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setArtFailed(p.art)}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <Ionicons name="film-outline" size={queued ? 32 : 48} color={c.edge} />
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

      <View style={styles.tracks}>
        <TrackButton
          icon="text"
          label={`Altyazı: ${p.subtitle == null ? 'kapalı' : nameOf(p.subtitles, p.subtitle) || 'açık'}`}
          onPress={() => setMenu('sub')}
        />
        <TrackButton icon="musical-notes-outline" label={`Ses: ${nameOf(p.audios, p.audio) || '–'}`} onPress={() => setMenu('audio')} />
      </View>
      {menu === 'sub' ? (
        <Picker<number | 'off' | 'on'>
          title="Altyazı"
          value={p.subtitle ?? 'off'}
          options={[
            { value: 'off', label: 'Kapalı' },
            ...(p.subtitles.length
              ? p.subtitles.map((t, i): Option<number> => ({ value: t.index, ...trackLabel(t, i + 1) }))
              : // Kodi doesn't always list an external subtitle file: plain on still works
                [{ value: 'on' as const, label: 'Açık', detail: 'Kodi altyazı listesi vermedi' }]),
          ]}
          onPick={v => run(k => setSubtitle(k, v))}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu === 'audio' ? (
        <Picker<number | null>
          title="Ses"
          value={p.audio}
          options={p.audios.map((t, i) => ({ value: t.index, ...trackLabel(t, i + 1) }))}
          onPick={v => v != null && run(k => setAudio(k, v))}
          onClose={() => setMenu(null)}
        />
      ) : null}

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

      {status?.next.length ? (
        <View style={{ flex: 1, minHeight: 140, gap: 4 }}>
          <View style={styles.nextHead}>
            <Text style={[styles.sub, { flex: 1, fontWeight: '600' }]}>{`Sıradakiler (${status.next.length})`}</Text>
            <Pressable
              onPress={() => {
                tick();
                run(clearUpNext);
              }}
              hitSlop={8}
              accessibilityRole="button"
              style={styles.nextBtn}
            >
              <Text style={styles.clear}>Sırayı temizle</Text>
            </Pressable>
          </View>
          <ScrollView style={{ flex: 1 }}>
            {status.next.map(q => (
              <View key={q.position} style={styles.nextRow}>
                <Pressable
                  onPress={() => {
                    tick();
                    run(k => playQueued(k, q.position));
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${q.label} şimdi oynat`}
                  style={({ pressed }) => [styles.nextItem, pressed && { backgroundColor: c.keyHi }]}
                >
                  <Ionicons name="play-outline" size={18} color={c.led} />
                  <Text style={styles.nextText} numberOfLines={1}>
                    {q.label}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    tick();
                    run(k => removeQueued(k, q.position));
                  }}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`${q.label} sıradan çıkar`}
                  style={styles.nextBtn}
                >
                  <Ionicons name="close" size={20} color={c.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const nameOf = (tracks: { index: number; language: string; name: string }[], index: number | null) => {
  const t = tracks.find(x => x.index === index);
  return t ? langName(t.language) || t.name : '';
};

function TrackButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => [styles.track, pressed && { backgroundColor: c.keyHi }]}
    >
      <Ionicons name={icon} size={18} color={c.muted} />
      <Text style={styles.trackText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tracks: { flexDirection: 'row', gap: 10 },
  track: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: c.key },
  trackText: { flex: 1, color: c.ink, fontSize: 14 },
  wrap: { flex: 1, gap: 16, padding: 20, paddingBottom: 8 },
  art: {
    width: '100%',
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
  nextHead: { flexDirection: 'row', alignItems: 'center' },
  nextRow: { flexDirection: 'row', alignItems: 'center' },
  nextItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 8, borderRadius: 10 },
  nextText: { flex: 1, color: c.ink, fontSize: 15 },
  nextBtn: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  clear: { color: c.led, fontSize: 14, fontWeight: '600' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  emptyTitle: { color: c.ink, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: c.muted, fontSize: 15, lineHeight: 21, textAlign: 'center', marginBottom: 8 },
});
