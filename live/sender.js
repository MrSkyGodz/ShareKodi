// Live tab sharing: tab video + audio -> WebCodecs H.264 + AAC -> MPEG-TS (ts.js) -> WebSocket to the Kodi helper.
//
// Sync: both tracks are on the page clock (performance.now). Video frames are stamped when they
// arrive: Chrome's video timestamps start from a different point, and its first frame can come late,
// so measuring an offset there was off by up to 200 ms. Audio keeps the spacing of Chrome's own
// timestamps (so the sound stays gapless), moved onto the page clock by their offset. Chrome hands
// over the first chunks in a burst, so the offset is taken from the chunk that arrived soonest.
// One rule when the Wi-Fi can't keep up: new video frames are skipped (before encoding, so the
// stream stays valid). Audio is never skipped.

/* global TsMuxer */

const LIVE = {
  width: 1280, height: 720,          // fixed output size; the tab is letterboxed into it
  videoCodec: 'avc1.4D4028',         // H.264 Main profile, level 4.0: every TV decoder plays it
  videoBitrate: 3_000_000,
  keyframeEveryMs: 2000,             // a player joining mid-stream waits at most this long for a picture
  repeatAfterMs: 200,                // a still tab sends no frames: send the last picture again after this long
  minFrameGapUs: 1000,               // frames closer than this would share a 90 kHz MPEG-TS tick
  audioBitrate: 128_000,
  maxBacklogBytes: 400_000,          // more than this waiting in the socket (about 1 s): skip new video frames
  socketTimeoutMs: 3000,
  statusMs: 1000
};

class LiveSender {
  constructor(stream, wsUrl, onStatus = () => {}) {
    this.stream = stream;
    this.wsUrl = wsUrl;
    this.onStatus = onStatus;
    this.mux = new TsMuxer();
    this.stopped = false;
    this.audioOffset = -Infinity; // Chrome's audio timestamp minus the page clock, least delayed chunk so far
    this.lastKeyAt = -Infinity;  // stream time of the last keyframe
    this.wantKey = true;
    this.stats = { sentBytes: 0, frames: 0, skipped: 0, audioChunks: 0, tv: null };
  }

  async start() {
    const video = {
      codec: LIVE.videoCodec, width: LIVE.width, height: LIVE.height, bitrate: LIVE.videoBitrate,
      latencyMode: 'realtime', bitrateMode: 'constant', hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' }
    };
    if (!(await VideoEncoder.isConfigSupported(video)).supported) video.hardwareAcceleration = 'no-preference';

    this.ws = new WebSocket(this.wsUrl);
    this.ws.binaryType = 'arraybuffer';
    try {
      await new Promise((ok, fail) => {
        this.ws.onopen = ok;
        this.ws.onerror = () => fail(new Error('socket'));
        this.openTimer = setTimeout(() => fail(new Error('socket timeout')), LIVE.socketTimeoutMs);
      });
    } catch (e) {
      // a late open would take the helper's only client slot from the next attempt
      this.ws.onopen = this.ws.onerror = null;
      this.ws.close();
      throw e;
    } finally {
      clearTimeout(this.openTimer);
    }
    this.ws.onmessage = e => this.fromHelper(e.data);
    this.ws.onclose = () => this.stop('closed');

    this.canvas = new OffscreenCanvas(LIVE.width, LIVE.height);
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.t0 = performance.now() * 1000;  // stream time 0, on the page clock (µs)
    this.venc = new VideoEncoder({ output: c => this.videoOut(c), error: e => this.stop('video: ' + e.message) });
    this.venc.configure(video);
    this.aenc = new AudioEncoder({ output: c => this.audioOut(c), error: e => this.stop('audio: ' + e.message) });

    const [vt] = this.stream.getVideoTracks();
    const [at] = this.stream.getAudioTracks();
    vt.addEventListener('ended', () => this.stop('ended'));
    this.readVideo(new MediaStreamTrackProcessor({ track: vt }).readable.getReader());
    if (at) this.readAudio(new MediaStreamTrackProcessor({ track: at }).readable.getReader());
    this.repeatTimer = setInterval(() => this.repeatStill(), LIVE.repeatAfterMs);
    this.statusTimer = setInterval(() => this.report(), LIVE.statusMs);
  }

  // Chrome's audio timestamp -> stream time (µs) on the page clock. Null for sound from before the start.
  audioTime(ts) {
    // a chunk can only arrive after it was captured, so the largest offset seen is the closest to the truth
    this.audioOffset = Math.max(this.audioOffset, ts - performance.now() * 1000);
    const t = ts - this.audioOffset - this.t0;
    return t < 0 ? null : t;
  }

