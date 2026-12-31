// ShareKodi — the picture size of a video file, read from its header: MP4/MOV, WebM/MKV,
// AVI and FLV; for an HLS master playlist, its best variant's RESOLUTION. Shared by the extension (background.js) and the app (copied by
// mobile/scripts/sync-hook.mjs).
//
// readRange(start, end) must resolve to the bytes [start, end] of the file (a Range request
// answered 206, or the whole file when it is small: see sizeReadable), or null. At most a few small reads: the header is near the start, or for
// MP4 right after the media data, whose size the first read already tells.
// Resolves to { width, height } as the video is shown (a rotated phone video reads portrait),
// or null for other files (MPEG-TS has no header with a size) or a header that can't be read.
async function videoSize(readRange) {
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

  // ---------- HLS master playlist: the variant with the most pixels ----------
  function hlsSize(b) {
    let best = null;
    const text = new TextDecoder().decode(b);
    for (const m of text.matchAll(/#EXT-X-STREAM-INF:[^\n]*?RESOLUTION=(\d+)x(\d+)/g)) {
      const width = Number(m[1]), height = Number(m[2]);
      if (width && height && (!best || width * height > best.width * best.height)) best = { width, height };
    }
    return best;
  }

  try {
    let at = 0;
    for (let reads = 0; reads < 4; reads++) {
      const b = await readRange(at, at + CHUNK - 1);
      if (!b || b.length < 8) return null;
      if (at === 0) {
        if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return await mkvSize(b);
        if (type(b, 0) === 'RIFF' && type(b, 8) === 'AVI ') return aviSize(b);
        if (type(b, 0) === '#EXT' && type(b, 3) === 'TM3U') return hlsSize(b); // "#EXTM3U"
        if (b[0] === 0x46 && b[1] === 0x4c && b[2] === 0x56) return flvSize(b); // "FLV"
        if (!['ftyp', 'moov', 'free', 'wide', 'mdat', 'skip'].includes(type(b, 4))) return null;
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

// Whether a reply to readRange may be read: a range (206), or a whole small file (a playlist
// served without ranges). Anything else is not read, so a video is never downloaded whole.
function sizeReadable(res) {
  if (res.status === 206) return true;
  const len = Number(res.headers.get('content-length') || 0);
  return res.status === 200 && ((len > 0 && len <= 1024 * 1024) || /mpegurl/i.test(res.headers.get('content-type') || ''));
}
