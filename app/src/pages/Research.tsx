// The Method page (MUSA 6950, #/method). Purpose with Quarto buttons, Data, Methods, the lot figure, a Quarto call-out.
// Written from musa*/docs/proposal.md, data.md and methods.md. Scores and totals come from lib/numbers.ts.
import { useEffect, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, BookOpen } from 'lucide-react';
import figLots from '../../../musa6950/docs/figures/09_pittsburgh_lot_sheet.png';
import { NUMBERS } from '../lib/numbers';
import { QUARTO_URL, type Course } from '../lib/router';
import { EASE_OUT } from '../components/primitives';
import { FloatingNav, NAV_CSS, NAV_H } from '../components/ui/glass-nav';

interface Page {
  name: string;
  title: string;
  purpose: ReactNode[];
  data: [string, string, string, string][];
  methods: { title: string; body: ReactNode }[];
  figure: { src: string; caption: string; after: number };
}

const PAGES: Record<Course, Page> = {
  '6950': {
    name: 'MUSA 6950',
    title: 'Room on the lot',
    purpose: [
      'On a given lot in Philadelphia or Pittsburgh, can a backyard home go up, where, and how big?',
      'Aerial images answer part of it: trees, open ground, paving and small buildings.',
      'Lot lines, building outlines and zoning answer the rest, under three scenarios: today, the local bill and the state bill (bills are not law).',
    ],
    data: [
      ['NAIP aerial images (USDA)', 'Red, green, blue, near-infrared', '2022', '0.6 m. 173 boxes of 1 km'],
      ['Chesapeake Bay land cover', 'Training and test labels', '2022 epoch', '1 m. Test counties: Cumberland and Centre'],
      ['University of Vermont city land cover', 'City labels, Philadelphia lot cover', '2018 (Phila.), 2019 (Pgh.)', '2 ft'],
      ['PEMA orthophotos (PASDA)', 'Structure detector images', '2021 to 2023', '0.5 ft'],
      ['City parcels and building footprints', 'Lot lines and buildings', '2026', 'Philadelphia and Pittsburgh'],
      ['Zoning codes and bills', 'Rule files, three scenarios', 'Checked Nov 2026', 'Per lot'],
    ],
    methods: [
      { title: 'Labels', body: 'Chesapeake codes are grouped into 4 classes (other, building, tree, open), or 5 with hard surface split out. Cumberland and Centre counties are held out as the test counties.' },
      { title: 'Baselines', body: <>A Random Forest on the four bands plus NDVI (mean IoU {NUMBERS.rfMiou}), and a first plain U-Net.</> },
      { title: 'U-Net', body: <>A U-Net with a pretrained ResNet-34 encoder. Every variant lands near {NUMBERS.unetMiou} test mean IoU. Seeds, NDVI, Dice and more epochs barely move it. The error analysis says the labels are the limit.</> },
      { title: 'The two cities', body: 'In Pittsburgh the model transfers without city training, about 0.70 on clean test pixels. A first fine-tune score of 0.719 came from test boxes that overlapped training boxes and is withdrawn. In Philadelphia the spring photos hide trees and lawns (tree IoU about 0.26), so the lot tool uses the city\'s 2018 land cover raster there.' },
      { title: 'Structure detector', body: 'A YOLO model for garages, sheds, other outbuildings and pools on PEMA images. It is scored against first-pass labels that no one has checked, so its scores are agreement, not accuracy. It is not used in the lot records.' },
      { title: 'Fit test', body: 'A vector test on the lot lines, building outlines and streets. The lot shrinks by the setbacks of the rules, the house and garages are cut out, and the largest rectangle that fits is the room for a unit. Land cover adds context and does not change the answer.' },
      { title: 'Lot results', body: <>{NUMBERS.lotsPittsburgh} {NUMBERS.lotsPhiladelphia}</> },
      { title: 'Hand check', body: 'A person labeled 250 sample lots (125 per city) from the aerial photo. For a 600 sq ft unit the fit answer agrees on 80.0% of Philadelphia lots and 78.3% of Pittsburgh lots. Corner, irregular and borderline lots do worse. Of the 51 misses at 600 sq ft, 25 are differences in definition, 17 are quick-look misses in the hand label and 4 are real data errors: sheds, a deck and a house missing from the building data.' },
    ],
    figure: { src: figLots, caption: 'Twenty random Pittsburgh lots from the final build. Gray: house. Brown: garage. Green: buildable ground today. Blue: the suggested unit.', after: 6 },
  },
};

