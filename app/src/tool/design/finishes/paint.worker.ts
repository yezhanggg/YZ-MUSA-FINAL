// Paints finish textures off the main thread (textures.ts queues them here). Same painter as paint.ts, so the pixels
// match a main-thread paint exactly. In: { id, def, px }. Out: { id, W, H, albedo, normal } (normal null when the
// finish has no relief), the byte buffers transferred.
import type { FinishDef } from './finishes';
import { albedoRGBA, normalRGBA, paintFinish } from './paint';

interface Job { id: number; def: FinishDef; px: number }

self.onmessage = (e: MessageEvent<Job>) => {
  const { id, def, px } = e.data;
  try {
    const { buf, normal } = paintFinish(def, px);
    const albedo = albedoRGBA(buf);
    const nrm = normal > 0 ? normalRGBA(buf, normal) : null;
    const transfer: Transferable[] = [albedo.buffer as ArrayBuffer];
    if (nrm) transfer.push(nrm.buffer as ArrayBuffer);
    (self as unknown as Worker).postMessage({ id, W: buf.W, H: buf.H, albedo, normal: nrm }, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
