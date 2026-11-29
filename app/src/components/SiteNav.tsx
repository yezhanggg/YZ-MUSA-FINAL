// The top bar over the map: the same floating glass pill as Home, centred at the same spot, with Tool active. It
// shows its labels at first and folds to icons once the map is in use; hover or keyboard focus opens it again.
// Test Site and Research left the bar on Nov 29, 2026: the tool is Test Site only, and Research is now the Method
// page (#/method).
import { FloatingNav } from './ui/glass-nav';
import { narrow, useMode } from '../tool/layout';

export default function TopBar() {
  return <FloatingNav active="tool" solid mini={narrow(useMode())} />;
}
