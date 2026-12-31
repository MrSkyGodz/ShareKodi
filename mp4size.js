// ShareKodi — the picture size of an MP4/MOV video file, read from its header.
// Shared by the extension (background.js) and the app (copied by mobile/scripts/sync-hook.mjs).
//
// readRange(start, end) must resolve to the bytes [start, end] of the file (a Range request
// answered 206), or null. At most a few small reads: the header ("moov") is either near the
// start, or right after the media data, whose size the first read already tells.
// Resolves to { width, height } as the video is shown (a rotated phone video reads portrait),
// or null when the file is not MP4/MOV or its header could not be read.
async function mp4Size(readRange) {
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

  try {
    let at = 0;
    for (let reads = 0; reads < 4; reads++) {
      const b = await readRange(at, at + CHUNK - 1);
      if (!b || b.length < 8) return null;
      if (at === 0 && !['ftyp', 'moov', 'free', 'wide', 'mdat', 'skip'].includes(type(b, 4))) return null;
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
