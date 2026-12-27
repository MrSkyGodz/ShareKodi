# -*- coding: utf-8 -*-
"""ShareKodi helper service.

- Receives what the browser extension sends through Kodi's own (password protected)
  JSON-RPC: JSONRPC.NotifyAll {sender: "sharekodi", message: "stage", data: {...}}.
- Serves staged playlists on 127.0.0.1 only, so Kodi's players can open a playlist
  that existed only in the browser's memory.
"""
import json
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import xbmc
import xbmcgui

from resources.lib import common


class Handler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{
        '.m3u8': 'application/vnd.apple.mpegurl',
        '.mpd': 'application/dash+xml',
        '.srt': 'text/plain; charset=utf-8',
    })

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=common.STAGE_DIR, **kwargs)

    def do_GET(self):
        if self.path.rstrip('/').endswith('item.json') or self.path.endswith('/'):
            self.send_error(404)  # only playlists and subtitles, no listings
            return
        super().do_GET()

    def log_message(self, *args):
        pass


class Service(xbmc.Monitor):
    def onNotification(self, sender, method, data):
        if sender != 'sharekodi' or not method.endswith('stage'):
            return
        try:
            common.stage(json.loads(data))
        except Exception as e:
            common.log('stage failed: %s' % e, xbmc.LOGERROR)


def main():
    os.makedirs(common.STAGE_DIR, exist_ok=True)
    common.cleanup()
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    port = server.server_address[1]
    xbmcgui.Window(10000).setProperty(common.PORT_PROPERTY, str(port))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    common.log('service started, local port %d' % port)

    monitor = Service()
    monitor.waitForAbort()

    server.shutdown()
    xbmcgui.Window(10000).clearProperty(common.PORT_PROPERTY)


if __name__ == '__main__':
    main()
