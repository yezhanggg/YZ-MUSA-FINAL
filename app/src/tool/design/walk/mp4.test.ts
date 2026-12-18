import { describe, expect, it } from 'vitest';
import { muxMp4, readBoxes, type BoxInfo } from './mp4';

const find = (boxes: BoxInfo[], path: string[]): BoxInfo | undefined => {
  let cur: BoxInfo | undefined;
  let list = boxes;
  for (const t of path) {
    cur = list.find((b) => b.type === t);
    if (!cur) return undefined;
    list = cur.kids ?? [];
  }
  return cur;
};

describe('mp4 writer', () => {
  // three fake access units of different sizes, the first a key frame
  const samples = [
    { data: new Uint8Array([0, 0, 0, 3, 0x65, 1, 2]), key: true },
    { data: new Uint8Array([0, 0, 0, 2, 0x41, 9]), key: false },
    { data: new Uint8Array([0, 0, 0, 4, 0x41, 7, 7, 7]), key: false },
  ];
  const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);
  const file = muxMp4({ width: 1920, height: 1080, fps: 30, avcC, samples });
  const boxes = readBoxes(file);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);

  it('lays out ftyp, moov, then mdat, covering the whole file', () => {
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(boxes.reduce((s, b) => s + b.size, 0)).toBe(file.length);
    for (const p of [['moov', 'mvhd'], ['moov', 'trak', 'tkhd'], ['moov', 'trak', 'mdia', 'mdhd'], ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd'], ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']])
      expect(find(boxes, p), p.join('/')).toBeTruthy();
  });

  it('points the chunk offset at the first sample and lists every sample size', () => {
    const stco = find(boxes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco'])!;
    const offset = dv.getUint32(stco.start + 16);
    expect([...file.slice(offset, offset + samples[0].data.length)]).toEqual([...samples[0].data]);
    const mdat = boxes[2];
    expect(offset).toBe(mdat.start + 8);
    const stsz = find(boxes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz'])!;
    expect(dv.getUint32(stsz.start + 16)).toBe(3);
    expect([0, 1, 2].map((i) => dv.getUint32(stsz.start + 20 + 4 * i))).toEqual(samples.map((s) => s.data.length));
  });

  it('times the samples at the frame rate and marks key frames', () => {
    const mdhd = find(boxes, ['moov', 'trak', 'mdia', 'mdhd'])!;
    const timescale = dv.getUint32(mdhd.start + 20);
    const duration = dv.getUint32(mdhd.start + 24);
    expect(duration / timescale).toBeCloseTo(3 / 30, 9);
    const mvhd = find(boxes, ['moov', 'mvhd'])!;
    expect(dv.getUint32(mvhd.start + 24)).toBe(100); // ms
    const stss = find(boxes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss'])!;
    expect(dv.getUint32(stss.start + 12)).toBe(1);
    expect(dv.getUint32(stss.start + 16)).toBe(1);
    const tkhd = find(boxes, ['moov', 'trak', 'tkhd'])!;
    expect(dv.getUint32(tkhd.start + 84) >>> 16).toBe(1920);
    expect(dv.getUint32(tkhd.start + 88) >>> 16).toBe(1080);
  });
});
