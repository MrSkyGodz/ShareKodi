# -*- coding: utf-8 -*-
"""Audio / subtitle language preferences, applied by the helper when its video starts.

The phone app and the extension send their preferences with each staged video, so a video
that starts later from the queue (when neither of them is open) gets them too. The rules
are those of langprefs.js; the language table is generated from it into langs.json by
mobile/scripts/sync-hook.mjs.
"""
import json
import os
import re
import time

import xbmc

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'langs.json'), encoding='utf-8') as _f:
    LANGS = json.load(_f)


def rpc(method, params=None):
    reply = json.loads(xbmc.executeJSONRPC(json.dumps(
        {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}})))
    if 'error' in reply:
        raise RuntimeError(reply['error'].get('message', 'error'))
    return reply.get('result')


def matches(stream, code):
    lang = LANGS.get(code)
    if not lang or not stream:
        return False
    if re.split('[-_]', str(stream.get('language') or '').lower())[0] in lang['codes']:
        return True
    name = str(stream.get('name') or '').lower()
    return any(n in name for n in lang['names'])


class StartWatch(xbmc.Player):
    """Notes that a new playback began. Create it before resolving the item, or the start is
    missed. The same video sent again has the same address, so that alone can't tell."""

    started = False

    def onAVStarted(self):
        self.started = True


def wait_streams(before, watch=None, timeout=25.0):
    """The new video's tracks, once Kodi has opened it: not those of the one it replaces."""
    monitor, player = xbmc.Monitor(), xbmc.Player()
    until = time.time() + timeout
    while time.time() < until and not monitor.waitForAbort(1):
        try:
            if not player.isPlayingVideo() or (
                    before and not (watch and watch.started) and player.getPlayingFile() == before):
                continue
            video = next((p for p in rpc('Player.GetActivePlayers') or [] if p.get('type') == 'video'), None)
            if not video:
                continue
            props = rpc('Player.GetProperties', {'playerid': video['playerid'], 'properties': [
                'audiostreams', 'subtitles', 'currentaudiostream', 'currentsubtitle']})
            if props.get('audiostreams'):
                props['playerid'] = video['playerid']
                return props
        except Exception:
            pass  # not ready yet
    return None


def apply(prefs, before='', watch=None):
    """prefs: {audioLang: '' | key, subLang: '' | 'off' | key, subOnlyIfForeign: bool}."""
    audio_lang, sub_lang = prefs.get('audioLang') or '', prefs.get('subLang') or ''
    if not audio_lang and not sub_lang:
        return
    s = wait_streams(before, watch)
    if not s:
        return
    audio = s.get('currentaudiostream')
    if audio_lang:
        wanted = next((a for a in s['audiostreams'] if matches(a, audio_lang)), None)
        if wanted:
            if wanted.get('index') != (audio or {}).get('index'):
                rpc('Player.SetAudioStream', {'playerid': s['playerid'], 'stream': wanted['index']})
            audio = wanted
    if sub_lang == 'off' or (sub_lang and prefs.get('subOnlyIfForeign', True) and matches(audio, sub_lang)):
        rpc('Player.SetSubtitle', {'playerid': s['playerid'], 'subtitle': 'off'})
    elif sub_lang:
        wanted = next((x for x in s.get('subtitles') or [] if matches(x, sub_lang)), None)
        if wanted:
            rpc('Player.SetSubtitle', {'playerid': s['playerid'], 'subtitle': wanted['index'], 'enable': True})
