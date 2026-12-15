// Node resolve hook: lets plain Node (type stripping) load the app's TypeScript, whose imports say '.js' or have no
// extension. Used only by adu_box.mts.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('.') || spec.startsWith('/')) && ctx.parentURL?.startsWith('file:')) {
    const base = new URL(spec, ctx.parentURL);
    const p = fileURLToPath(base);
    for (const cand of [p.replace(/\.js$/, '.ts'), `${p}.ts`, `${p}/index.ts`]) {
      if (cand !== p && existsSync(cand)) return next(new URL(`file://${cand}`).href, ctx);
    }
  }
  return next(spec, ctx);
}
