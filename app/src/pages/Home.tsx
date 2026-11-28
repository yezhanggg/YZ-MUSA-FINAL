// Home: what the project is, in one line, and two ways in: the slides and the tool.
import { useEffect } from 'react';
import { HOME_FACTS } from './slideFacts';
import { SLIDES_HREF, TOOL_HREF } from '../lib/router';

export default function Home() {
  useEffect(() => {
    document.title = 'Room for a Backyard Home';
  }, []);
  return (
    <main className="min-h-dvh w-full overflow-y-auto bg-[#fbfaf8] text-slate-900">
      <div className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center px-6 py-16 max-sm:px-4">
        <p className="text-small font-semibold tracking-wide text-violet-700 uppercase">MUSA 6950 · AI for Urban Sustainability</p>
        <h1 className="mt-3 font-display text-[44px] leading-[1.05] font-bold tracking-tight max-sm:text-[34px]">Room for a Backyard Home</h1>
        <p className="mt-5 max-w-2xl text-[19px] leading-relaxed text-slate-600 max-sm:text-lead">
          Pennsylvania's House Bill 2186 would let every home lot add one small backyard home (an ADU). Which lots actually have room for one? This project
          reads aerial photos and zoning rules to answer that for {HOME_FACTS.lots} lots.
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          <a href={SLIDES_HREF} className="tap group rounded-2xl bg-white p-6 shadow-[0_8px_30px_-16px_rgba(15,23,42,0.35)] ring-1 ring-black/5 transition hover:-translate-y-0.5 hover:ring-violet-300 focus-visible:outline-2 focus-visible:outline-violet-500">
            <span className="text-caption font-semibold tracking-wide text-slate-500 uppercase">Presentation</span>
            <span className="mt-1 block font-display text-[26px] font-bold">Slides →</span>
            <span className="mt-2 block text-body text-slate-600">Why it matters and how it works, in five slides.</span>
          </a>
          <a href={TOOL_HREF} className="tap group rounded-2xl bg-violet-600 p-6 text-white shadow-[0_8px_30px_-12px_rgba(124,58,237,0.6)] transition hover:-translate-y-0.5 hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500">
            <span className="text-caption font-semibold tracking-wide text-violet-200 uppercase">Try it</span>
            <span className="mt-1 block font-display text-[26px] font-bold">Open the tool →</span>
            <span className="mt-2 block text-body text-violet-100">Find a lot, see its rules and whether a backyard home fits.</span>
          </a>
        </div>

        <p className="mt-12 text-small text-slate-500">Ye Zhang · University of Pennsylvania · Fall 2026</p>
      </div>
    </main>
  );
}
