// Minimal MPEG-TS muxer for live sharing: one H.264 video and one AAC (ADTS) audio stream.
// Output is whole 188-byte packets, so any chunk of it can be cut at packet boundaries.
// Timestamps are in microseconds on one shared clock; PCR rides on the video PID.

const TS = 188;
const PID_PMT = 0x1000, PID_VIDEO = 0x100, PID_AUDIO = 0x101;
const PTS_DELAY = 4500; // PTS runs 50 ms ahead of PCR (90 kHz ticks)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = (c & 0x80000000) ? ((c << 1) ^ 0x04C11DB7) : (c << 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xFF]) >>> 0;
  return crc;
}

class TsMuxer {
  constructor() {
    this.cc = {};          // continuity counter per PID
    this.out = [];         // packets waiting for take()
  }

  counter(pid) {
    const c = this.cc[pid] ?? 0;
    this.cc[pid] = (c + 1) & 0x0F;
    return c;
  }

  // One table (PAT or PMT) in a single packet.
  section(pid, body) {
    const p = new Uint8Array(TS).fill(0xFF);
    p[0] = 0x47; p[1] = 0x40 | (pid >> 8); p[2] = pid & 0xFF; p[3] = 0x10 | this.counter(pid);
    p[4] = 0; // pointer field
    const crc = crc32(body);
    p.set(body, 5);
    const end = 5 + body.length;
    p[end] = crc >>> 24; p[end + 1] = (crc >>> 16) & 0xFF; p[end + 2] = (crc >>> 8) & 0xFF; p[end + 3] = crc & 0xFF;
    this.out.push(p);
  }

  tables() {
    // PAT: program 1 -> PMT PID
    this.section(0, [0x00, 0xB0, 13, 0x00, 0x01, 0xC1, 0x00, 0x00, 0x00, 0x01, 0xE0 | (PID_PMT >> 8), PID_PMT & 0xFF]);
    // PMT: PCR on video; H.264 (0x1B) and AAC ADTS (0x0F)
    const streams = [
      0x1B, 0xE0 | (PID_VIDEO >> 8), PID_VIDEO & 0xFF, 0xF0, 0x00,
      0x0F, 0xE0 | (PID_AUDIO >> 8), PID_AUDIO & 0xFF, 0xF0, 0x00
    ];
    const len = 9 + streams.length + 4;
    this.section(PID_PMT, [0x02, 0xB0, len, 0x00, 0x01, 0xC1, 0x00, 0x00,
      0xE0 | (PID_VIDEO >> 8), PID_VIDEO & 0xFF, 0xF0, 0x00, ...streams]);
  }

  // PES header with a PTS only (no B-frames, so DTS = PTS).
  pesHeader(streamId, pts, payloadLength) {
    const h = new Uint8Array(14);
    const pesLen = payloadLength == null ? 0 : payloadLength + 8; // 0 = unbounded (video)
    h.set([0x00, 0x00, 0x01, streamId, (pesLen >> 8) & 0xFF, pesLen & 0xFF, 0x80, 0x80, 5]);
    const p = pts % 8589934592; // 33 bits
    const hi = Math.floor(p / 1073741824);       // bits 32..30
    const mid = Math.floor(p / 32768) & 0x7FFF;  // bits 29..15
    const lo = p % 32768;                        // bits 14..0
    h[9] = 0x21 | (hi << 1);
    h[10] = mid >> 7; h[11] = ((mid & 0x7F) << 1) | 1;
    h[12] = lo >> 7; h[13] = ((lo & 0x7F) << 1) | 1;
    return h;
  }

  // Splits one PES into packets. The first packet may carry a PCR (90 kHz base), the last is padded.
  packetize(pid, pes, pcr) {
    let off = 0, first = true;
    while (off < pes.length) {
      const p = new Uint8Array(TS);
      p[0] = 0x47;
      p[1] = (first ? 0x40 : 0) | (pid >> 8);
      p[2] = pid & 0xFF;
      let adapt = null;
      if (first && pcr != null) {
        const base = pcr % 8589934592;
        adapt = [0x10, // PCR flag
          Math.floor(base / 33554432) & 0xFF, Math.floor(base / 131072) & 0xFF,
          Math.floor(base / 512) & 0xFF, Math.floor(base / 2) & 0xFF,
          ((base & 1) << 7) | 0x7E, 0x00];
      }
      const room = TS - 4 - (adapt ? adapt.length + 1 : 0);
      const left = pes.length - off;
      if (left < room) {
        // stuff the adaptation field so the payload ends the packet exactly
        const fill = room - left;
        if (!adapt) {
          adapt = fill === 1 ? [] : [0x00, ...new Array(fill - 2).fill(0xFF)];
        } else {
          adapt.push(...new Array(fill).fill(0xFF));
        }
      }
      let i = 4;
      if (adapt) {
        p[3] = 0x30 | this.counter(pid);
        p[i++] = adapt.length;
        p.set(adapt, i); i += adapt.length;
      } else {
        p[3] = 0x10 | this.counter(pid);
      }
      const n = TS - i;
      p.set(pes.subarray(off, off + n), i);
      off += n;
      first = false;
      this.out.push(p);
    }
  }

  // data: Annex-B H.264 access unit; tsUs: presentation time in microseconds.
  video(data, tsUs, keyframe) {
    if (keyframe) this.tables();
    const pts90 = Math.round(tsUs * 0.09) + PTS_DELAY;
    const aud = Uint8Array.of(0, 0, 0, 1, 0x09, 0xF0); // access unit delimiter
    const head = this.pesHeader(0xE0, pts90, null);
    const pes = new Uint8Array(head.length + aud.length + data.length);
    pes.set(head); pes.set(aud, head.length); pes.set(data, head.length + aud.length);
    this.packetize(PID_VIDEO, pes, pts90 - PTS_DELAY); // PCR base, 90 kHz
  }

  // data: one or more ADTS frames.
  audio(data, tsUs) {
    const pts90 = Math.round(tsUs * 0.09) + PTS_DELAY;
    const head = this.pesHeader(0xC0, pts90, data.length);
    const pes = new Uint8Array(head.length + data.length);
    pes.set(head); pes.set(data, head.length);
    this.packetize(PID_AUDIO, pes, null);
  }

  take() {
    const n = this.out.length;
    const buf = new Uint8Array(n * TS);
    for (let i = 0; i < n; i++) buf.set(this.out[i], i * TS);
    this.out = [];
    return buf;
  }
}

if (typeof module !== 'undefined') module.exports = { TsMuxer };
