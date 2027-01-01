import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { KodiSettings, KodiStatus, authHeaders, clearUpNext, playQueued, remote, removeQueued, seekTo, sendSubtitleFile, setAudio, setSubtitle } from '../kodi';
import { chosenSpeed, currentSpeed, keepSpeed, playingLink, setPlaybackSpeed } from '../playerActions';
import type { SavedKodi } from '../lists';
import { chosenSleep } from '../sleep';
import { c } from '../theme';
import { Button } from './common';
import { clock, tick } from './feedback';
import { Key } from './Key';
import { langName, trackLabel } from './lang';
import { Option, Picker } from './Picker';
import { SleepButton } from './SleepButton';
import { Slider } from './Slider';
import { TrackButton } from './TrackButton';
import { t } from '../i18n';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

type Props = {
  s: SavedKodi;
  status: KodiStatus | null;
  run: (fn: (s: KodiSettings) => Promise<unknown>) => void;
  goSend: () => void;
  onError: (text: string) => void;
};

// Layout B's first tab: what is playing, big, with a draggable timeline and volume.
export function PlayingTab({ s, status, run, goSend, onError }: Props) {
  const p = status?.playing ?? null;
  const [artFailed, setArtFailed] = useState<string | null>(null);
  const [menu, setMenu] = useState<'sub' | 'audio' | 'speed' | null>(null);
  // The picker sheet closes first: iOS won't open the file picker over a closing sheet. The modules
  // load only here: an older Android build without them still starts.
  const pickSubtitleFile = () =>
    setTimeout(async () => {
      const [DocumentPicker, { File }] = await Promise.all([import('expo-document-picker'), import('expo-file-system')]);
      const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      const file = r.canceled ? null : r.assets[0];
      if (!file) return;
      onError(t('sub_sending'));
      run(async k => {
        await sendSubtitleFile(k, file.name, await new File(file.uri).base64());
        onError(t('sub_sent', { name: file.name }));
      });
    }, 400);
  // Both are remembered for the item they were read or chosen for.
  const item = status?.playing ? `${status.playing.title}|${status.playing.total}` : '';
  const [speed, setSpeed] = useState(chosenSpeed);
  const [link, setLink] = useState({ item: '', url: '' });
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!item) return;
    let on = true;
    playingLink(s).then(
      url => on && setLink({ item, url }),
      () => {},
    );
    return () => {
      on = false;
    };
  }, [s, item]);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(''), 2500);
    return () => clearTimeout(id);
  }, [copied]);
  const { width } = useWindowDimensions();

  if (!p) {
    return (
      <View style={styles.empty}>
        <Ionicons name="tv-outline" size={56} color={c.edge} />
        <Text style={styles.emptyTitle}>{t('idle_title')}</Text>
        <Text style={styles.emptyText}>{t('idle_body')}</Text>
        <Button title={t('send_link')} primary onPress={goSend} />
        {/* a running sleep timer can still be turned off */}
        {chosenSleep(s.id) ? <SleepButton key={s.id} s={s} remaining={0} onError={onError} /> : null}
      </View>
    );
  }

  const live = !p.total;
  const rate = speed.item === item ? speed.value : 1;
  const url = link.item === item ? link.url : '';
  const openSpeed = () => {
    setMenu('speed');
    // Kodi reports fast forward (2x by SetSpeed) as its speed; a tempo is only what was chosen here.
    currentSpeed(s).then(
      v => v > 1 && setSpeed(keepSpeed({ item, value: v })),
      () => {},
    );
  };
  const askClear = () =>
    Alert.alert(t('queue_clear'), t('queue_clear_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('clear'), style: 'destructive', onPress: () => run(clearUpNext) },
    ]);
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

      <View style={styles.titleRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={1.4}>
            {p.title || t('untitled')}
          </Text>
          <Text style={styles.sub} maxFontSizeMultiplier={1.4} accessibilityLiveRegion="polite">
            {t(copied === item ? 'link_copied' : p.paused ? 'paused' : 'now_playing')}
          </Text>
        </View>
        {url ? (
          <Pressable
            onPress={() => {
              tick();
              Clipboard.setStringAsync(url).then(
                () => setCopied(item),
                () => {},
              );
            }}
            accessibilityRole="button"
            accessibilityLabel={t('link_copy')}
            style={({ pressed }) => [styles.nextBtn, pressed && { backgroundColor: c.keyHi }]}
          >
            <Ionicons name="copy-outline" size={22} color={c.led} />
          </Pressable>
        ) : null}
      </View>

      <View>
        <Slider
          big
          value={p.time}
          max={p.total}
          disabled={live}
          label={t('seek_label')}
          format={clock}
          step={10}
          onCommit={v => run(k => seekTo(k, v))}
        />
        <View style={styles.times}>
          <Text style={styles.time} maxFontSizeMultiplier={1.4}>
            {clock(p.time)}
          </Text>
          <Text style={styles.time} maxFontSizeMultiplier={1.4}>{live ? t('live') : `-${clock(p.total - p.time)}`}</Text>
        </View>
      </View>

      <View style={styles.transport}>
        <Key icon="play-skip-back" label={t('prev_item')} size={48} onPress={() => run(remote.previousItem)} />
        <Key icon="play-back" label={t('back30')} size={56} onPress={() => run(remote.back30)} />
        <Key icon={p.paused ? 'play' : 'pause'} label={t(p.paused ? 'play' : 'pause')} size={76} primary onPress={() => run(remote.playPause)} />
        <Key icon="play-forward" label={t('fwd30')} size={56} onPress={() => run(remote.fwd30)} />
        <Key icon="play-skip-forward" label={t('next_item')} size={48} disabled={!queued} onPress={() => run(remote.nextItem)} />
      </View>

      <View style={styles.tracks}>
        <TrackButton
          icon="text"
          label={t('subtitle_value', { v: p.subtitle == null ? t('off_lower') : nameOf(p.subtitles, p.subtitle) || t('on_lower') })}
          onPress={() => setMenu('sub')}
        />
        <TrackButton icon="musical-notes-outline" label={t('audio_value', { v: nameOf(p.audios, p.audio) || '–' })} onPress={() => setMenu('audio')} />
        {live ? null : <TrackButton compact icon="speedometer-outline" label={`${rate}x`} a11y={t('speed_value', { v: `${rate}x` })} onPress={openSpeed} />}
        <SleepButton key={s.id} s={s} remaining={live ? 0 : p.total - p.time} onError={onError} />
      </View>
      {menu === 'speed' ? (
        <Picker<number>
          title={t('speed')}
          value={rate}
          options={SPEEDS.map(v => ({ value: v, label: v === 1 ? t('speed_normal') : `${v}x` }))}
          onPick={v =>
            run(async k => {
              const turnedOn = await setPlaybackSpeed(k, v);
              setSpeed(keepSpeed({ item, value: v }));
              if (turnedOn) onError(t('speed_sync_on'));
            })
          }
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu === 'sub' ? (
        <Picker<number | 'off' | 'on' | 'file'>
          title={t('subtitle')}
          value={p.subtitle ?? 'off'}
          options={[
            { value: 'off', label: t('off') },
            ...(p.subtitles.length
              ? p.subtitles.map((track, i): Option<number> => ({ value: track.index, ...trackLabel(track, i + 1) }))
              : // Kodi doesn't always list an external subtitle file: plain on still works
                [{ value: 'on' as const, label: t('on'), detail: t('no_sub_list') }]),
            { value: 'file' as const, label: t('sub_file'), detail: t('sub_file_hint'), icon: 'document-attach-outline' },
          ]}
          onPick={v => (v === 'file' ? pickSubtitleFile() : run(k => setSubtitle(k, v)))}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {menu === 'audio' ? (
        <Picker<number | null>
          title={t('audio')}
          value={p.audio}
          options={p.audios.map((track, i) => ({ value: track.index, ...trackLabel(track, i + 1) }))}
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
          accessibilityLabel={t(status?.muted ? 'unmute' : 'mute')}
          style={styles.mute}
        >
          <Ionicons name={status?.muted ? 'volume-mute' : 'volume-medium'} size={24} color={status?.muted ? c.bad : c.muted} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Slider
            value={status?.volume ?? 0}
            max={100}
            label={t('volume')}
            format={v => String(Math.round(v))}
            step={5}
            color={c.ink}
            onCommit={v => run(k => remote.setVolume(k, v))}
          />
        </View>
        <Text style={[styles.time, { width: 30, textAlign: 'right' }]} maxFontSizeMultiplier={1.2} numberOfLines={1}>{Math.round(status?.volume ?? 0)}</Text>
        <Pressable
          onPress={() => {
            tick();
            run(remote.stop);
          }}
          accessibilityRole="button"
          accessibilityLabel={t('stop')}
          style={({ pressed }) => [styles.stop, pressed && { backgroundColor: c.keyHi }]}
        >
          <Ionicons name="stop" size={16} color={c.ink} />
          <Text style={styles.stopText} maxFontSizeMultiplier={1.3}>{t('stop')}</Text>
        </Pressable>
      </View>

      {status?.next.length ? (
        <View style={{ flex: 1, minHeight: 140, gap: 4 }}>
          <View style={styles.nextHead}>
            <Text style={[styles.sub, { flex: 1, fontWeight: '600' }]} maxFontSizeMultiplier={1.4}>{t('up_next', { n: status.next.length })}</Text>
            <Pressable
              onPress={() => {
                tick();
                askClear();
              }}
              hitSlop={8}
              accessibilityRole="button"
              style={styles.nextBtn}
            >
              <Text style={styles.clear} maxFontSizeMultiplier={1.4}>{t('queue_clear')}</Text>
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
                  accessibilityLabel={t('play_now', { what: q.label })}
                  style={({ pressed }) => [styles.nextItem, pressed && { backgroundColor: c.keyHi }]}
                >
                  <Ionicons name="play-outline" size={18} color={c.led} />
                  <Text style={styles.nextText} numberOfLines={1} maxFontSizeMultiplier={1.6}>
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
                  accessibilityLabel={t('queue_remove', { what: q.label })}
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
  const track = tracks.find(x => x.index === index);
  return track ? langName(track.language) || track.name : '';
};

const styles = StyleSheet.create({
  tracks: { flexDirection: 'row', gap: 10 },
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
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4, paddingHorizontal: 16 },
  time: { color: c.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.key, borderRadius: 12, paddingHorizontal: 12, minHeight: 44 },
  stopText: { color: c.ink, fontSize: 15, fontWeight: '600' },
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
