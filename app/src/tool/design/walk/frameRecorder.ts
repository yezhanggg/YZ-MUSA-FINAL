// Frame-locked video: each rendered frame of the tour is encoded with WebCodecs (H.264) at an exact timestamp
// (frame i at i/fps s) and written into an MP4 (mp4.ts). The video is smooth at the full frame rate however fast or
// slow the machine draws, unlike MediaRecorder, which stamps frames with the wall clock and drops or squeezes them
// when the encoder falls behind. Used when the browser has VideoEncoder with H.264; else recorder.ts.
import { muxMp4, type Mp4Sample } from './mp4';

const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'];

export interface FrameRecOpts {
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
}

/** A working encoder config for this browser, or null (no WebCodecs, no H.264). */
export async function frameConfig(o: FrameRecOpts): Promise<VideoEncoderConfig | null> {
  if (typeof window === 'undefined' || typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of CODECS) {
    const cfg: VideoEncoderConfig = {
      codec,
      width: o.width,
      height: o.height,
      bitrate: o.bitrate ?? 16_000_000,
      framerate: o.fps,
      latencyMode: 'realtime', // no B-frames: decode order = display order
      avc: { format: 'avc' },
    };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return r.config ?? cfg;
    } catch {
      /* try the next profile */
    }
  }
  return null;
}

export class FrameRecorder {
  private enc: VideoEncoder;
  private samples: Mp4Sample[] = [];
  private avcC: Uint8Array | null = null;
  private failed: Error | null = null;
  readonly mime = 'video/mp4';
  frames = 0;

  constructor(
    cfg: VideoEncoderConfig,
    private o: FrameRecOpts,
  ) {
    this.enc = new VideoEncoder({
      output: (chunk, meta) => {
        const desc = meta?.decoderConfig?.description;
        if (desc && !this.avcC) this.avcC = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice(0));
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.samples.push({ data, key: chunk.type === 'key' });
      },
      error: (e) => {
        this.failed = e instanceof Error ? e : new Error(String(e));
      },
    });
    this.enc.configure(cfg);
  }

  /** Frames waiting in the encoder (hold the tour while this is high). */
  get queue() {
    return this.enc.encodeQueueSize;
  }
  get error() {
    return this.failed;
  }

  /** Encode what the canvas shows now as the next frame. */
  add(canvas: HTMLCanvasElement) {
    if (this.failed) return;
    const us = 1e6 / this.o.fps;
    const vf = new VideoFrame(canvas, { timestamp: Math.round(this.frames * us), duration: Math.round(us) });
    try {
      this.enc.encode(vf, { keyFrame: this.frames % (this.o.fps * 2) === 0 });
    } finally {
      vf.close();
    }
    this.frames++;
  }

  async finish(): Promise<Blob> {
    await this.enc.flush();
    this.enc.close();
    if (this.failed) throw this.failed;
    if (!this.avcC || !this.samples.length) throw new Error('the encoder gave no frames');
    const bytes = muxMp4({ width: this.o.width, height: this.o.height, fps: this.o.fps, avcC: this.avcC, samples: this.samples });
    return new Blob([bytes as BlobPart], { type: 'video/mp4' });
  }

  cancel() {
    try {
      this.enc.close();
    } catch {
      /* already closed */
    }
    this.samples = [];
  }
}
