# -*- coding: utf-8 -*-
"""Live tab sharing: receives the browser's MPEG-TS stream and plays it in Kodi.

The extension asks for a session through Kodi's own password protected JSON-RPC:
JSONRPC.NotifyAll {sender: "sharekodi", message: "live-start", data: {token, port}}.
Only then is a listener opened on the local network, for one WebSocket client that presents
the same one-time token. Its stream goes to udp://127.0.0.1:<port+1> on this device, which Kodi
plays as a realtime stream (Kodi treats only udp:// and rtp:// as realtime).

To the browser: {"kf": true} when Kodi opens the stream (send a keyframe now) and
{"tv": {"playing": bool}} every second.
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

WS_GUID = b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'   # fixed by the WebSocket standard (RFC 6455)
CONNECT_WAIT = 30.0           # seconds the listener waits for the browser, then closes
BIND_TRIES, BIND_WAIT = 10, 0.3   # an earlier session may still be letting go of the port
UDP_CHUNK = 348 * 188         # whole 188-byte TS packets per datagram, as large as UDP allows (65424 bytes).
                              # Only loopback, so no fragmentation. Android's ffmpeg has no reader thread, so
                              # the kernel's receive buffer is all there is, and it charges ~2.3 KB per datagram:
                              # 1316-byte datagrams filled it at half its size and a keyframe's tail was lost.
                              # FFmpeg reads up to 65536 bytes per datagram (udp.c, UDP_MAX_PKT_SIZE).
UDP_READ_TIMEOUT = 3.0        # seconds without data before Kodi's player stops by itself
                              # (without it the player waits forever on a dead stream and Kodi hangs)
UDP_RECV_BUFFER = 8 * 1024 * 1024   # asked of Kodi's reader (Android may grant less)
UDP_PACE_BPS = 20_000_000     # send to Kodi at most this fast: a keyframe sent in one burst overflows
                              # the TV's UDP receive buffer and the lost packets show as broken picture
UDP_PACE_SLEEP_MIN = 0.002    # seconds; shorter waits are saved up (the OS can't sleep that briefly)
TV_STATE_EVERY = 1.0          # seconds between {"tv": ...} messages
KEYFRAME_AFTER_PLAY = 0.5     # seconds after telling Kodi to play, ask the browser for a picture
CLIENT_SILENT_MAX = 10.0      # seconds without a byte from the browser: it is gone, end the session
                              # (the browser sends a picture at least every 200 ms)
REPLAY_CHECK_AFTER = 1.0      # seconds to wait after Kodi's player ran dry before reopening the stream,
                              # so a video the user started meanwhile is not replaced


def log(msg):
    if xbmc:
        xbmc.log('[ShareKodi live] %s' % msg, xbmc.LOGINFO)
    else:
        print('[live] %s' % msg)


def unmask(data, key):
    """XOR with the 4-byte WebSocket mask in one big-int operation (fast enough on a TV CPU)."""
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


def udp_drops(port):
    """Datagrams the kernel threw away because Kodi's UDP socket on this port was full
    (the last column of /proc/net/udp). None when the system does not let us read it."""
    try:
        with open('/proc/net/udp') as f:
            for line in f:
                cols = line.split()
                if len(cols) > 12 and cols[1].endswith(':%04X' % port):
                    return int(cols[-1])
    except (OSError, ValueError):
        pass
    return None


def close_socket(s):
    """On Linux close() alone does not wake a thread blocked in accept()/recv(), and the port
    stays taken until that call returns: shut it down first."""
    if not s:
        return
    for fn in (lambda: s.shutdown(socket.SHUT_RDWR), s.close):
        try:
            fn()
        except OSError:
            pass


class LiveSession(object):
    def __init__(self, token, port, play=None, stop=None, tv_state=None, is_busy=None):
        self.token = str(token)
        self.port = int(port)
        self.play, self.stop_player, self.tv_state, self.is_busy = play, stop, tv_state, is_busy
        self.url = 'udp://127.0.0.1:%d?timeout=%d&buffer_size=%d&overrun_nonfatal=1' % (
            self.port + 1, int(UDP_READ_TIMEOUT * 1e6), UDP_RECV_BUFFER)
        self.closed = False
        self.received = 0
        self.conn = None
        self.playing = False      # Kodi was told to play this session's stream
        self.next_send = 0.0      # pacing: when the next datagram may go
        self.lock = threading.Lock()
        self.udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            for attempt in range(BIND_TRIES):
                try:
                    self.lsock.bind(('0.0.0.0', self.port))
                    break
                except OSError:
                    if attempt == BIND_TRIES - 1:
                        raise
                    time.sleep(BIND_WAIT)
            self.lsock.listen(1)
            self.lsock.settimeout(CONNECT_WAIT)
        except OSError:
            close_socket(self.lsock)
            self.udp.close()
            raise
        threading.Thread(target=self.run, daemon=True).start()
        log('listening on %d' % self.port)

    def run(self):
        try:
            c, addr = self.lsock.accept()
            close_socket(self.lsock)  # one client per session
            if self.handshake(c):
                self.conn = c
                log('client %s connected' % addr[0])
                self.serve(c)
            else:
                c.close()
        except Exception as e:  # noqa: broad on purpose, logged; the session just ends
            log('session ended: %s' % e)
        finally:
            self.close()

    def handshake(self, c):
        c.settimeout(5)
        req = b''
        while b'\r\n\r\n' not in req:
            part = c.recv(4096)
            if not part or len(req) > 16384:
                return False
            req += part
        lines = req.split(b'\r\n\r\n')[0].decode('latin-1').split('\r\n')
        path = lines[0].split(' ')[1] if len(lines[0].split(' ')) > 2 else ''
        headers = dict((k.strip().lower(), v.strip()) for k, v in (l.split(':', 1) for l in lines[1:] if ':' in l))
        given = path.split('t=', 1)[1].split('&')[0] if 't=' in path else ''
        if not hmac.compare_digest(given.encode(), self.token.encode()) or 'sec-websocket-key' not in headers:
            c.sendall(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
            return False
        accept = base64.b64encode(hashlib.sha1(headers['sec-websocket-key'].encode() + WS_GUID).digest()).decode()
        c.sendall(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                   'Sec-WebSocket-Accept: %s\r\n\r\n' % accept).encode())
        c.settimeout(CLIENT_SILENT_MAX)
        c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        return True

    def send_text(self, obj):
        data = json.dumps(obj).encode()  # always under 126 bytes
        with self.lock:
            try:
                self.conn.sendall(bytes([0x81, len(data)]) + data)
            except OSError:
                pass

    def serve(self, c):
        last_state = 0.0
        binary = False    # the message in progress is binary (its continuation frames carry the stream too)
        while not self.closed:
            b1, b2 = read_exact(c, 2)
            op, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack('>H', read_exact(c, 2))[0]
            elif n == 127:
                n = struct.unpack('>Q', read_exact(c, 8))[0]
            key = read_exact(c, 4) if b2 & 0x80 else None
            payload = read_exact(c, n) if n else b''
            if key:
                payload = unmask(payload, key)
            if op == 0x8:   # close
                break
            if op in (0x1, 0x2):    # a new message: text or binary
                binary = op == 0x2
            elif op != 0x0:         # ping/pong, sent between a message's frames
                continue
            if not binary:          # Chrome splits large messages into a 0x2 frame and 0x0 continuations
                continue
            for i in range(0, len(payload), UDP_CHUNK):
                chunk = payload[i:i + UDP_CHUNK]
                self.pace(len(chunk))
                try:
                    self.udp.sendto(chunk, ('127.0.0.1', self.port + 1))
                except OSError:
                    pass
            if not self.received and self.play:
                threading.Thread(target=self.start_player, daemon=True).start()
            self.received += len(payload)
            now = time.time()
            if self.tv_state and now - last_state >= TV_STATE_EVERY:
                last_state = now
                state = self.tv_state()
                drops = udp_drops(self.port + 1)
                if drops is not None:
                    state['drops'] = drops
                self.send_text({'tv': state})

    def pace(self, nbytes):
        now = time.monotonic()
        self.next_send = max(self.next_send, now) + nbytes * 8.0 / UDP_PACE_BPS
        wait = self.next_send - time.monotonic() - nbytes * 8.0 / UDP_PACE_BPS
        if wait >= UDP_PACE_SLEEP_MIN:
            time.sleep(wait)

    def start_player(self):
        self.playing = True
        self.play(self.url)
        time.sleep(KEYFRAME_AFTER_PLAY)
        self.send_text({'kf': True})

    def replay(self):
        """Kodi's player gives up after UDP_READ_TIMEOUT without data (a long Wi-Fi stall):
        open the stream again, unless the user started something else meanwhile."""
        time.sleep(REPLAY_CHECK_AFTER)
        if self.closed:
            return
        if self.is_busy and self.is_busy():
            self.close()
            return
        log('stream ran dry, reopening')
        self.start_player()

    def close(self):
        if self.closed:
            return
        self.closed = True
        close_socket(self.lsock)
        close_socket(self.conn)
        self.udp.close()
        if self.stop_player and self.received:
            self.stop_player(self.url)
        log('session closed, %d bytes received' % self.received)


# ---------- Kodi glue ----------

_session = None
_lock = threading.Lock()


def _play(url):
    li = xbmcgui.ListItem(path=url, label='ShareKodi')
    li.setMimeType('video/mp2t')
    li.setContentLookup(False)
    xbmc.Player().play(url, li)


def _stop(url):
    """Stops Kodi's player if it plays our stream; compared by address and port only,
    as Kodi may report the URL with its options changed."""
    p = xbmc.Player()
    try:
        if p.isPlaying() and p.getPlayingFile().startswith(url.split('?')[0]):
            p.stop()
    except RuntimeError:
        pass


def _is_busy():
    try:
        return xbmc.Player().isPlaying()
    except RuntimeError:
        return False


if xbmc:
    class _Watch(xbmc.Player):
        """Kodi tells us how our stream's playback ended."""

        def onPlayBackStopped(self):  # the user stopped it on the TV: end the sharing too
            s = _session
            if s and s.playing and not s.closed:
                log('stopped on the TV')
                threading.Thread(target=s.close, daemon=True).start()

        def onPlayBackEnded(self):    # the stream ran dry
            s = _session
            if s and s.playing and not s.closed:
                threading.Thread(target=s.replay, daemon=True).start()

        onPlayBackError = onPlayBackEnded

_watch = None


def _tv_state():
    try:
        return {'playing': xbmc.Player().isPlayingVideo()}
    except RuntimeError:
        return {'playing': False}


def start(data):
    """Called on the live-start notification."""
    global _session, _watch
    token = str(data.get('token', ''))
    port = int(data.get('port', 0) or 0)
    if len(token) < 24 or not 1024 < port < 65000:
        return
    with _lock:
        if _session:
            _session.close()
        try:
            _watch = _watch or _Watch()
            _session = LiveSession(token, port, play=_play, stop=_stop, tv_state=_tv_state, is_busy=_is_busy)
        except Exception as e:  # noqa: shown on the TV, the browser only sees a timeout
            _session = None
            log('could not start: %s' % e)
            xbmcgui.Dialog().notification('ShareKodi', 'Canlı paylaşım başlatılamadı: %s' % e,
                                          xbmcgui.NOTIFICATION_ERROR, 6000, False)


def stop():
    with _lock:
        if _session:
            _session.close()
