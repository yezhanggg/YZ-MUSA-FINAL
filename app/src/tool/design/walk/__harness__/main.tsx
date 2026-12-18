// Dev-only page for the walkthrough lane: http://127.0.0.1:5400/src/tool/design/walk/__harness__/index.html
// Loads the sample cottage, draws it with a small stand-in scene (or the real 3D view once three/Design3D.tsx lands,
// with ?real=1) and mounts the walk layer + overlay. Not part of the app bundle.
import { createRoot } from 'react-dom/client';
import '../../../../index.css';
import { Harness } from './Harness';

createRoot(document.getElementById('root')!).render(<Harness />);
