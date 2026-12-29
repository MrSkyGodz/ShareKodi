# -*- coding: utf-8 -*-
"""Live tab sharing (prototype).

The browser extension asks for a session through Kodi's own password protected JSON-RPC:
JSONRPC.NotifyAll {sender: "sharekodi", message: "live-start", data: {token, port, mode}}.
Only then does this open a listener on the local network, for one connection that must
present the same one-time token. The browser sends an MPEG-TS stream over WebSocket;
it is handed to Kodi's player on this device only:

  mode "udp":  sent to udp://127.0.0.1:<port+1>, Kodi opens that (realtime path);
  mode "http": served at http://127.0.0.1:<port+1>/live.ts.

Text frames go back to the browser: {"kf": true} when playback starts (send a keyframe now)
and {"status": {...}} once a second (bytes received, player state), for the popup.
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

WS_GUID = b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
IDLE_CLOSE = 30.0        # listener closes if nobody connects in this many seconds
UDP_CHUNK = 7 * 188      # whole TS packets per datagram
MAX_FRAME = 8 * 1024 * 1024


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
    """Where the received stream goes on this device."""

    def __init__(self, mode, port):
        self.mode = mode
        self.port = port
        self.lock = threading.Lock()
        self.clients = []
        self.requests = []   # first lines of Kodi's requests, for the popup (HTTP mode)
        if mode == 'udp':
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4 * 1024 * 1024)
            # buffer_size: a keyframe arrives as one burst; Android's default receive buffer drops part of it
            self.url = 'udp://127.0.0.1:%d?buffer_size=8388608&fifo_size=1000000&overrun_nonfatal=1' % port
        else:
            self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self.srv.bind(('127.0.0.1', 0))  # any free port: a fixed one may still be held by an earlier session
            self.srv.listen(2)
            self.url = 'http://127.0.0.1:%d/live.ts' % self.srv.getsockname()[1]
            threading.Thread(target=self.accept, daemon=True).start()
        self.on_client = None

    def accept(self):
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            try:
                c.settimeout(5)
                req = c.recv(4096)  # the request; any path gets the stream
                line = req.split(b'\r\n', 1)[0].decode('latin-1')[:60]
                self.requests = (self.requests + [line])[-4:]
                log('kodi request: %s' % line)
                c.sendall(b'HTTP/1.0 200 OK\r\nContent-Type: video/mp2t\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n')
                if line.startswith('HEAD'):
                    c.close()
                    continue
                c.settimeout(None)
                c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except OSError:
                c.close()
                continue
            with self.lock:
                self.clients.append(c)
            if self.on_client:
                self.on_client()

    def write(self, data):
        if self.mode == 'udp':
            for i in range(0, len(data), UDP_CHUNK):
                try:
                    self.sock.sendto(data[i:i + UDP_CHUNK], ('127.0.0.1', self.port))
                except OSError:
                    pass
            return
        with self.lock:
            for c in list(self.clients):
                try:
                    c.sendall(data)
                except OSError:
                    self.clients.remove(c)
                    c.close()

    def close(self):
        try:
            if self.mode == 'udp':
                self.sock.close()
            else:
                self.srv.close()
                with self.lock:
                    for c in self.clients:
                        c.close()
        except OSError:
            pass


class LiveSession(object):
    """One sharing session: a LAN listener for one WebSocket client with the token."""

    def __init__(self, token, port, mode='udp', play=None, stop=None, player_state=None):
        self.token = str(token)
        self.port = int(port)
        self.mode = 'http' if mode == 'http' else 'udp'
        self.play = play                  # play(url) -> starts Kodi's player
        self.stop_player = stop
        self.player_state = player_state  # () -> dict
        self.closed = False
        self.received = 0
        self.conn = None
        self.send_lock = threading.Lock()
        self.lsock = None
        self.out = Output(self.mode, self.port + 1)  # first: if this fails, no listener is left open
        try:
            self.lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            self.lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            for attempt in range(10):  # an earlier session may still be letting go of the port
                try:
                    self.lsock.bind(('0.0.0.0', self.port))
                    break
                except OSError:
                    if attempt == 9:
                        raise
                    time.sleep(0.3)
            self.lsock.listen(1)
            self.lsock.settimeout(IDLE_CLOSE)
        except OSError:
            if self.lsock:
                self.lsock.close()
            self.out.close()
            raise
        threading.Thread(target=self.run, daemon=True).start()
        log('listening on %d (%s)' % (self.port, self.mode))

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
            c.settimeout(5)
            req = b''
            while b'\r\n\r\n' not in req:
                part = c.recv(4096)
                if not part or len(req) > 16384:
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
        self.out.on_client = lambda: self.send_text({'kf': True})
        last_status = last_ack = time.time()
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
            if not started:
                started = True
                if self.play:
                    threading.Thread(target=self.start_player, daemon=True).start()
            now = time.time()
            if now - last_ack >= 0.1:
                # how much has really arrived: the browser measures the queue end to end from this
                last_ack = now
                self.send_text({'rx': self.received})
            if now - last_status >= 1.0:
                last_status = now
                state = self.player_state() if self.player_state else {}
                state['rx'] = self.received
                state['mode'] = self.mode
                if self.mode == 'http':
                    state['req'] = list(self.out.requests)
                    state['clients'] = len(self.out.clients)
                self.send_text({'status': state})

    def start_player(self):
        time.sleep(0.2)  # a few packets in flight first
        self.play(self.out.url)
        if self.mode == 'udp':
            # Kodi joins the UDP stream whenever it opens it: ask for a fresh picture then.
            for delay in (0.4, 1.0):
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
    p = xbmc.Player()
    try:
        if p.isPlaying() and p.getPlayingFile().split('?')[0] == url.split('?')[0]:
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
            _session = LiveSession(token, port, data.get('mode', 'udp'), _play, _stop, _state)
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
