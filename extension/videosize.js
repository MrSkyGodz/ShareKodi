// ShareKodi — the picture size of a video file, read from its header: MP4/MOV, WebM/MKV,
// AVI, FLV and MPEG-TS (H.264, HEVC); for an HLS playlist, its best variant's RESOLUTION, or else
// the size of its first segment (or its fMP4 init section). Shared by the extension (background.js) and the app (copied by
// mobile/scripts/sync-hook.mjs).
//
// readRange(start, end, url) must resolve to the bytes [start, end] of the file (a Range
// request answered 206, or the whole file when it is small: see sizeReadable), or null.
// url is the file's own address when absent; a playlist's segment is asked for with it. At most a few small reads: the header is near the start, or for
// MP4 right after the media data, whose size the first read already tells.
// Resolves to { width, height } as the video is shown (a rotated phone video reads portrait),
// or null for other files (MPEG-TS has no header with a size) or a header that can't be read.
async function videoSize(readRange, depth = 0) {
  const CHUNK = 65536;
  const MAX_MOOV = 4 * 1024 * 1024;
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const s32 = (b, o) => u32(b, o) | 0;
  const type = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

  // Boxes inside b[start, end): [{ type, start (of contents), end }].
  function boxes(b, start, end) {
    const out = [];
    for (let o = start; o + 8 <= end;) {
      let size = u32(b, o), head = 8;
      if (size === 1) {
        if (o + 16 > end) break;
        size = u32(b, o + 8) * 4294967296 + u32(b, o + 12);
        head = 16;
      } else if (size === 0) size = end - o;
      if (size < head) break;
      out.push({ type: type(b, o + 4), start: o + head, end: Math.min(o + size, end) });
      o += size;
    }
    return out;
  }

  // The largest video track's tkhd size in a moov box's contents.
  function sizeIn(moov) {
    let best = null;
    for (const trak of boxes(moov, 0, moov.length).filter(x => x.type === 'trak')) {
      const tkhd = boxes(moov, trak.start, trak.end).find(x => x.type === 'tkhd');
      if (!tkhd) continue;
      const p = tkhd.start + 4 + (moov[tkhd.start] === 1 ? 32 : 20) + 16; // version, times, then to the matrix
      if (p + 44 > tkhd.end) continue;
      let width = u32(moov, p + 36) >>> 16, height = u32(moov, p + 40) >>> 16;
      if (s32(moov, p) === 0 && s32(moov, p + 4) !== 0) [width, height] = [height, width]; // turned 90°
      if (width && height && (!best || width * height > best.width * best.height)) best = { width, height };
    }
    return best;
  }

  // ---------- WebM / MKV (EBML) ----------
  // An element at o: { id, start (of contents), end }; ids keep their length marker bits.
  function ebml(b, o) {
    if (o >= b.length) return null;
    const idLen = Math.clz32(b[o]) - 23;
    if (idLen < 1 || idLen > 4 || o + idLen >= b.length) return null;
    let id = 0;
    for (let i = 0; i < idLen; i++) id = id * 256 + b[o + i];
    const p = o + idLen;
    const sLen = Math.clz32(b[p]) - 23;
    if (sLen < 1 || sLen > 8 || p + sLen > b.length) return null;
    let size = b[p] & (0xff >> sLen), unknown = size === (0xff >> sLen);
    for (let i = 1; i < sLen; i++) { size = size * 256 + b[p + i]; if (b[p + i] !== 0xff) unknown = false; }
    const start = p + sLen;
    return { id, start, end: unknown ? b.length : start + size };
  }
  const uint = (b, e) => { let n = 0; for (let i = e.start; i < e.end && i < b.length; i++) n = n * 256 + b[i]; return n; };
  function children(b, e, fn) {
    for (let c = ebml(b, e.start); c && c.start <= Math.min(e.end, b.length); c = ebml(b, c.end)) {
      if (fn(c) === false || c.end >= Math.min(e.end, b.length)) break;
    }
  }
  // The largest video track's PixelWidth x PixelHeight in a Tracks element.
  function mkvTracks(b, tracks) {
    let best = null;
    children(b, tracks, t => {
      if (t.id !== 0xae) return; // TrackEntry
      let video = false, width = 0, height = 0;
      children(b, t, c => {
        if (c.id === 0x83) video = uint(b, c) === 1; // TrackType: video
        if (c.id === 0xe0) children(b, c, v => { // Video
          if (v.id === 0xb0) width = uint(b, v);
          if (v.id === 0xba) height = uint(b, v);
        });
      });
      if ((video || width) && width && height && (!best || width * height > best.width * best.height)) best = { width, height };
    });
    return best;
  }
  async function mkvSize(b) {
    const head = ebml(b, 0);
    const seg = head && ebml(b, head.end);
    if (!seg || seg.id !== 0x18538067) return null; // Segment
    let tracksAt = -1, found = null;
    children(b, seg, c => {
      if (c.id === 0x1654ae6b) { found = c; return false; } // Tracks
      if (c.id === 0x1f43b675) return false; // a Cluster: the media has begun
      if (c.id === 0x114d9b74) children(b, c, s => { // SeekHead: where Tracks is
        if (s.id !== 0x4dbb) return;
        let id = 0, pos = -1;
        children(b, s, x => { if (x.id === 0x53ab) id = uint(b, x); if (x.id === 0x53ac) pos = uint(b, x); });
        if (id === 0x1654ae6b && pos >= 0) tracksAt = seg.start + pos;
      });
    });
    if (found && found.end <= b.length) return mkvTracks(b, found);
    if (found) { // Tracks runs past this read: read its contents whole
      if (found.end - found.start > 1024 * 1024) return null;
      const t = await readRange(found.start, found.end - 1);
      return t ? mkvTracks(t, { start: 0, end: t.length }) : null;
    }
    if (tracksAt < 0) return null;
    const t = await readRange(tracksAt, tracksAt + CHUNK - 1);
    const tracks = t && ebml(t, 0);
    return tracks && tracks.id === 0x1654ae6b ? mkvTracks(t, tracks) : null;
  }

  // ---------- AVI: the main header (avih) holds the frame size ----------
  function aviSize(b) {
    for (let o = 12; o + 48 <= b.length; o++) {
      if (type(b, o) !== 'avih') continue;
      const le = p => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
      const width = le(o + 8 + 32), height = le(o + 8 + 36);
      return width && height ? { width, height } : null;
    }
    return null;
  }

  // ---------- FLV: "width" and "height" numbers in its onMetaData ----------
  function flvSize(b) {
    const num = name => {
      const key = [0, name.length, ...[...name].map(ch => ch.charCodeAt(0)), 0];
      outer: for (let o = 13; o + key.length + 8 <= b.length; o++) {
        for (let i = 0; i < key.length; i++) if (b[o + i] !== key[i]) continue outer;
        return new DataView(b.buffer, b.byteOffset + o + key.length, 8).getFloat64(0);
      }
      return 0;
    };
    const width = Math.round(num('width')), height = Math.round(num('height'));
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // ---------- HLS: a master playlist's variant with the most pixels; a media playlist
  // (segments only, no sizes) is measured on its init section or first segment ----------
  async function hlsSize(b) {
    let best = null;
    const text = new TextDecoder().decode(b);
    for (const m of text.matchAll(/#EXT-X-STREAM-INF:[^\n]*?RESOLUTION=(\d+)x(\d+)/g)) {
      const width = Number(m[1]), height = Number(m[2]);
      if (width && height && (!best || width * height > best.width * best.height)) best = { width, height };
    }
    if (best || depth > 0 || /#EXT-X-STREAM-INF/.test(text)) return best;
    const map = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/.exec(text);
    const first = map ? map[1] : text.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
    if (!first) return null;
    return videoSize((s, e, u) => readRange(s, e, u || first), depth + 1);
  }

  // ---------- MPEG-TS: the H.264 or HEVC sequence header (SPS) of the video stream ----------
  function tsSize(b) {
    // Packets are 188 bytes from a sync byte; some servers put a fake image header first.
    let o = -1;
    for (let i = 0; i < Math.min(b.length - 376, 8192); i++) {
      if (b[i] === 0x47 && b[i + 188] === 0x47 && b[i + 376] === 0x47) { o = i; break; }
    }
    if (o < 0) return null;
    const byPid = new Map();
    for (; o + 188 <= b.length; o += 188) {
      if (b[o] !== 0x47) break;
      const pid = ((b[o + 1] & 0x1f) << 8) | b[o + 2];
      const afc = (b[o + 3] >> 4) & 3;
      if (pid === 0x1fff || !(afc & 1)) continue;
      const start = o + 4 + (afc === 3 ? 1 + b[o + 4] : 0);
      if (start < o + 188) (byPid.get(pid) || byPid.set(pid, []).get(pid)).push(b.subarray(start, o + 188));
    }
    for (const parts of byPid.values()) {
      const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { data.set(p, at); at += p.length; }
      for (let i = 0; i + 4 < data.length; i++) {
        if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
        // H.264: NAL type 7 in one header byte; HEVC: type 33 in two (only stream type tells them apart, so try both)
        const size = ((data[i + 3] & 0x1f) === 7 && spsSize(data.subarray(i + 4, i + 4 + 256))) ||
          (((data[i + 3] >> 1) & 0x3f) === 33 && hevcSpsSize(data.subarray(i + 5, i + 5 + 256)));
        if (size) return size;
      }
    }
    return null;
  }

  // A bit reader over an SPS, without its emulation prevention bytes (00 00 03).
  function bits(raw) {
    const d = [];
    for (let i = 0; i < raw.length; i++) {
      if (i >= 2 && raw[i] === 3 && raw[i - 1] === 0 && raw[i - 2] === 0) continue;
      d.push(raw[i]);
    }
    const r = { bit: 0, len: d.length * 8 };
    r.u = n => { let v = 0; for (let k = 0; k < n; k++, r.bit++) v = v * 2 + ((d[r.bit >> 3] >> (7 - (r.bit & 7))) & 1); return v; };
    r.ue = () => { let z = 0; while (r.u(1) === 0 && z < 32) z++; return (2 ** z) - 1 + r.u(z); };
    r.se = () => { const k = r.ue(); return k & 1 ? (k + 1) / 2 : -k / 2; };
    return r;
  }
  const sane = (r, width, height) => r.bit <= r.len && width > 0 && height > 0 && width <= 16384 && height <= 16384 ? { width, height } : null;

  // An HEVC SPS (after its two NAL header bytes): pic_width/height less the conformance window.
  function hevcSpsSize(raw) {
    const r = bits(raw), { u, ue } = r;
    if (r.len < 128) return null;
    u(4);
    const subLayers = u(3);
    u(1);
    u(96); // general profile, tier and level
    const present = [];
    for (let i = 0; i < subLayers; i++) present.push([u(1), u(1)]);
    if (subLayers > 0) for (let i = subLayers; i < 8; i++) u(2);
    for (const [profile, level] of present) { if (profile) u(88); if (level) u(8); }
    ue();
    const chroma = ue();
    if (chroma === 3) u(1);
    let width = ue(), height = ue();
    if (u(1)) {
      const l = ue(), rt = ue(), t = ue(), b = ue();
      width -= (chroma === 1 || chroma === 2 ? 2 : 1) * (l + rt);
      height -= (chroma === 1 ? 2 : 1) * (t + b);
    }
    return sane(r, width, height);
  }

  // An H.264 SPS (after its NAL header byte): the coded size less the cropping.
  function spsSize(raw) {
    const r = bits(raw), { u, ue, se } = r;
    if (r.len < 64) return null;
    const profile = u(8); u(16); ue();
    let chroma = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
      chroma = ue();
      if (chroma === 3) u(1);
      ue(); ue(); u(1);
      if (u(1)) {
        for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
          if (!u(1)) continue;
          let last = 8, next = 8;
          for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
            if (next !== 0) next = (last + se() + 256) % 256;
            last = next === 0 ? last : next;
          }
        }
      }
    }
    ue();
    const poc = ue();
    if (poc === 0) ue();
    else if (poc === 1) { u(1); se(); se(); const n = ue(); for (let i = 0; i < n; i++) se(); }
    ue(); u(1);
    const wMbs = ue() + 1, hMaps = ue() + 1;
    const frameOnly = u(1);
    if (!frameOnly) u(1);
    u(1);
    let width = wMbs * 16, height = (2 - frameOnly) * hMaps * 16;
    if (u(1)) {
      const l = ue(), r = ue(), t = ue(), btm = ue();
      const cx = chroma === 1 || chroma === 2 ? 2 : 1;
      const cy = (chroma === 1 ? 2 : 1) * (2 - frameOnly);
      width -= (l + r) * (chroma ? cx : 1);
      height -= (t + btm) * (chroma ? cy : 2 - frameOnly);
    }
    return sane(r, width, height);
  }

  try {
    let at = 0;
    for (let reads = 0; reads < 4; reads++) {
      const b = await readRange(at, at + CHUNK - 1);
      if (!b || b.length < 8) return null;
      if (at === 0) {
        if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return await mkvSize(b);
        if (type(b, 0) === 'RIFF' && type(b, 8) === 'AVI ') return aviSize(b);
        if (type(b, 0) === '#EXT' && type(b, 3) === 'TM3U') return await hlsSize(b); // "#EXTM3U"
        if (b[0] === 0x46 && b[1] === 0x4c && b[2] === 0x56) return flvSize(b); // "FLV"
        if (!['ftyp', 'moov', 'free', 'wide', 'mdat', 'skip'].includes(type(b, 4))) return tsSize(b);
      }
      // Walk the top-level boxes from the first one in this read.
      let o = 0, next = 0;
      while (!next) {
        if (o + 16 > b.length) { next = at + o; break; } // a box header across the end: read from it
        let size = u32(b, o), head = 8;
        if (size === 1) { size = u32(b, o + 8) * 4294967296 + u32(b, o + 12); head = 16; }
        if (size < head) return null; // size 0 ("to the end") or broken: no moov after it
        if (type(b, o + 4) === 'moov') {
          if (size > MAX_MOOV) return null;
          const moov = o + size <= b.length ? b.subarray(o + head, o + size) : (await readRange(at + o, at + o + size - 1))?.subarray(head);
          return moov && moov.length >= size - head ? sizeIn(moov) : null;
        }
        if (o + size > b.length) next = at + o + size; // e.g. the media data: the next box is after it
        else o += size;
      }
      if (next <= at) return null;
      at = next;
    }
  } catch { /* not readable: no size */ }
  return null;
}

