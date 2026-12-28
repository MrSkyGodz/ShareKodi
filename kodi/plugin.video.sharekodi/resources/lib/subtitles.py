# -*- coding: utf-8 -*-
"""Download the subtitles the browser found and turn them into files Kodi can load."""
import html
import os
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin
from urllib.request import Request, urlopen

from resources.lib import common

MAX_SUBTITLES = 8
MAX_SEGMENTS = 4000
TIMEOUT = 15
TS_RE = re.compile(r'(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})')
KEEP_TAGS_RE = re.compile(r'<(?!/?[ibu]>)[^>]*>')
SAFE_RE = re.compile(r'[^A-Za-z0-9_-]+')


def fetch_text(url, headers):
    req = Request(url, headers={k: v for k, v in (headers or {}).items() if v})
    with urlopen(req, timeout=TIMEOUT) as res:
        data = res.read()
    for enc in ('utf-8-sig', 'cp1254', 'latin-1'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode('utf-8', 'replace')


def _ts(text):
    m = TS_RE.search(text.strip())
    if not m:
        return None
    hours = int(m.group(1) or 0)
    millis = m.group(4).ljust(3, '0')
    return '%02d:%02d:%02d,%s' % (hours, int(m.group(2)), int(m.group(3)), millis)


def vtt_to_srt(text):
    """WebVTT (also several segments glued together) -> SRT. Keeps <i>, <b>, <u>."""
    blocks = re.split(r'\r?\n[ \t]*\r?\n', text.replace('\ufeff', ''))
    out = []
    for block in blocks:
        lines = block.splitlines()
        idx = next((i for i, l in enumerate(lines) if '-->' in l), None)
        if idx is None:
            continue  # WEBVTT header, NOTE, STYLE, REGION, X-TIMESTAMP-MAP
        start, _, end = lines[idx].partition('-->')
        start, end = _ts(start), _ts(end.strip().split(' ')[0])
        if not start or not end:
            continue
        body = [html.unescape(KEEP_TAGS_RE.sub('', l)) for l in lines[idx + 1:]]
        body = [l for l in body if l.strip()]
        if body:
            out.append('%d\n%s --> %s\n%s' % (len(out) + 1, start, end, '\n'.join(body)))
    return '\n\n'.join(out) + '\n'


def playlist_segments(text, base):
    return [urljoin(base, l.strip()) for l in text.splitlines() if l.strip() and not l.startswith('#')]


def download(sub, headers):
    """Returns (text, extension) or (None, None)."""
    url = sub.get('url', '')
    content = sub.get('content') or ''
    # The page already downloaded it (with the site's own login): use that text.
    text = content if content else fetch_text(url, headers)
    head = text.lstrip('\ufeff').lstrip()[:200]
    if head.startswith('[Script Info]'):
        return text, 'ass'
    if text.lstrip().startswith('#EXTM3U'):
        # Subtitle track of an HLS stream: a playlist of small WebVTT pieces.
        segments = playlist_segments(text, url)[:MAX_SEGMENTS]
        with ThreadPoolExecutor(max_workers=8) as pool:
            parts = list(pool.map(lambda u: _safe_fetch(u, headers), segments))
        return vtt_to_srt('\n\n'.join(p for p in parts if p)), 'srt'
    path = url.split('?')[0].lower()
    if path.endswith(('.ass', '.ssa')):
        return text, path.rsplit('.', 1)[1]
    if path.endswith('.srt') or re.search(r'\d\d:\d\d:\d\d,\d{3} -->', text[:2000]):
        return text, 'srt'
    if 'WEBVTT' in text[:100] or '-->' in text[:5000]:
        return vtt_to_srt(text), 'srt'
    return None, None  # TTML / unknown: Kodi can't show it


def _safe_fetch(url, headers):
    try:
        return fetch_text(url, headers)
    except Exception:  # one missing piece should not lose the whole subtitle
        return ''


def playlist_subtitle_urls(text, base):
    """Subtitle tracks an HLS master playlist declares (#EXT-X-MEDIA:TYPE=SUBTITLES,URI=...)."""
    urls = set()
    for line in (text or '').splitlines():
        if line.startswith('#EXT-X-MEDIA:') and 'TYPE=SUBTITLES' in line:
            m = re.search(r'URI="([^"]+)"', line)
            if m:
                urls.add(urljoin(base, m.group(1)))
    return urls


# Kodi splits a subtitle file name at spaces, dots and dashes and reads tokens such
# as "forced" or a language code as flags; the rest becomes the shown name.
LABEL_DROP_RE = re.compile(r'[\\/:*?"<>|.\-\x00-\x1f]+')


def file_label(label):
    words = LABEL_DROP_RE.sub(' ', label).split()
    words = [w for w in words if w.lower() not in ('forced', 'default', 'none')]
    name = ' '.join(words)[:60].strip()
    # Kodi skips leading characters that aren't ASCII letters or digits ("İngilizce" would
    # lose its "İ"): a leading number keeps the name whole.
    if name and not (name[0].isascii() and name[0].isalnum()):
        name = '1 ' + name
    return name


def prepare(item, skip_urls=()):
    """Download every subtitle of the item; returns local file paths for ListItem.setSubtitles.
    skip_urls: tracks the player already gets from the stream itself."""
    folder = common.item_dir(item['id'])
    headers = item.get('headers') or {}
    paths = []
    for n, sub in enumerate((item.get('subtitles') or [])[:MAX_SUBTITLES]):
        if sub.get('url') and sub.get('url') in skip_urls:
            continue
        try:
            text, ext = download(sub, headers)
        except Exception as e:
            common.log('subtitle failed %s: %s' % (sub.get('url'), e))
            continue
        if not text or '-->' not in text and ext == 'srt':
            continue
        # Kodi names an external subtitle from its file name: "Türkçe.tr.srt" shows as
        # "Turkish - Türkçe". One folder each, so equal names don't clash.
        lang = SAFE_RE.sub('', (sub.get('lang') or '').split('-')[0].lower()) or 'und'
        name = file_label(sub.get('label') or '')
        sub_dir = os.path.join(folder, 's%d' % (n + 1))
        os.makedirs(sub_dir, exist_ok=True)
        path = os.path.join(sub_dir, '%s%s.%s' % (name + '.' if name else '', lang, ext))
        with open(path, 'w', encoding='utf-8') as f:
            f.write(text)
        paths.append(path)
    return paths
