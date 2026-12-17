// A minimal MP4 (ISO BMFF) writer for one H.264 video track: ftyp + moov (before the data, so players can start at
// once) + mdat. Samples are what WebCodecs' VideoEncoder gives with avc: { format: 'avc' } (length-prefixed NAL
// units) and the avcC record from its decoderConfig.description. Constant frame rate, no B-frames (the encoder runs
// in realtime latency mode), all samples in one chunk. Pure: no DOM, testable.

export interface Mp4Sample {
  data: Uint8Array;
  key: boolean;
}

export interface Mp4Opts {
  width: number;
  height: number;
  fps: number;
  /** AVCDecoderConfigurationRecord. */
  avcC: Uint8Array;
  samples: Mp4Sample[];
}

const enc = new TextEncoder();
const u8 = (n: number) => new Uint8Array([n & 0xff]);
const u16 = (n: number) => new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
const zeros = (n: number) => new Uint8Array(n);
const fourcc = (s: string) => enc.encode(s);

function cat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const box = (type: string, ...payload: Uint8Array[]) => {
  const body = cat(payload);
  return cat([u32(8 + body.length), fourcc(type), body]);
};
const fullBox = (type: string, version: number, flags: number, ...payload: Uint8Array[]) =>
  box(type, u8(version), new Uint8Array([(flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]), ...payload);

// identity matrix (16.16 / 2.30 fixed point)
const MATRIX = cat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

function moov(o: Mp4Opts, chunkOffset: number): Uint8Array {
  const n = o.samples.length;
  const timescale = o.fps * 1000; // one frame = 1000 ticks
  const mediaDur = n * 1000;
  const movieDur = Math.round((n * 1000) / o.fps); // ms
  const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDur), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2));
  const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDur), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(o.width << 16), u32(o.height << 16));
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(mediaDur), u16(0x55c4) /* 'und' */, u16(0));
  const hdlr = fullBox('hdlr', 0, 0, u32(0), fourcc('vide'), zeros(12), enc.encode('VideoHandler\0'));
  const vmhd = fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
  const compressor = zeros(32);
  const avc1 = box(
    'avc1',
    zeros(6),
    u16(1), // data reference index
    u16(0),
    u16(0),
    zeros(12),
    u16(o.width),
    u16(o.height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1), // frame count
    compressor,
    u16(0x0018),
    u16(0xffff),
    box('avcC', o.avcC),
  );
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
  const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(1000));
  const keys = o.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
  const stss = fullBox('stss', 0, 0, u32(keys.length), ...keys.map(u32));
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(n), ...o.samples.map((s) => u32(s.data.length)));
  const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
  const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  return box('moov', mvhd, trak);
}

/** The whole file. */
export function muxMp4(o: Mp4Opts): Uint8Array {
  const ftyp = box('ftyp', fourcc('isom'), u32(512), fourcc('isom'), fourcc('iso2'), fourcc('avc1'), fourcc('mp41'));
  const dataLen = o.samples.reduce((s, x) => s + x.data.length, 0);
  const moovLen = moov(o, 0).length; // the offset is a fixed-size field, so the length does not depend on it
  const offset = ftyp.length + moovLen + 8;
  const mdatHead = cat([u32(8 + dataLen), fourcc('mdat')]);
  return cat([ftyp, moov(o, offset), mdatHead, ...o.samples.map((s) => s.data)]);
}

/** Top-level and nested boxes of an MP4 (for tests and debugging): [type, offset, size] with children. */
export interface BoxInfo {
  type: string;
  start: number;
  size: number;
  kids?: BoxInfo[];
}
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);
export function readBoxes(b: Uint8Array, start = 0, end = b.length): BoxInfo[] {
  const out: BoxInfo[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = start;
  while (o + 8 <= end) {
    const size = dv.getUint32(o);
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    if (size < 8 || o + size > end) break;
    const info: BoxInfo = { type, start: o, size };
    if (CONTAINERS.has(type)) info.kids = readBoxes(b, o + 8, o + size);
    out.push(info);
    o += size;
  }
  return out;
}