// 'HLS' or 'DASH' when a file found without a known kind is in fact a playlist, else ''.
// A player given a playlist straight (iOS plays HLS itself) shows only its address, and
// addresses such as master.txt don't say what they are: its first bytes do.
// readHead(n) must resolve to the file's first bytes (at most n), or null: see streamHead.
async function playlistKindOf(readHead) {
  try {
    const b = await readHead(1024);
    if (!b) return '';
    const s = new TextDecoder().decode(b).replace(/^\uFEFF/, '').trimStart();
    if (s.startsWith('#EXTM3U')) return 'HLS';
    if (/^(?:<\?xml[^>]*>\s*)?<MPD[\s>]/i.test(s)) return 'DASH';
  } catch { /* not readable: leave the kind as it is */ }
  return '';
}

// The first n bytes of a reply, read from its stream and then cut off, so a server that
// gives no length (or ignores Range) still costs only n bytes. null when it can't be read.
async function streamHead(res, n) {
  if (!res.ok || !res.body) return null;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  try {
    while (got < n) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(got, n));
  let o = 0;
  for (const p of parts) {
    if (o >= out.length) break;
    out.set(p.subarray(0, out.length - o), o);
    o += p.length;
  }
  return out;
}

// Whether a reply to readRange may be read: a range (206), or a whole small file (a playlist
// served without ranges). Anything else is not read, so a video is never downloaded whole.
function sizeReadable(res) {
  if (res.status === 206) return true;
  const len = Number(res.headers.get('content-length') || 0);
  return res.status === 200 && ((len > 0 && len <= 1024 * 1024) || /mpegurl/i.test(res.headers.get('content-type') || ''));
}
