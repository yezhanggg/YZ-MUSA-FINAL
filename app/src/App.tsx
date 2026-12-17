import { Suspense, lazy, useEffect } from 'react';
import { usePage } from './lib/router';
import TopBar from './components/SiteNav';

// Pages: Home, Slides, Method, the tool and the Design Studio (#/design). The tool fills the screen with the glass nav pill over the map.
// The map (MapLibre) and each page load in their own chunk.
const ToolPage = lazy(() => import('./tool/ToolPage'));
const Method = lazy(() => import('./pages/Research'));
const Home = lazy(() => import('./pages/Home'));
const Slides = lazy(() => import('./pages/Slides'));
const DesignPage = lazy(() => import('./tool/design/ui/DesignPage'));

export default function App() {
  const page = usePage();
  if (page === 'home') return <Suspense fallback={null}><Home /></Suspense>;
  if (page === 'slides') return <Suspense fallback={null}><Slides /></Suspense>;
  if (page === 'method') return <Suspense fallback={null}><Method /></Suspense>;
  if (page === 'design') return <Suspense fallback={null}><DesignPage /></Suspense>;
  return <Tool />;
}

/** The tool screen (map and panels). The other pages do not load the map. */
function Tool() {
  useEffect(() => {
    document.title = 'Backyard Homes PA';
  }, []);

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#eef0f2]">
      <Suspense
        fallback={
          <div className="grid h-full place-items-center">
            <span className="shimmer-text text-body font-medium">Loading the map…</span>
          </div>
        }
      >
        <ToolPage />
      </Suspense>
      <TopBar />
    </div>
  );
}
