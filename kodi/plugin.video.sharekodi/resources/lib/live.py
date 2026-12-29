# -*- coding: utf-8 -*-
"""Live tab sharing (prototype).

The browser extension asks for a session through Kodi's own password protected JSON-RPC:
JSONRPC.NotifyAll {sender: "sharekodi", message: "live-start", data: {token, port}}.
Only then does this open a listener on the local network, for one connection that must
present the same one-time token. The browser sends an MPEG-TS stream over WebSocket;
it is sent to udp://127.0.0.1:<port+1> on this device, which Kodi plays as a realtime stream.

Text frames go back to the browser: {"kf": true} when playback starts (send a keyframe now),
{"rx": n} for every frame (bytes received so far) and {"status": {...}} once a second, for the popup.
"""
import base64
import hashlib
import hmac
import json
import socket
import struct
import threading
import time

try:
    import xbmc
    import xbmcgui
except ImportError:  # standalone test
    xbmc = xbmcgui = None

# Every tuning value of live sharing on the Kodi side, in one place.
WS_GUID = b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'   # fixed by the WebSocket standard (RFC 6455)
IDLE_CLOSE = 30.0             # listener closes if nobody connects in this many seconds
HANDSHAKE_TIMEOUT = 5.0       # seconds for the browser to send its WebSocket request
HANDSHAKE_MAX = 16384         # bytes; a longer request is refused
MAX_FRAME = 8 * 1024 * 1024   # bytes; a longer WebSocket frame ends the session
BIND_TRIES = 10               # an earlier session may still be letting go of the port ...
BIND_WAIT = 0.3               # ... so try binding this many times, this many seconds apart
UDP_CHUNK = 7 * 188           # whole 188-byte TS packets per datagram (1316 bytes, fits any network)
UDP_SEND_BUFFER = 4 * 1024 * 1024
UDP_RECV_BUFFER = 8 * 1024 * 1024   # asked of Kodi's reader: a keyframe arrives as one burst
UDP_FIFO = 1000000                  # Kodi's (ffmpeg's) reader queue, in 188-byte packets
UDP_READ_TIMEOUT = 3.0        # seconds without data before Kodi's player gives up and stops by itself;
                              # without it the player waits forever on a dead stream and Kodi hangs
PLAY_AFTER = 0.2              # seconds of stream in flight before Kodi is told to play
KEYFRAME_AFTER = (0.4, 1.0)   # ask the browser for a keyframe this long after Kodi opens the stream
STATUS_EVERY = 1.0            # seconds between status reports (and watchdog checks)


def log(msg):
    if xbmc:
        xbmc.log('[ShareKodi live] %s' % msg, xbmc.LOGINFO)
    else:
        print('[live] %s' % msg)