  async readVideo(reader) {
    while (!this.stopped) {
      const { value: frame, done } = await reader.read();
      if (done) break;
      const t = performance.now() * 1000 - this.t0;
      this.draw(frame);
      frame.close();
      this.encode(t);
    }
  }

  // A still tab sends no frames, and Kodi takes a silent video stream for a stall: repeat the last picture.
  repeatStill() {
    if (this.lastT == null || performance.now() - this.lastWall < LIVE.repeatAfterMs) return;
    this.encode(this.lastT + (performance.now() - this.lastWall) * 1000);
  }

  draw(frame) {
    const W = LIVE.width, H = LIVE.height;
    const k = Math.min(W / frame.displayWidth, H / frame.displayHeight);
    const w = Math.round(frame.displayWidth * k), h = Math.round(frame.displayHeight * k);
    if (w !== W || h !== H) { this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, W, H); }
    this.ctx.drawImage(frame, (W - w) >> 1, (H - h) >> 1, w, h);
  }

  encode(t) {
    if (this.stopped || this.venc.state !== 'configured') return;
    // a repeated picture may be stamped later than a real frame that was still on its way: keep time moving forward
    if (this.lastT != null && t < this.lastT + LIVE.minFrameGapUs) return;
    this.lastT = t;
    this.lastWall = performance.now();
    if (this.ws.bufferedAmount > LIVE.maxBacklogBytes) { this.stats.skipped++; return; }
    const key = this.wantKey || t - this.lastKeyAt >= LIVE.keyframeEveryMs * 1000;
    if (key) { this.wantKey = false; this.lastKeyAt = t; }
    const vf = new VideoFrame(this.canvas, { timestamp: Math.round(t) });
    this.venc.encode(vf, { keyFrame: key });
    vf.close();
  }

  async readAudio(reader) {
    while (!this.stopped) {
      const { value: data, done } = await reader.read();
      if (done) break;
      const t = this.audioTime(data.timestamp);
      if (t !== null && this.aenc.state !== 'closed') {
        if (this.aenc.state === 'unconfigured') {
          this.aenc.configure({ codec: 'mp4a.40.2', sampleRate: data.sampleRate, numberOfChannels: data.numberOfChannels,
            bitrate: LIVE.audioBitrate, aac: { format: 'adts' } });
        }
        const copy = withTimestamp(data, t);
        this.aenc.encode(copy);
        copy.close();
      }
      data.close();
    }
  }

  videoOut(chunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.stats.frames++;
    this.mux.video(data, chunk.timestamp, chunk.type === 'key');
    this.flush();
  }

  audioOut(chunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.stats.audioChunks++;
    this.mux.audio(data, chunk.timestamp);
    this.flush();
  }

  flush() {
    const buf = this.mux.take();
    if (!buf.length || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(buf);
    this.stats.sentBytes += buf.length;
  }

  fromHelper(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.kf) this.wantKey = true;      // Kodi just opened the stream: give it a picture now
    if (m.tv) this.stats.tv = m.tv;     // { playing }
  }

  report() {
    const s = this.stats;
    const kbps = Math.round((s.sentBytes - (this.prevBytes || 0)) * 8 / 1000);
    const fps = s.frames - (this.prevFrames || 0);
    this.prevBytes = s.sentBytes;
    this.prevFrames = s.frames;
    this.onStatus({ state: 'live', fps, kbps, skipped: s.skipped, tv: s.tv });
  }

  stop(reason = 'stopped') {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.repeatTimer);
    clearInterval(this.statusTimer);
    for (const enc of [this.venc, this.aenc]) { try { enc?.close(); } catch { /* already closed */ } }
    this.stream.getTracks().forEach(t => t.stop());
    try { this.ws?.close(); } catch { /* already closed */ }
    this.onStatus({ state: 'stopped', reason });
  }
}

// AudioData's timestamp is read-only: copy it with a new one (same samples, same layout).
function withTimestamp(data, t) {
  const n = data.numberOfFrames, ch = data.numberOfChannels;
  const planes = new Float32Array(n * ch);
  for (let c = 0; c < ch; c++) data.copyTo(planes.subarray(c * n, (c + 1) * n), { planeIndex: c, format: 'f32-planar' });
  return new AudioData({ format: 'f32-planar', sampleRate: data.sampleRate, numberOfFrames: n, numberOfChannels: ch,
    timestamp: Math.round(t), data: planes });
}
