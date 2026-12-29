// Live sharing core: MediaStream (tab video + audio) -> WebCodecs H.264 + AAC -> MPEG-TS -> WebSocket.
// Used by the offscreen document (real tab capture) and by the local test page (canvas + tone).
//
// Integrity rules (see research/ekran-paylasimi.md, section 6):
// - frames are drawn into a fixed-size canvas, so the encoder never sees a size change;
// - a frame is re-sent at least every 100 ms, so the stream never goes quiet;
// - when the socket backs up, nothing is encoded until it drains; nothing already encoded is dropped,
//   so no keyframe is needed to resume (keyframes are 10-20x larger and would clog it again);
// - audio and video timestamps come from one clock (performance.now() since start).

/* global TsMuxer */

const LIVE_DEFAULTS = { width: 1280, height: 720, fps: 30, videoBitrate: 3_000_000, minBitrate: 800_000, audioBitrate: 128_000, gop: 60 };

class LiveSender {
  constructor(stream, wsUrl, opts = {}, onStatus = () => {}) {
    this.stream = stream;
    this.wsUrl = wsUrl;
    this.o = { ...LIVE_DEFAULTS, ...opts };
    this.onStatus = onStatus;
    this.mux = new TsMuxer();
    this.stopped = false;
    this.wantKey = true;
    this.congested = false;
    this.frameNo = 0;
    this.lastEncode = 0;
    this.stats = { sentBytes: 0, frames: 0, keyframes: 0, skipped: 0, audioFrames: 0, helper: null };
    this.ackRx = null;       // bytes the helper says it has received
    this.bitrate = this.o.videoBitrate;
    this.calmSince = 0;
  }

  now() { return (performance.now() - this.t0) * 1000; } // microseconds since start

  async start() {
    const o = this.o;
    const video = {
      codec: 'avc1.4D4028', width: o.width, height: o.height, bitrate: o.videoBitrate, framerate: o.fps,
      latencyMode: 'realtime', bitrateMode: 'constant', hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' }
    };
    if (!(await VideoEncoder.isConfigSupported(video)).supported) {
      video.hardwareAcceleration = 'no-preference';
      if (!(await VideoEncoder.isConfigSupported(video)).supported) throw new Error('H.264 encoder not available');
    }
    this.ws = new WebSocket(this.wsUrl);
    this.ws.binaryType = 'arraybuffer';
    await new Promise((ok, fail) => {
      this.ws.onopen = ok;
      this.ws.onerror = () => fail(new Error('socket'));
      setTimeout(() => fail(new Error('socket timeout')), 3000);
    });
    this.ws.onmessage = e => this.fromHelper(e.data);
    this.ws.onclose = () => this.stop('closed');

    this.t0 = performance.now();
    this.canvas = new OffscreenCanvas(o.width, o.height);
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, o.width, o.height);

    this.venc = new VideoEncoder({
      output: (chunk) => this.videoOut(chunk),
      error: e => this.stop('video encoder: ' + e.message)
    });
    this.videoConfig = video;
    this.venc.configure(video);

    const [vt] = this.stream.getVideoTracks();
    const [at] = this.stream.getAudioTracks();
    vt.addEventListener('ended', () => this.stop('ended'));
    this.readVideo(new MediaStreamTrackProcessor({ track: vt }).readable.getReader());
    this.keepAlive = setInterval(() => {
      if (performance.now() - this.lastEncode > 100) this.encodeCanvas();
      this.fillSilence();
    }, 50);

