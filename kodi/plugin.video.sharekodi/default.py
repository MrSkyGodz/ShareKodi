# -*- coding: utf-8 -*-
"""ShareKodi helper plugin: plugin://plugin.video.sharekodi/?id=<staged id>

Builds the ListItem for a video staged by the service: local playlist or remote address,
request headers for every segment, InputStream Adaptive for HLS/DASH when it is enabled,
and the browser's subtitles attached as local SRT files.
"""
import os
import sys
from urllib.parse import parse_qsl

import xbmc
import xbmcgui
import xbmcplugin

from resources.lib import common, langprefs, subtitles

MIME = {'hls': 'application/vnd.apple.mpegurl', 'dash': 'application/dash+xml'}

# Notifications follow Kodi's interface language: Turkish, otherwise English.
TEXTS = {
    'tr': {'no_item': 'Video bilgisi alınamadı', 'no_service': 'ShareKodi servisi çalışmıyor',
           'how': "Kuruldu. Bu eklenti kendi başına açılmaz: videoyu tarayıcıdaki ShareKodi eklentisiyle (videoya sağ tıkla → Kodi'ye gönder) ya da telefondaki ShareKodi uygulamasıyla gönder."},
    'en': {'no_item': "Couldn't get the video details", 'no_service': "The ShareKodi service isn't running",
           'how': "Installed. This add-on isn't opened on its own: send a video with the ShareKodi browser extension (right-click the video → Send to Kodi) or the ShareKodi phone app."},
}


def text(key):
    try:
        lang = xbmc.getLanguage(xbmc.ISO_639_1)
    except Exception:
        lang = 'en'
    return TEXTS.get(lang, TEXTS['en'])[key]


def fail(handle, key):
    xbmcgui.Dialog().notification('ShareKodi', text(key), xbmcgui.NOTIFICATION_ERROR, 6000)
    xbmcplugin.setResolvedUrl(handle, False, xbmcgui.ListItem())


def main():
    handle = int(sys.argv[1])
    params = dict(parse_qsl(sys.argv[2].lstrip('?')))
    if not params.get('id'):
        # Opened from the Video add-ons list: explain instead of failing
        xbmcgui.Dialog().ok('ShareKodi Helper', text('how'))
        xbmcplugin.endOfDirectory(handle, succeeded=False)
        return
    item = common.wait_item(params.get('id', ''))
    if not item:
        fail(handle, 'no_item')
        return

    kind = item.get('kind', '')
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
    xbmcplugin.setResolvedUrl(handle, True, li)
    # Here, not in the app or the browser: a video from the queue starts when they are closed.
    if item.get('langPrefs'):
        try:
            langprefs.apply(item['langPrefs'], before, watch)
        except Exception as e:
            common.log('language preferences: %s' % e)


if __name__ == '__main__':
    main()
