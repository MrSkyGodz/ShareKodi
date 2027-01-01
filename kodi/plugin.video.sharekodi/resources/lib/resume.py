# -*- coding: utf-8 -*-
"""Rules of the resume positions and the sleep timer. No xbmc here, so it can be tested alone."""
import hashlib
import json
import os

MIN_POSITION = 30.0     # seconds: less than this is not worth resuming
DONE = 0.95             # of the duration: watched to the end
MAX_ENTRIES = 200
TITLE_SLACK = 2.0       # seconds: videos can share a title, rarely a length too
MAX_SLEEP = 600         # minutes


def key_for(url, title):
    """A playlist sent as text has no address: its title stands in. '' = don't track."""
    kind, value = ('url', url) if url else ('title', title)
    if not value:
        return ''
    # hashed: addresses can carry access tokens
    return '%s:%s' % (kind, hashlib.sha1(value.encode('utf-8', 'replace')).hexdigest())


def load(path):
    """{key: [position, duration]}, oldest first."""
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(data, f)
    os.replace(path + '.tmp', path)


def save(path, key, position, total):
    if not key or total <= 0:
        return
    finished = position >= DONE * total
    if not finished and position <= MIN_POSITION:
        return
    data = load(path)
    if data.pop(key, None) is None and finished:
        return
    if not finished:
        data[key] = [int(position), int(total)]  # re-inserted: newest last
        for old in list(data)[:-MAX_ENTRIES]:
            del data[old]
    _write(path, data)


def lookup(path, key, total):
    """The second to continue from, or 0."""
    entry = load(path).get(key)
    if not entry or total <= 0 or entry[0] >= DONE * total:
        return 0
    if key.startswith('title:') and abs(entry[1] - total) > TITLE_SLACK:
        return 0
    return entry[0]


def clock(seconds):
    hours, rest = divmod(int(seconds), 3600)
    minutes, seconds = divmod(rest, 60)
    return ('%d:%02d:%02d' % (hours, minutes, seconds)) if hours else '%d:%02d' % (minutes, seconds)


def sleep_minutes(payload):
    """0..600 (0 = cancel), or None when it isn't a valid request."""
    minutes = payload.get('minutes') if isinstance(payload, dict) else None
    if type(minutes) is not int or not 0 <= minutes <= MAX_SLEEP:  # type(): True is not a number here
        return None
    return minutes


class SleepTimer:
    """One deadline; a new one replaces the old."""

    def __init__(self):
        self.deadline, self.warned = None, False

    def set(self, minutes, now):
        self.deadline = now + minutes * 60 if minutes else None
        self.warned = minutes <= 1  # "set: 1 min" already says it

    def tick(self, now):
        """'warn' a minute before, 'stop' when due, otherwise None."""
        if self.deadline is None:
            return None
        if now >= self.deadline:
            self.deadline = None
            return 'stop'
        if not self.warned and self.deadline - now <= 60:
            self.warned = True
            return 'warn'
        return None
