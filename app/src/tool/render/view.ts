// view.json (app/public/render/view.json, written with the Blender stills): the default camera and sun shared by
// the live 3D view and the stills. Read once per page; the defaults in camera.ts when it is missing or broken.
import { DEFAULT_VIEW, readViewSpec, type ViewSpec } from './camera';

export const VIEW_URL = `${import.meta.env.BASE_URL}render/view.json`;

let viewP: Promise<ViewSpec> | null = null;

export function loadView(): Promise<ViewSpec> {
  viewP ??= fetch(VIEW_URL)
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
    .then(readViewSpec)
    .catch(() => DEFAULT_VIEW);
  return viewP;
}