    if (at) {
      const s = at.getSettings();
      this.audioRate = s.sampleRate || 48000;
      this.audioChannels = Math.min(2, s.channelCount || 2);
      this.aenc = new AudioEncoder({
        output: (chunk) => this.audioOut(chunk),
        error: e => this.stop('audio encoder: ' + e.message)
      });
      this.aenc.configure({ codec: 'mp4a.40.2', sampleRate: this.audioRate, numberOfChannels: this.audioChannels, bitrate: o.audioBitrate, aac: { format: 'adts' } });
      this.lastAudioAt = performance.now();
      this.readAudio(new MediaStreamTrackProcessor({ track: at }).readable.getReader());
    }
    this.statusTimer = setInterval(() => this.report(), 1000);
  }

  async readVideo(reader) {
    while (!this.stopped) {
      const { value: frame, done } = await reader.read();
      if (done) break;
      this.draw(frame);
      frame.close();
      if (performance.now() - this.lastEncode >= 1000 / this.o.fps - 3) this.encodeCanvas();
    }
  }

  // letterboxed into the fixed output size
  draw(frame) {
    const { width: W, height: H } = this.o;
    const fw = frame.displayWidth, fh = frame.displayHeight;
    const k = Math.min(W / fw, H / fh);
    const w = Math.round(fw * k), h = Math.round(fh * k);
    if (w !== W || h !== H) { this.ctx.fillStyle = '#000'; this.ctx.fillRect(0, 0, W, H); }
    this.ctx.drawImage(frame, (W - w) >> 1, (H - h) >> 1, w, h);
  }

  encodeCanvas() {
    if (this.stopped || !this.venc || this.venc.state !== 'configured') return;
    this.lastEncode = performance.now();
    if (this.checkBackpressure()) { this.stats.skipped++; return; }
    // a frame skipped before encoding leaves the stream intact: the next one refers to the last sent
    if (this.venc.encodeQueueSize > 2) { this.stats.skipped++; return; }
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(this.now()) });
    const key = this.wantKey || this.frameNo % this.o.gop === 0;
    this.venc.encode(frame, { keyFrame: key });
    frame.close();
    if (key) { this.wantKey = false; this.frameNo = 0; }
    this.frameNo++;
  }

  // Bytes sent but not yet at the TV: the browser's queue plus both operating systems' socket buffers.
  inFlight() {
    // no acknowledgement for a second and nothing left here: don't wait on it forever
    if (this.ackRx == null || performance.now() - this.ackAt > 1000) return this.ws.bufferedAmount;
    return Math.max(this.ws.bufferedAmount, this.stats.sentBytes - this.ackRx);
  }

  // Queue in milliseconds at the current bit rate.
  queueMs() {
    return Math.round(this.inFlight() * 8 / (this.bitrate + this.o.audioBitrate) * 1000);
  }

  // Wi-Fi can't keep up: stop encoding until the queue drains and lower the bit rate.
  // Every 5 calm seconds the bit rate goes back up by a quarter.
  checkBackpressure() {
    const ms = this.queueMs();
    const now = performance.now();
    if (!this.congested && ms > 250) {
      this.congested = true;
      this.setBitrate(this.bitrate * 0.7);
    } else if (this.congested && ms < 60) {
      this.congested = false;
      this.calmSince = now;
    } else if (!this.congested && this.calmSince && now - this.calmSince > 5000 && this.bitrate < this.o.videoBitrate) {
      this.calmSince = now;
      this.setBitrate(this.bitrate * 1.25);
    }
    return this.congested;
  }

  setBitrate(b) {
    b = Math.round(Math.max(this.o.minBitrate, Math.min(this.o.videoBitrate, b)));
    if (b === this.bitrate) return;
    this.bitrate = b;
    try { this.venc.configure({ ...this.videoConfig, bitrate: b }); } catch { /* keep the old rate */ }
    this.wantKey = true;
  }

  videoOut(chunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const key = chunk.type === 'key';
    if (key) this.stats.keyframes++;
    this.stats.frames++;
    this.mux.video(data, chunk.timestamp, key);
    this.flush();
  }

  async readAudio(reader) {
    while (!this.stopped) {
      const { value: data, done } = await reader.read();
      if (done) break;
      this.lastAudioAt = performance.now();
      if (this.congested || !this.aenc || this.aenc.state !== 'configured') { data.close(); continue; }
      // Our own timestamps: one clock with the video, continuous between chunks.
      const dur = data.numberOfFrames / data.sampleRate * 1e6;
      const arrived = this.now() - dur;
      if (this.audioNext == null || Math.abs(arrived - this.audioNext) > 200_000) this.audioNext = Math.max(0, arrived);
      const copy = this.retime(data, this.audioNext);
      data.close();
      this.audioNext += dur;
      this.aenc.encode(copy);
      copy.close();
    }
  }

  // Kodi treats a gap in the audio as a stall and starts buffering (VideoPlayer, realtime streams),
  // so when the tab has sent no sound at all for 300 ms the gap is filled with silence.
  // Not sooner: tab audio normally arrives some 100 ms late, and filling that would push the sound back.
  fillSilence() {
    if (this.stopped || this.congested || !this.aenc || this.aenc.state !== 'configured') return;
    if (performance.now() - this.lastAudioAt < 300) return;
    if (this.audioNext == null) this.audioNext = Math.max(0, this.now() - 300_000);
    const gap = this.now() - this.audioNext;
    if (gap < 50_000) return;
    const n = Math.round(gap / 1e6 * this.audioRate);
    const silence = new AudioData({
      format: 'f32-planar', sampleRate: this.audioRate, numberOfFrames: n, numberOfChannels: this.audioChannels,
      timestamp: Math.round(this.audioNext), data: new Float32Array(n * this.audioChannels)
    });
    this.audioNext += n / this.audioRate * 1e6;
    this.aenc.encode(silence);
    silence.close();
  }

  // AudioData with a new timestamp, down-mixed to at most two channels.
  retime(data, ts) {
    const ch = this.audioChannels, n = data.numberOfFrames;
    const planes = new Float32Array(n * ch);
    for (let c = 0; c < ch; c++) {
      data.copyTo(planes.subarray(c * n, (c + 1) * n), { planeIndex: Math.min(c, data.numberOfChannels - 1), format: 'f32-planar' });
    }
    return new AudioData({ format: 'f32-planar', sampleRate: data.sampleRate, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round(ts), data: planes });
  }

  audioOut(chunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.stats.audioFrames++;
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
    if (typeof data !== 'string') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (typeof m.rx === 'number') { this.ackRx = m.rx; this.ackAt = performance.now(); }
    if (m.kf) this.wantKey = true;              // the TV started playing: give it a picture now
    if (m.status) this.stats.helper = m.status; // bytes received, player state
  }

  report() {
    const s = this.stats;
    const kbps = Math.round((s.sentBytes - (this.prevBytes || 0)) * 8 / 1000);
    this.prevBytes = s.sentBytes;
    const fps = s.frames - (this.prevFrames || 0);
    this.prevFrames = s.frames;
    this.onStatus({ state: 'live', kbps, fps, keyframes: s.keyframes, skipped: s.skipped, queueMs: this.queueMs(), target: this.bitrate, audio: !!this.aenc, helper: s.helper });
  }

  stop(reason = 'stopped') {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.keepAlive);
    clearInterval(this.statusTimer);
    try { this.venc?.close(); } catch { /* already closed */ }
    try { this.aenc?.close(); } catch { /* already closed */ }
    this.stream.getTracks().forEach(t => t.stop());
    try { this.ws?.close(); } catch { /* already closed */ }
    this.onStatus({ state: 'stopped', reason });
  }
}