/** The Method page (#/method): full screen in the home page's style. A gradient hero with the purpose, then the data
 *  and the methods on plain panels, with no boxes inside the panels. */
export default function Research({ course = '6950' }: { course?: Course }) {
  const p = PAGES[course];
  useEffect(() => {
    document.title = `Method · ${p.title}`;
  }, [p.title]);
  const steps = p.methods;
  return (
    <main className="bh-sans flex min-h-dvh w-full flex-col gap-[10px] bg-[#fbfaf8] p-[10px]">
      <style>{NAV_CSS}</style>
      <section className="bh-grad relative flex min-h-[min(640px,78dvh)] flex-col rounded-[34px] px-[clamp(20px,5vw,88px)] pb-[clamp(32px,6vh,72px)] pt-[18px]">
        {/* The page bar: fixed at the same spot as on every page (FloatingNav). */}
        <div style={{ height: NAV_H }} aria-hidden />
        <FloatingNav active="method" />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE_OUT }} className="mt-auto grid items-end gap-[clamp(24px,4vw,64px)] pt-16 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className={KICK}>Method · {p.name}</p>
            <h1 className="bh-serif mt-4 text-[clamp(48px,7vw,112px)] leading-[.95]">{p.title}</h1>
          </div>
          <div>
            <ul className="grid gap-3">
              {p.purpose.map((b, i) => (
                <li key={i} className="flex gap-3 text-[clamp(15px,1.25vw,18px)] leading-relaxed text-[#2e2b3a]">
                  <span className="mt-[0.65em] size-1.5 shrink-0 rounded-full bg-violet-600" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
            <QuartoButtons className="mt-8" />
          </div>
        </motion.div>
      </section>

      <section className={PANEL}>
        <Heading n="01" title="Data" />
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[clamp(14px,1.1vw,16px)]">
            <thead className="text-[13px] text-[#8a8796]">
              <tr className="border-b border-black/10">
                {['Source', 'What', 'Year', 'Detail'].map((h) => (
                  <th key={h} className="py-3 pr-6 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[.07]">
              {p.data.map((r) => (
                <tr key={r[0]}>
                  <td className="py-3.5 pr-6 font-semibold">{r[0]}</td>
                  <td className="py-3.5 pr-6 text-[#3c3c3c]">{r[1]}</td>
                  <td className="whitespace-nowrap py-3.5 pr-6 text-[#5e5a6e] tabular-nums">{r[2]}</td>
                  <td className="py-3.5 text-[#5e5a6e]">{r[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={PANEL}>
        <Heading n="02" title="Methods" />
        <ol className="mt-6 divide-y divide-black/[.07] border-t border-black/10">
          {steps.map((m, i) => (
            <li key={m.title} className="grid gap-2 py-5 md:grid-cols-[minmax(180px,260px)_1fr] md:gap-8">
              <p className="flex items-baseline gap-3 text-[clamp(16px,1.3vw,19px)] font-semibold">
                <span className="w-6 shrink-0 text-[13px] font-medium text-[#8a8796] tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                {m.title}
              </p>
              <p className="max-w-[72ch] text-[clamp(14px,1.1vw,16px)] leading-relaxed text-[#4a4658]">{m.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bh-grad grid items-center gap-[clamp(20px,4vw,64px)] rounded-[34px] px-[clamp(20px,5vw,88px)] py-[clamp(28px,6vh,64px)] lg:grid-cols-[1.6fr_1fr]">
        <img src={p.figure.src} alt={p.figure.caption} loading="lazy" className="w-full rounded-[20px] shadow-[0_30px_60px_-30px_rgba(50,40,110,.45)]" />
        <div>
          <p className={KICK}>The fit test, lot by lot</p>
          <p className="bh-serif mt-3 text-[clamp(28px,3vw,44px)] leading-[1.05]">Twenty random Pittsburgh lots</p>
          <p className="mt-4 text-[clamp(14px,1.15vw,17px)] leading-relaxed text-[#3a3648]">{p.figure.caption}</p>
        </div>
      </section>

      <section className="flex flex-col items-start justify-between gap-6 rounded-[34px] bg-[#141414] px-[clamp(20px,5vw,88px)] py-[clamp(28px,5vh,56px)] text-white md:flex-row md:items-center">
        <div>
          <p className="text-[clamp(12px,1vw,14px)] font-semibold uppercase tracking-[.08em] text-violet-300">Class version</p>
          <p className="bh-serif mt-2 text-[clamp(28px,3vw,44px)] leading-[1.05]">The full report is on Quarto</p>
          <p className="mt-2 text-[clamp(14px,1.1vw,16px)] text-white/70">Every step, figure and score, with the notebook code.</p>
        </div>
        <QuartoButtons dark />
      </section>

      <Credits />
    </main>
  );
}

const KICK = 'text-[clamp(12px,1vw,14px)] font-semibold uppercase tracking-[.08em] text-violet-700';
const PANEL = 'rounded-[34px] bg-[#f4f3f1] px-[clamp(20px,5vw,88px)] py-[clamp(28px,6vh,64px)]';

/** The Quarto links as real buttons: a filled pill for the report, outline pills for methods and results. */
function QuartoButtons({ dark = false, className = '' }: { dark?: boolean; className?: string }) {
  const base = 'inline-flex items-center gap-2 rounded-full px-5 py-3 text-[15px] font-semibold transition-colors';
  const primary = dark ? 'bg-white text-[#141414] hover:bg-violet-100' : 'bg-[#141414] text-white shadow-[0_12px_30px_-12px_rgba(50,40,110,.6)] hover:bg-violet-700';
  const ghost = dark ? 'border border-white/25 text-white hover:bg-white/10' : 'border border-black/15 bg-white/60 text-[#141414] hover:bg-white';
  return (
    <div className={`flex flex-wrap gap-3 ${className}`}>
      <a href={QUARTO_URL} className={`${base} ${primary}`}>
        <BookOpen className="h-4 w-4" /> Open the Quarto report <ArrowUpRight className="h-4 w-4" />
      </a>
      <a href={`${QUARTO_URL}musa6950/docs/methods.html`} className={`${base} ${ghost}`}>Methods</a>
      <a href={`${QUARTO_URL}musa6950/docs/results.html`} className={`${base} ${ghost}`}>Results</a>
    </div>
  );
}

function Heading({ n, title }: { n: string; title: string }) {
  return (
    <h2 className="flex items-baseline gap-4">
      <span className="text-[14px] font-medium text-[#8a8796] tabular-nums">{n}</span>
      <span className="bh-serif text-[clamp(36px,4vw,60px)] leading-none">{title}</span>
    </h2>
  );
}

function Credits() {
  const A = 'underline underline-offset-2 hover:text-[#141414]';
  return (
    <footer className="space-y-1.5 px-[clamp(20px,5vw,88px)] pb-6 pt-4 text-[13px] leading-relaxed text-[#6b6879]">
      <p>
        Map data © <a className={A} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors (ODbL). Basemap <a className={A} href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>. Search <a className={A} href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a> by komoot. Building outlines © Microsoft (ODbL). Parcels: City of Philadelphia, Allegheny County. Aerial imagery: PEMA, via PASDA. Map by <a className={A} href="https://maplibre.org/" target="_blank" rel="noreferrer">MapLibre</a>.
      </p>
      <p>AI use: Claude Code wrote the scripts, tool, docs, and notebook code at my request. I set the question, design, and checks.</p>
      <p>Ye Zhang · MUSA 6950 · Fall 2026 · Apache-2.0</p>
    </footer>
  );
}
