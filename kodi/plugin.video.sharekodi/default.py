# -*- coding: utf-8 -*-
"""ShareKodi helper plugin: plugin://plugin.video.sharekodi/?id=<staged id>

Builds the ListItem for a video staged by the service: local playlist or remote address,
request headers for every segment, InputStream Adaptive for HLS/DASH when it is enabled,
and the browser's subtitles attached as local SRT files.
"""
import json
import os
import sys
import time
from urllib.parse import parse_qsl

import xbmc
import xbmcgui
import xbmcplugin

from resources.lib import common, langprefs, subtitles

MIME = {'hls': 'application/vnd.apple.mpegurl', 'dash': 'application/dash+xml'}
YOUTUBE = 'plugin://plugin.video.youtube/'


def fail(handle, key):
    xbmcgui.Dialog().notification('ShareKodi', common.text(key), xbmcgui.NOTIFICATION_ERROR, 6000)
    xbmcplugin.setResolvedUrl(handle, False, xbmcgui.ListItem())


def describe(li, item):
    """The page's name and preview picture, for Kodi's player screen and the apps."""
    image = item.get('image') or ''
    if image.startswith(('http://', 'https://')):
        li.setArt({'thumb': image, 'poster': image, 'icon': image})
    title = item.get('title') or ''
    if title:
        try:
            li.getVideoInfoTag().setTitle(title)  # Kodi 20+
        except AttributeError:
            li.setInfo('video', {'title': title})


def main():
    handle = int(sys.argv[1])
    params = dict(parse_qsl(sys.argv[2].lstrip('?')))
    if not params.get('id'):
        # Opened from the Video add-ons list: explain instead of failing
        xbmcgui.Dialog().ok('ShareKodi Helper', common.text('how'))
        xbmcplugin.endOfDirectory(handle, succeeded=False)
        return
    item = common.wait_item(params.get('id', ''))
    if not item:
        fail(handle, 'no_item')
        return

    kind = item.get('kind', '')
    if kind == 'plugin':
        # A YouTube link in the queue: Kodi runs the YouTube add-on only when it plays. Added to
        # the playlist directly, Kodi runs it just to list the item, which can hang it.
        url = item.get('url', '')
        if not url.startswith(YOUTUBE):
            fail(handle, 'no_item')
            return
        common.log('play youtube')
        xbmcplugin.setResolvedUrl(handle, True, xbmcgui.ListItem(label=item.get('title') or 'YouTube', path=url, offscreen=True))
        return
    headers = item.get('headers') or {}
    hdr = common.header_string(headers)

    local = bool(item.get('playlistName'))
    if local:
        port = xbmcgui.Window(10000).getProperty(common.PORT_PROPERTY)
        if not port:
            fail(handle, 'no_service')
            return
        url = 'http://127.0.0.1:%s/%s/%s' % (port, item['id'], item['playlistName'])
    else:
        url = item.get('url', '')

    use_isa = kind in MIME and common.isa_enabled()
    li = xbmcgui.ListItem(label=item.get('title') or 'ShareKodi', offscreen=True)
    describe(li, item)

    if use_isa:
        li.setPath(url)
        li.setProperty('inputstream', 'inputstream.adaptive')
        if common.kodi_major() < 21:
            li.setProperty('inputstream.adaptive.manifest_type', 'mpd' if kind == 'dash' else 'hls')
        if hdr:
            li.setProperty('inputstream.adaptive.stream_headers', hdr)
            if not local:
                li.setProperty('inputstream.adaptive.manifest_headers', hdr)
    else:
        # Kodi's own player passes these headers on to the segments of a playlist too.
        li.setPath(url + ('|' + hdr if hdr else ''))

    if kind in MIME:
        li.setMimeType(MIME[kind])
    li.setContentLookup(False)

    # InputStream Adaptive shows the subtitle tracks of an HLS master playlist by itself:
    # don't add those a second time as files.
    skip = set()
    if use_isa and kind == 'hls':
        try:
            if local:
                with open(os.path.join(common.item_dir(item['id']), item['playlistName']), encoding='utf-8') as f:
                    skip = subtitles.playlist_subtitle_urls(f.read(), url)
            else:
                skip = subtitles.playlist_subtitle_urls(subtitles.fetch_text(url, headers), url)
        except Exception as e:
            common.log('could not read playlist for subtitles: %s' % e)
    subs = subtitles.prepare(item, skip_urls=skip)
    if subs:
        li.setSubtitles(subs)

    common.log('play %s (isa=%s, local=%s, subtitles=%d)' % (kind, use_isa, local, len(subs)))
    player = xbmc.Player()
    try:  # what this video replaces; playback may end between the two calls
        before = player.getPlayingFile() if player.isPlaying() else ''
    except RuntimeError:
        before = ''
    watch = langprefs.StartWatch()
    # The service outlives this script, so it does the resuming.
    xbmcgui.Window(10000).setProperty(common.PLAYING_PROPERTY, json.dumps(
        {'url': item.get('url', ''), 'title': item.get('title', ''), 'time': time.time()}))
    xbmcplugin.setResolvedUrl(handle, True, li)
    # Here, not in the app or the browser: a video from the queue starts when they are closed.
    if item.get('langPrefs'):
        try:
            langprefs.apply(item['langPrefs'], before, watch)
        except Exception as e:
            common.log('language preferences: %s' % e)


if __name__ == '__main__':
    main()
