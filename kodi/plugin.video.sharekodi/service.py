# -*- coding: utf-8 -*-
"""ShareKodi helper service.

- Receives what the browser extension sends through Kodi's own (password protected)
  JSON-RPC: JSONRPC.NotifyAll {sender: "sharekodi", message: "stage", data: {...}}.
- Serves staged playlists on 127.0.0.1 only, so Kodi's players can open a playlist
  that existed only in the browser's memory.
"""
import json
import os
import re
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

import xbmc
import xbmcaddon
import xbmcgui
import xbmcvfs

from resources.lib import common, live, resume


# Only the playlist is fetched over HTTP (subtitles are handed to Kodi as files).
SERVED_RE = re.compile(r'/[A-Za-z0-9_-]{8,64}/index\.(m3u8|mpd)')


def served(target):
    # Decoded the way SimpleHTTPRequestHandler finds the file: cut the query, then unquote.
    return bool(SERVED_RE.fullmatch(unquote(target.split('?', 1)[0].split('#', 1)[0])))


class Handler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{
        '.m3u8': 'application/vnd.apple.mpegurl',
        '.mpd': 'application/dash+xml',
        '.srt': 'text/plain; charset=utf-8',
    })

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=common.STAGE_DIR, **kwargs)

    def send_head(self):  # GET and HEAD both go through here
        if not served(self.path):
            self.send_error(404)  # never item.json (headers, cookies) or a listing
            return None
        return super().send_head()

    def log_message(self, *args):
        pass


MAX_PARTS = 64          # 64 x ~40 KB: far more than any playlist needs
PART_TTL = 60.0         # seconds a half-received item is kept


RESUME_FILE = xbmcvfs.translatePath('special://profile/addon_data/%s/resume.json' % common.ADDON_ID)
PENDING_TTL = 60.0      # older: that start failed, and this playback is something else


def resume_on():
    # a new Addon() each time, or a changed setting isn't seen
    return xbmcaddon.Addon(common.ADDON_ID).getSetting('resume') != 'false'


def notify(text):
    xbmcgui.Dialog().notification('ShareKodi', text, xbmcgui.NOTIFICATION_INFO, 5000)


class Resume(xbmc.Player):
    """Remembers where a video sent by ShareKodi was left. Kodi's own bookmarks can't: every
    send has a new address. The position is gone once playback stops, so it is sampled."""

    def __init__(self):
        super().__init__()
        self.lock = threading.RLock()
        self.forget()

    def forget(self):
        self.key, self.file, self.pos, self.total = '', '', 0.0, 0.0

    def flush(self):
        with self.lock:
            if self.key and resume_on():
                try:
                    resume.save(RESUME_FILE, self.key, self.pos, self.total)
                    common.log('resume: left at %d of %d s' % (self.pos, self.total))
                except OSError as e:
                    common.log('resume not saved: %s' % e)
            self.forget()

    def onPlayBackStarted(self):  # also when a video replaces one that never reported "stopped"
        self.flush()

    def onPlayBackStopped(self):
        self.flush()

    def onPlayBackEnded(self):
        self.flush()

    def onAVStarted(self):
        window = xbmcgui.Window(10000)
        pending = window.getProperty(common.PLAYING_PROPERTY)
        window.clearProperty(common.PLAYING_PROPERTY)
        with self.lock:
            self.flush()
            try:
                item = json.loads(pending)
                if time.time() - item['time'] > PENDING_TTL:
                    return
                key = resume.key_for(item.get('url'), item.get('title'))
                if not key:
                    return
                self.key, self.file = key, self.getPlayingFile()
                total = self.getTotalTime()
                at = resume.lookup(RESUME_FILE, key, total) if resume_on() else 0
                common.log('resume: duration %d s, continuing at %d s' % (total, at))
                if at:
                    self.seekTime(at)
                    notify(common.text('resumed') % resume.clock(at))
            except (ValueError, KeyError, TypeError, RuntimeError):
                pass  # not ours, or already stopped

    def sample(self):
        with self.lock:
            try:
                # another video may be playing before its callbacks have run
                if self.key and self.isPlaying() and self.getPlayingFile() == self.file:
                    pos, total = self.getTime(), self.getTotalTime()
                    if total > 0:
                        self.pos, self.total = pos, total
            except RuntimeError:
                pass


