// Live sharing core: MediaStream (tab video + audio) -> WebCodecs H.264 + AAC -> MPEG-TS -> WebSocket.
// Used by the offscreen document (real tab capture) and by the local test page (canvas + tone).
//
// Integrity rules (see research/ekran-paylasimi.md, section 6):
// - frames are drawn into a fixed-size canvas, so the encoder never sees a size change;
// - a frame is re-sent at least every 100 ms, so the stream never goes quiet;
// - when the socket backs up, nothing is encoded until it drains, then a keyframe restarts the picture
//   (whole pictures are skipped, never parts of one: no smearing or green blocks);
// - audio and video timestamps come from one clock (performance.now() since start).

/* global TsMuxer */

const LIVE_DEFAULTS = { width: 1280, height: 720, fps: 30, videoBitrate: 4_000_000, audioBitrate: 128_000, gop: 60 };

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
    this.lastFrame = null;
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
      setTimeout(() => fail(new Error('socket timeout')), 8000);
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
    this.venc.configure(video);

    const [vt] = this.stream.getVideoTracks();
    const [at] = this.stream.getAudioTracks();
    vt.addEventListener('ended', () => this.stop('ended'));
    this.readVideo(new MediaStreamTrackProcessor({ track: vt }).readable.getReader());
    this.keepAlive = setInterval(() => {
      if (performance.now() - this.lastEncode > 100) this.encodeCanvas();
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
    if (this.venc.encodeQueueSize > 2) { this.stats.skipped++; this.wantKey = true; return; }
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(this.now()) });
    const key = this.wantKey || this.frameNo % this.o.gop === 0;
    this.venc.encode(frame, { keyFrame: key });
    frame.close();
    if (key) { this.wantKey = false; this.frameNo = 0; }
    this.frameNo++;
  }

  // Socket backed up (Wi-Fi stall): stop encoding until it drains, then restart with a keyframe.
  checkBackpressure() {
    const queued = this.ws.bufferedAmount;
    if (!this.congested && queued > (this.o.videoBitrate / 8) * 0.5) this.congested = true;   // > 0.5 s of data
    if (this.congested && queued < (this.o.videoBitrate / 8) * 0.1) { this.congested = false; this.wantKey = true; }
    return this.congested;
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
    if (m.kf) this.wantKey = true;              // the TV started playing: give it a picture now
    if (m.status) this.stats.helper = m.status; // bytes received, player state
  }

  report() {
    const s = this.stats;
    const kbps = Math.round((s.sentBytes - (this.prevBytes || 0)) * 8 / 1000);
    this.prevBytes = s.sentBytes;
    const fps = s.frames - (this.prevFrames || 0);
    this.prevFrames = s.frames;
    this.onStatus({ state: 'live', kbps, fps, keyframes: s.keyframes, skipped: s.skipped, queued: this.ws.bufferedAmount, audio: !!this.aenc, helper: s.helper });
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