def unmask(data, key):
    """XOR with the 4-byte mask, in one big-int operation (fast enough on a TV CPU)."""
    n = len(data)
    if not n:
        return data
    k = (key * (n // 4 + 1))[:n]
    return (int.from_bytes(data, 'big') ^ int.from_bytes(k, 'big')).to_bytes(n, 'big')


def read_exact(sock, n):
    buf = bytearray()
    while len(buf) < n:
        part = sock.recv(min(n - len(buf), 262144))
        if not part:
            raise ConnectionError('closed')
        buf += part
    return bytes(buf)


class Output(object):
    """Sends the stream to Kodi's player on this device. Kodi treats only udp:// and rtp:// as
    realtime (DVDInputStreamFFmpeg); an http:// stream goes through its file cache and buffers."""

    def __init__(self, port):
        self.port = port
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, UDP_SEND_BUFFER)
        # buffer_size: Android's default receive buffer drops part of a keyframe burst
        self.url = 'udp://127.0.0.1:%d?timeout=%d&buffer_size=%d&fifo_size=%d&overrun_nonfatal=1' % (
            port, int(UDP_READ_TIMEOUT * 1e6), UDP_RECV_BUFFER, UDP_FIFO)

    def write(self, data):
        for i in range(0, len(data), UDP_CHUNK):
            try:
                self.sock.sendto(data[i:i + UDP_CHUNK], ('127.0.0.1', self.port))
            except OSError:
                pass

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


class Watchdog(object):
    """Kodi never catches up on a live stream: after a stall it buffers and plays on from there
    (VideoPlayer::HandlePlaySpeed), so every Wi-Fi hiccup adds delay for good. Compare how far the
    player is behind the incoming stream with how far behind it was once settled; when that has
    grown by more than GROW seconds for 3 checks in a row, the stream is reopened (about a second of black)."""
    GROW = 1.0       # seconds of extra delay that count as falling behind
    CHECKS = 3       # ... for this many checks in a row
    SETTLE = 3.0     # seconds after (re)opening before the base delay is taken
    PAUSE = 15.0     # at most one reopen per this many seconds

    def __init__(self):
        self.t0 = None
        self.base = None
        self.opened = 0.0
        self.last_reopen = 0.0
        self.last_time = None
        self.slow = 0
        self.extra = 0.0

    def begin(self, now):
        self.t0 = self.opened = now

    def check(self, now, state):
        """True when the stream should be reopened."""
        t = state.get('time') or 0
        if not state.get('playing') or self.t0 is None or t <= 0:
            return False
        if self.last_time is not None and t <= self.last_time:
            return False  # player time not moving (paused, stalled): nothing to compare yet
        self.last_time = t
        behind = (now - self.t0) - t
        if self.base is None:
            if now - self.opened >= self.SETTLE:
                self.base = behind
            return False
        self.extra = max(0.0, behind - self.base)
        self.slow = self.slow + 1 if self.extra > self.GROW else 0
        if self.slow >= self.CHECKS and now - self.last_reopen >= self.PAUSE:
            self.base = None
            self.slow = 0
            self.extra = 0.0
            self.last_time = None
            self.opened = self.last_reopen = now
            return True
        return False


class LiveSession(object):
    """One sharing session: a LAN listener for one WebSocket client with the token."""

    def __init__(self, token, port, play=None, stop=None, player_state=None):
        self.token = str(token)
        self.port = int(port)
        self.play = play                  # play(url) -> starts Kodi's player
        self.stop_player = stop
        self.player_state = player_state  # () -> dict
        self.closed = False
        self.received = 0
        self.resyncs = 0
        self.conn = None
        self.send_lock = threading.Lock()
        self.lsock = None
        self.out = Output(self.port + 1)  # first: if this fails, no listener is left open
        try:
            self.lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            self.lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            for attempt in range(BIND_TRIES):
                try:
                    self.lsock.bind(('0.0.0.0', self.port))
                    break
                except OSError:
                    if attempt == BIND_TRIES - 1:
                        raise
                    time.sleep(BIND_WAIT)
            self.lsock.listen(1)
            self.lsock.settimeout(IDLE_CLOSE)
        except OSError:
            if self.lsock:
                self.lsock.close()
            self.out.close()
            raise
        threading.Thread(target=self.run, daemon=True).start()
        log('listening on %d' % self.port)

    def run(self):
        try:
            while not self.closed:
                try:
                    c, addr = self.lsock.accept()
                except socket.timeout:
                    log('nobody connected, closing')
                    break
                if self.handshake(c):
                    self.conn = c
                    self.lsock.close()  # one client per session
                    log('client %s connected' % addr[0])
                    self.serve(c)
                    break
                c.close()
        except Exception as e:  # noqa: broad on purpose, logged
            log('session error: %s' % e)
        finally:
            self.close()

    def handshake(self, c):
        try:
            c.settimeout(HANDSHAKE_TIMEOUT)
            req = b''
            while b'\r\n\r\n' not in req:
                part = c.recv(4096)
                if not part or len(req) > HANDSHAKE_MAX:
                    return False
                req += part
            head = req.split(b'\r\n\r\n')[0].decode('latin-1')
            lines = head.split('\r\n')
            path = lines[0].split(' ')[1] if len(lines[0].split(' ')) > 2 else ''
            headers = {}
            for line in lines[1:]:
                if ':' in line:
                    k, v = line.split(':', 1)
                    headers[k.strip().lower()] = v.strip()
            given = path.split('t=', 1)[1].split('&')[0] if 't=' in path else ''
            if not hmac.compare_digest(given.encode(), self.token.encode()) or 'sec-websocket-key' not in headers:
                c.sendall(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
                return False
            accept = base64.b64encode(hashlib.sha1(headers['sec-websocket-key'].encode() + WS_GUID).digest()).decode()
            c.sendall(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                       'Sec-WebSocket-Accept: %s\r\n\r\n' % accept).encode())
            c.settimeout(None)
            c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            return True
        except (OSError, IndexError, ValueError):
            return False

    def send_text(self, obj):
        data = json.dumps(obj).encode()
        head = bytes([0x81, len(data)]) if len(data) < 126 else bytes([0x81, 126]) + struct.pack('>H', len(data))
        with self.send_lock:
            try:
                self.conn.sendall(head + data)
            except OSError:
                pass

    def serve(self, c):
        started = False
        last_status = time.time()
        watch = Watchdog()
        while not self.closed:
            b1, b2 = read_exact(c, 2)
            op = b1 & 0x0F
            n = b2 & 0x7F
            if n == 126:
                n = struct.unpack('>H', read_exact(c, 2))[0]
            elif n == 127:
                n = struct.unpack('>Q', read_exact(c, 8))[0]
            if n > MAX_FRAME:
                raise ValueError('frame too big')
            key = read_exact(c, 4) if b2 & 0x80 else None
            payload = read_exact(c, n) if n else b''
            if key:
                payload = unmask(payload, key)
            if op == 0x8:  # close
                break
            if op == 0x9:  # ping
                with self.send_lock:
                    c.sendall(bytes([0x8A, len(payload)]) + payload)
                continue
            if op not in (0x0, 0x2):
                continue
            self.received += len(payload)
            self.out.write(payload)
            now = time.time()
            if not started:
                started = True
                watch.begin(now)
                if self.play:
                    threading.Thread(target=self.start_player, daemon=True).start()
            # every frame is acknowledged: the browser measures the queue end to end from this, and
            # waits for it to drain before it sends again, so the last frame must be acknowledged too
            self.send_text({'rx': self.received})
            if now - last_status >= STATUS_EVERY:
                last_status = now
                state = self.player_state() if self.player_state else {}
                if watch.check(now, state) and self.play:
                    self.resyncs += 1
                    log('delay grew, reopening the stream')
                    threading.Thread(target=self.start_player, daemon=True).start()
                state['rx'] = self.received
                state['extra'] = round(watch.extra, 1)
                state['resyncs'] = self.resyncs
                self.send_text({'status': state})

    def start_player(self):
        time.sleep(PLAY_AFTER)
        self.play(self.out.url)
        # Kodi joins the UDP stream whenever it opens it: ask for a fresh picture then.
        for delay in KEYFRAME_AFTER:
            time.sleep(delay)
            self.send_text({'kf': True})

    def close(self):
        if self.closed:
            return
        self.closed = True
        for s in (self.lsock, self.conn):
            if not s:
                continue
            try:
                # on Linux close() alone does not wake a thread blocked in accept()/recv(),
                # and the port stays taken until that call returns
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                s.close()
            except OSError:
                pass
        self.out.close()
        if self.stop_player and self.received:
            self.stop_player(self.out.url)
        log('session closed, %d bytes received' % self.received)


# ---------- Kodi glue ----------

_session = None
_lock = threading.Lock()


def _play(url):
    li = xbmcgui.ListItem(path=url, label='ShareKodi')
    li.setMimeType('video/mp2t')
    li.setContentLookup(False)
    li.setInfo('video', {'title': 'ShareKodi'})
    xbmc.Player().play(url, li)


def _stop(url):
    """Stops Kodi's player if it is playing our stream. Compared by address and port only:
    Kodi may report the URL with its options reordered or dropped."""
    p = xbmc.Player()
    ours = url.split('?')[0]
    try:
        if p.isPlaying() and p.getPlayingFile().startswith(ours):
            p.stop()
    except RuntimeError:
        pass


def _state():
    p = xbmc.Player()
    try:
        playing = p.isPlayingVideo()
        return {'playing': playing, 'time': p.getTime() if playing else 0}
    except RuntimeError:
        return {'playing': False}


def start(data):
    """Called on the live-start notification."""
    global _session
    token = str(data.get('token', ''))
    port = int(data.get('port', 0) or 0)
    if len(token) < 24 or not 1024 < port < 65000:
        return
    with _lock:
        if _session and not _session.closed:
            _session.close()
        try:
            _session = LiveSession(token, port, play=_play, stop=_stop, player_state=_state)
        except Exception as e:  # noqa: shown on the TV, the browser only sees a timeout
            _session = None
            log('could not start: %s' % e)
            xbmcgui.Dialog().notification('ShareKodi', 'Canlı paylaşım başlatılamadı: %s' % e, xbmcgui.NOTIFICATION_ERROR, 6000, False)
            return
    xbmcgui.Dialog().notification('ShareKodi', 'Canlı paylaşım bekleniyor', xbmcgui.NOTIFICATION_INFO, 2000, False)


def stop():
    with _lock:
        if _session:
            _session.close()