class Service(xbmc.Monitor):
    """Kodi's JSON-RPC takes at most 64 KB per request, so the extension sends a large
    playlist as numbered "stagepart" notifications plus one "stage" that says how many
    parts there are. They may arrive in any order; the item is staged once all are in."""

    def __init__(self):
        super().__init__()
        self.lock = threading.Lock()
        self.parts = {}     # id -> {index: text}
        self.waiting = {}   # id -> (payload, count)
        self.seen = {}      # id -> first time seen, for dropping leftovers
        self.sleep = resume.SleepTimer()

    def onNotification(self, sender, method, data):
        if sender != 'sharekodi':
            return
        try:
            if method.endswith('live-start'):
                live.start(json.loads(data))
            elif method.endswith('live-stop'):
                live.stop()
            elif method.endswith('stagepart'):
                self.add_part(json.loads(data))
            elif method.endswith('stage'):
                self.add_stage(json.loads(data))
            elif method.endswith('subtitle'):
                self.add_subtitle(json.loads(data))
            elif method.endswith('sleep'):
                self.set_sleep(json.loads(data))
        except Exception as e:
            common.log('stage failed: %s' % e, xbmc.LOGERROR)

    def set_sleep(self, payload):
        minutes = resume.sleep_minutes(payload)
        if minutes is None:
            common.log('sleep: bad minutes', xbmc.LOGWARNING)
            return
        with self.lock:
            self.sleep.set(minutes, time.monotonic())
        common.log('sleep timer: %d min' % minutes)
        notify(common.text('sleep_set') % minutes if minutes else common.text('sleep_off'))

    def tick_sleep(self, player):
        with self.lock:
            due = self.sleep.tick(time.monotonic())
        if due == 'warn':
            notify(common.text('sleep_soon'))
        elif due == 'stop':
            common.log('sleep timer: stopping playback')
            player.stop()

    def add_stage(self, payload):
        count = int(payload.pop('parts', 0) or 0)
        if count <= 0:
            common.stage(payload)
            return
        item_id = str(payload.get('id', ''))
        if not common.ID_RE.match(item_id) or count > MAX_PARTS:
            return
        with self.lock:
            self.waiting[item_id] = (payload, count)
            self.seen.setdefault(item_id, time.time())
        self.finish(item_id)

    def add_subtitle(self, payload):
        """A subtitle file for the video playing now, its base64 sent in numbered parts."""
        item_id = str(payload.get('id', ''))
        count = int(payload.get('parts', 0) or 0)
        if not common.ID_RE.match(item_id) or not 0 < count <= MAX_PARTS:
            return
        with self.lock:
            self.waiting[item_id] = ({'subtitle': str(payload.get('name', ''))}, count)
            self.seen.setdefault(item_id, time.time())
        self.finish(item_id)

    def attach_subtitle(self, item_id, name, data):
        player = xbmc.Player()
        if not player.isPlayingVideo():
            notify(common.text('sub_no_video'))
            return
        path, shown = common.save_subtitle(item_id, name, data)
        player.setSubtitles(path)  # adds the file and turns it on
        common.log('subtitle file added (%d bytes)' % os.path.getsize(path))
        notify(common.text('sub_added') % shown)

    def add_part(self, part):
        item_id = str(part.get('id', ''))
        index = int(part.get('index', -1))
        text = part.get('text', '')
        if not common.ID_RE.match(item_id) or not 0 <= index < MAX_PARTS or not isinstance(text, str):
            return
        with self.lock:
            self.drop_old()
            self.parts.setdefault(item_id, {})[index] = text
            self.seen.setdefault(item_id, time.time())
        self.finish(item_id)

    def finish(self, item_id):
        with self.lock:
            waiting = self.waiting.get(item_id)
            got = self.parts.get(item_id, {})
            if not waiting or len(got) < waiting[1]:
                return
            payload, count = self.waiting.pop(item_id)
            parts = self.parts.pop(item_id)
            self.seen.pop(item_id, None)
        joined = ''.join(parts[i] for i in range(count))
        if 'subtitle' in payload and len(payload) == 1:
            self.attach_subtitle(item_id, payload['subtitle'], joined)
            return
        if payload.get('packed'):
            # the whole item was sent in parts (playlist and subtitle texts)
            packed = json.loads(joined)
            if not isinstance(packed, dict) or str(packed.get('id', '')) != item_id:
                return
            payload = packed
        else:
            payload['playlist'] = joined
        common.stage(payload)

    def drop_old(self):
        limit = time.time() - PART_TTL
        for item_id in [k for k, t in self.seen.items() if t < limit]:
            self.parts.pop(item_id, None)
            self.waiting.pop(item_id, None)
            self.seen.pop(item_id, None)


def main():
    os.makedirs(common.STAGE_DIR, exist_ok=True)
    common.cleanup()
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    port = server.server_address[1]
    xbmcgui.Window(10000).setProperty(common.PORT_PROPERTY, str(port))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    common.log('service started, local port %d' % port)

    monitor = Service()
    player = Resume()
    while not monitor.waitForAbort(1):
        player.sample()
        monitor.tick_sleep(player)

    player.flush()  # Kodi is closing while something plays

    live.stop()
    server.shutdown()
    xbmcgui.Window(10000).clearProperty(common.PORT_PROPERTY)


if __name__ == '__main__':
    main()
