# -*- coding: utf-8 -*-
"""Shared helpers for the ShareKodi helper add-on (service and plugin)."""
import base64
import json
import os
import re
import shutil
import time
from urllib.parse import quote

import xbmc
import xbmcvfs

ADDON_ID = 'plugin.video.sharekodi'
STAGE_DIR = xbmcvfs.translatePath('special://temp/sharekodi/')
PORT_PROPERTY = 'sharekodi.port'
PLAYING_PROPERTY = 'sharekodi.playing'
ID_RE = re.compile(r'^[A-Za-z0-9_-]{8,64}$')
MAX_AGE = 6 * 3600  # staged items older than this are deleted


def log(msg, level=xbmc.LOGINFO):
    xbmc.log('[ShareKodi] %s' % msg, level)


# Notifications follow Kodi's interface language: Turkish, otherwise English.
TEXTS = {
    'tr': {'no_item': 'Video bilgisi alınamadı', 'no_service': 'ShareKodi servisi çalışmıyor',
           'how': "Kuruldu. Bu eklenti kendi başına açılmaz: videoyu tarayıcıdaki ShareKodi eklentisiyle (videoya sağ tıkla → Kodi'ye gönder) ya da telefondaki ShareKodi uygulamasıyla gönder."},
    'en': {'no_item': "Couldn't get the video details", 'no_service': "The ShareKodi service isn't running",
           'how': "Installed. This add-on isn't opened on its own: send a video with the ShareKodi browser extension (right-click the video → Send to Kodi) or the ShareKodi phone app."},
}
TEXTS['tr'].update({'sub_added': 'Altyazı eklendi: %s', 'sub_no_video': 'Altyazı için önce bir video oynat'})
TEXTS['en'].update({'sub_added': 'Subtitle added: %s', 'sub_no_video': 'Play a video first to add a subtitle'})
TEXTS['tr'].update({'resumed': 'Kaldığı yerden: %s', 'sleep_set': 'Uyku zamanlayıcısı: %d dk',
                    'sleep_off': 'Uyku zamanlayıcısı iptal edildi', 'sleep_soon': 'Oynatma 1 dakika sonra duracak'})
TEXTS['en'].update({'resumed': 'Resumed at %s', 'sleep_set': 'Sleep timer: %d min',
                    'sleep_off': 'Sleep timer cancelled', 'sleep_soon': 'Playback stops in 1 minute'})


def text(key):
    try:
        lang = xbmc.getLanguage(xbmc.ISO_639_1)
    except Exception:
        lang = 'en'
    return TEXTS.get(lang, TEXTS['en'])[key]


def kodi_major():
    try:
        return int(xbmc.getInfoLabel('System.BuildVersion').split('.')[0])
    except ValueError:
        return 0


def isa_enabled():
    return bool(xbmc.getCondVisibility('System.AddonIsEnabled(inputstream.adaptive)'))


def header_string(headers):
    """{'Referer': 'https://a/'} -> 'Referer=https%3A%2F%2Fa%2F' (Kodi / ISA header form)."""
    return '&'.join('%s=%s' % (k, quote(str(v), safe='')) for k, v in (headers or {}).items() if v)


def item_dir(item_id):
    return os.path.join(STAGE_DIR, item_id)


def stage(payload):
    """Store what the browser sent. Called by the service on a JSON-RPC notification."""
    item_id = str(payload.get('id', ''))
    if not ID_RE.match(item_id):
        raise ValueError('bad id')
    cleanup()
    folder = item_dir(item_id)
    os.makedirs(folder, exist_ok=True)

    playlist = payload.pop('playlist', '') or ''
    if playlist:
        name = 'index.mpd' if payload.get('kind') == 'dash' else 'index.m3u8'
        with open(os.path.join(folder, name), 'w', encoding='utf-8', newline='') as f:  # byte-exact
            f.write(playlist)
        payload['playlistName'] = name

    # item.json is written last and atomically: the plugin waits for it.
    tmp = os.path.join(folder, 'item.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(payload, f)
    os.replace(tmp, os.path.join(folder, 'item.json'))
    return folder


def wait_item(item_id, timeout=8.0):
    """The plugin may start before the service has written the item: wait a little."""
    if not ID_RE.match(item_id or ''):
        return None
    path = os.path.join(item_dir(item_id), 'item.json')
    until = time.time() + timeout
    while time.time() < until:
        if os.path.exists(path):
            with open(path, encoding='utf-8') as f:
                item = json.load(f)
            try:
                os.utime(item_dir(item_id))  # MAX_AGE counts from the last play
            except OSError:
                pass
            return item
        time.sleep(0.2)
    return None


def queued_ids():
    """Staged ids still in Kodi's video playlist: they may play hours from now."""
    try:
        reply = json.loads(xbmc.executeJSONRPC(json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'Playlist.GetItems',
                                                            'params': {'playlistid': 1, 'properties': ['file']}})))
        files = [i.get('file', '') for i in (reply.get('result') or {}).get('items') or []]
    except (ValueError, TypeError):
        return set()
    prefix = 'plugin://%s/' % ADDON_ID
    return {m.group(1) for f in files if f.startswith(prefix) for m in [re.search(r'[?&]id=([A-Za-z0-9_-]+)', f)] if m}


SUB_EXTS = ('srt', 'ass', 'ssa', 'vtt', 'sub', 'smi')
MAX_SUB_BYTES = 1536 * 1024


def save_subtitle(item_id, name, data):
    """A subtitle file sent from the phone or the browser (base64: its bytes as they are, so
    Kodi detects the character set itself). Returns its path and the name to show."""
    if not ID_RE.match(item_id):
        raise ValueError('bad id')
    raw = base64.b64decode(data, validate=True)
    if len(raw) > MAX_SUB_BYTES:
        raise ValueError('too big')
    stem, ext = os.path.splitext(os.path.basename(str(name or '')))
    ext = ext.lower().lstrip('.')
    if ext not in SUB_EXTS:
        ext = 'srt'
    stem = re.sub(r'[^\w.-]+', '_', stem)[:80].strip('._') or 'subtitle'
    folder = item_dir(item_id)
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, '%s.%s' % (stem, ext))
    with open(path, 'wb') as f:
        f.write(raw)
    return path, '%s.%s' % (stem, ext)


def cleanup(max_age=MAX_AGE):
    if not os.path.isdir(STAGE_DIR):
        return
    now = time.time()
    keep = queued_ids()
    for name in os.listdir(STAGE_DIR):
        path = os.path.join(STAGE_DIR, name)
        try:
            if name not in keep and os.path.isdir(path) and now - os.path.getmtime(path) > max_age:
                shutil.rmtree(path, ignore_errors=True)
        except OSError:
            pass
