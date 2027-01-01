// Audio / subtitle language preferences: which of a video's tracks match a language, and
// picking them once Kodi has opened the stream. Shared by the extension (background.js,
// through importScripts) and the phone app (copied by mobile/scripts/sync-hook.mjs).

// codes: what Kodi puts in stream.language (ISO 639-1/2); names: what may appear in stream.name.
const LANGS = {
  tr: { codes: ['tr', 'tur'], names: ['türkçe', 'turkish', 'turkce'] },
  en: { codes: ['en', 'eng'], names: ['english', 'ingilizce'] },
  de: { codes: ['de', 'ger', 'deu'], names: ['deutsch', 'german', 'almanca'] },
  fr: { codes: ['fr', 'fre', 'fra'], names: ['français', 'francais', 'french', 'fransızca'] },
  es: { codes: ['es', 'spa'], names: ['español', 'espanol', 'spanish', 'ispanyolca'] },
  it: { codes: ['it', 'ita'], names: ['italiano', 'italian', 'italyanca'] },
  ru: { codes: ['ru', 'rus'], names: ['русский', 'russian', 'rusça'] },
  ar: { codes: ['ar', 'ara'], names: ['العربية', 'arabic', 'arapça'] },
  ja: { codes: ['ja', 'jpn'], names: ['日本語', 'japanese', 'japonca'] },
  ko: { codes: ['ko', 'kor'], names: ['한국어', 'korean', 'korece'] },
  pt: { codes: ['pt', 'por'], names: ['português', 'portugues', 'portuguese', 'portekizce'] },
  nl: { codes: ['nl', 'dut', 'nld'], names: ['nederlands', 'dutch', 'felemenkçe'] }
};

function matchesLang(stream, code) {
  const l = LANGS[code];
  if (!l || !stream) return false;
  const lang = String(stream.language || '').toLowerCase().split(/[-_]/)[0];
  if (l.codes.includes(lang)) return true;
  const name = String(stream.name || '').toLocaleLowerCase('tr');
  return l.names.some(n => name.includes(n));
}

// A track's language as one of LANGS' keys ('tr'), or its own code when it isn't one of them.
function langKey(code) {
  const c = String(code || '').toLowerCase().split(/[-_]/)[0];
  for (const [k, l] of Object.entries(LANGS)) if (l.codes.includes(c)) return k;
  return c;
}

// Kodi needs a moment to open the stream before its audio / subtitle tracks are known.
// rpc(method, params) resolves to the call's result.
async function langWaitForStreams(rpc, timeoutMs = 25000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const players = await rpc('Player.GetActivePlayers');
      const video = (players || []).find(p => p.type === 'video');
      if (!video) continue;
      const props = await rpc('Player.GetProperties', {
        playerid: video.playerid,
        properties: ['audiostreams', 'subtitles', 'currentaudiostream', 'currentsubtitle']
      });
      if (props.audiostreams?.length) return { playerid: video.playerid, ...props };
    } catch { /* not ready yet */ }
  }
  return null;
}

// prefs: { audioLang: '' | key, subLang: '' | 'off' | key, subOnlyIfForeign: boolean }.
// Returns what was changed, for the caller to word: [{ what: 'audio' | 'sub' | 'subOff' | 'subMissing', lang }].
async function langPrefsApply(rpc, prefs) {
  if (!prefs.audioLang && !prefs.subLang) return [];
  const s = await langWaitForStreams(rpc);
  if (!s) return [];
  const done = [];

  let audio = s.currentaudiostream;
  if (prefs.audioLang) {
    const wanted = s.audiostreams.find(a => matchesLang(a, prefs.audioLang));
    if (wanted) {
      if (wanted.index !== s.currentaudiostream?.index) {
        await rpc('Player.SetAudioStream', { playerid: s.playerid, stream: wanted.index });
      }
      audio = wanted;
      done.push({ what: 'audio', lang: prefs.audioLang });
    }
  }

  if (prefs.subLang === 'off' || (prefs.subLang && prefs.subOnlyIfForeign && matchesLang(audio, prefs.subLang))) {
    await rpc('Player.SetSubtitle', { playerid: s.playerid, subtitle: 'off' });
    done.push({ what: 'subOff' });
  } else if (prefs.subLang) {
    const wanted = (s.subtitles || []).find(x => matchesLang(x, prefs.subLang));
    if (wanted) {
      await rpc('Player.SetSubtitle', { playerid: s.playerid, subtitle: wanted.index, enable: true });
      done.push({ what: 'sub', lang: prefs.subLang });
    } else {
      done.push({ what: 'subMissing', lang: prefs.subLang });
    }
  }
  return done;
}
