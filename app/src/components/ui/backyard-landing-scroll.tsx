// Landing for Backyard Homes PA, in the style of a scroll story: the sky opens on load, the headline
// lands line by line, alone on the first screen; the first scroll brings in a real lot with its fit test. Scrolling folds the hero into a header
// and steps through three tabs: the bill, the method, the check. The 1440 x 900 design scales to fit;
// narrow screens get a stacked page instead. Reduced motion skips the intro.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FloatingNav, Nav, NAV_CSS } from './glass-nav';

export interface PlaceBar {
  name: string;
  today: number;
  bill: number;
}

export interface BackyardLandingProps {
  slidesHref: string;
  toolHref: string;
  lotImage: string;
  methodImage: string;
  facts: {
    lots: string;
    places: number;
    towns: number;
    detachedToday: string;
    detachedBill: string;
    billVote: string;
    miou: string;
    handPhilly: string;
    handPitt: string;
    handDataErrors: number;
  };
  bars: PlaceBar[];
}

const W = 1440;
const H = 900;
const STORY = 2600; // scroll length of the story, in design px
/** Once the lot and its fit test are fully in (story point HOLD_AT), the story stands still for HOLD design px of
 *  scrolling, so a quick scroll does not skip past it. */
const HOLD_AT = 0.155;
const HOLD = 1100;
const HOLD_PX = HOLD_AT * STORY;
/** Scroll share of the page (0 to 1) to story point, with the pause on the lot; and back, for the tab buttons. */
const storyOf = (r: number) => {
  const px = r * (STORY + HOLD);
  return px < HOLD_PX ? px / STORY : px < HOLD_PX + HOLD ? HOLD_AT : (px - HOLD) / STORY;
};
const scrollOf = (s: number) => (s * STORY + (s > HOLD_AT ? HOLD : 0)) / (STORY + HOLD);


const CSS = `
.bhl{--ink:#141414;--violet:#7c3aed;position:relative;width:100%;height:100dvh;overflow-x:hidden;overflow-y:auto;scrollbar-width:none;overscroll-behavior:contain;background:#fbfaf8;color:var(--ink)}
.bhl::-webkit-scrollbar{display:none}
.bhl *,.bhm *{box-sizing:border-box}
.bhl-body{width:var(--wd,1440px);margin:0 auto;position:relative;font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:-.01em}
.bhl .stage{position:sticky;top:0;width:var(--wd,1440px);height:var(--hd,900px);overflow:hidden}
.bhl .serif,.bhm .serif{font-family:Newsreader,'Times New Roman',serif;font-variation-settings:'opsz' 72;font-weight:450;letter-spacing:-.035em}
.bhl a,.bhm a{color:inherit;text-decoration:none}
.bhl .hero{position:absolute;left:0;top:0;width:100%;height:var(--hd,900px);border-radius:0 0 36px 36px;overflow:hidden;z-index:2}
.bhl .scene{position:absolute;inset:0;transform-origin:50% 30%}
.bhl .h1{position:absolute;left:0;right:0;top:calc(var(--hd,900px) / 2 - 96px);margin:0;text-align:center;font-size:40px;line-height:46px;color:#16151c;z-index:4}
.bhl .h1 span,.bhl .h2 span{display:block}
.bhl .h2{position:absolute;left:0;right:0;top:132px;margin:0;text-align:center;font-size:40px;line-height:46px;color:#16151c;z-index:4;opacity:0}
.bhl .card{position:absolute;left:calc(50% - 445px);top:calc(var(--hd,900px) / 2 - 196px);width:1080px;height:440px;z-index:2}
.bhl .ph{position:absolute;left:0;top:0;width:440px;height:440px;border-radius:30px;overflow:hidden;box-shadow:0 40px 80px -40px rgba(40,30,100,.55),0 0 0 1px rgba(255,255,255,.6)}
.bhl .ph img{width:100%;height:100%;object-fit:cover;display:block}
.bhl .ph small{position:absolute;left:14px;bottom:14px;padding:4px 9px;border-radius:999px;background:rgba(20,18,30,.55);backdrop-filter:blur(6px);color:#fff;font-size:10.5px}
.bhl .callouts{position:absolute;left:-190px;top:0;width:640px;height:440px;pointer-events:none;overflow:visible}
.bhl .co{position:absolute;left:0;width:150px;text-align:right;font-size:12.5px;line-height:1.3;color:#2b2838}
.bhl .co b{display:block;font-size:13.5px;font-weight:600;color:#141414}
.bhl .co i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:1px}
.bhl .facts{position:absolute;left:510px;top:6px;right:0}
.bhl .kick{font-size:12px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--violet)}
.bhl .addr{margin:10px 0 0;font-size:50px;line-height:1;color:#141414}
.bhl .addr-sub{margin-top:10px;font-size:14px;color:#5e5a6e}
.bhl .stats{margin-top:34px;display:grid;grid-template-columns:1fr 1fr 1fr;border-top:1px solid rgba(20,20,20,.12)}
.bhl .stat{padding:18px 18px 0 0}
.bhl .stat + .stat{padding-left:20px;border-left:1px solid rgba(20,20,20,.12)}
.bhl .stat small{display:block;font-size:12px;color:#6b6879}
.bhl .stat b{display:block;margin-top:10px;font-size:42px;line-height:1;font-weight:500;letter-spacing:-.045em;color:#141414}
.bhl .stat em{display:block;margin-top:8px;font-style:normal;font-size:12.5px;color:#4a4658}
.bhl .msg{margin-top:30px;font-size:14px;line-height:1.55;color:#3a3648;max-width:500px}
.bhl .msg p{margin:0;overflow:hidden}
.bhl .msg .t{display:flex;align-items:center;gap:8px;margin-bottom:6px;font-weight:600;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#141414}
.bhl .msg .t i{width:8px;height:8px;border-radius:50%;background:var(--violet);box-shadow:0 0 0 4px rgba(124,58,237,.18)}
.bhl .cur{position:absolute;left:0;top:0;z-index:6;pointer-events:none;opacity:0}
.bhl .cur svg{width:16px;height:16px;display:block;filter:drop-shadow(0 1px 1px rgba(0,0,0,.2))}
.bhl .cur span{position:absolute;left:13px;top:13px;height:20px;padding:0 8px;border-radius:6px;background:var(--violet);color:#fff;font-size:10.5px;font-weight:500;display:flex;align-items:center;white-space:nowrap}
.bhl .hint{position:absolute;left:0;right:0;margin:0 auto;top:calc(var(--hd,900px) - 90px);width:22px;height:34px;border:2px solid rgba(40,30,80,.35);border-radius:12px;z-index:5;opacity:0}
.bhl .hint i{position:absolute;left:50%;top:7px;width:3px;height:7px;margin-left:-1.5px;border-radius:2px;background:rgba(40,30,80,.5);animation:bhl-wheel 1.6s cubic-bezier(.5,0,.3,1) infinite}
@keyframes bhl-wheel{0%{transform:translateY(0);opacity:0}25%{opacity:1}70%{transform:translateY(9px);opacity:0}100%{opacity:0}}
.bhl .panel{position:absolute;left:16px;top:332px;width:calc(50% - 23px);height:calc(var(--hd,900px) - 348px);border-radius:34px;background:#f4f3f1;z-index:1;opacity:0}
.bhl .tabs{position:absolute;left:0;right:0;top:0;height:92px;border-bottom:1.5px solid #e7e5e1}
.bhl .tab{position:absolute;top:32px;cursor:pointer;background:none;border:0;padding:0;text-align:left;font:inherit;color:inherit}
.bhl .tab b{display:block;font-size:14px;font-weight:500;color:#1a1a1a;transition:color .25s}
.bhl .tab small{display:block;margin-top:5px;font-size:11.5px;color:#8d8d8d}
.bhl .tab.off b{color:#a3a3a3}
.bhl .tab:hover b{color:#1a1a1a}
.bhl .bar{position:absolute;bottom:-1.5px;height:1.5px;overflow:hidden}
.bhl .bar i{position:absolute;inset:0 auto 0 0;width:0;background:var(--violet)}
.bhl .copy{position:absolute;left:34px;top:calc(50% - 76px);right:40px}
.bhl .copy h3{margin:0;font-size:46px;line-height:1;color:#111}
.bhl .copy p{margin:24px 0 0;font-size:16px;line-height:25px;color:#3c3c3c;max-width:560px}
.bhl .pic{position:absolute;left:calc(50% + 7px);top:332px;width:calc(50% - 23px);height:calc(var(--hd,900px) - 348px);border-radius:34px;overflow:hidden;z-index:1;opacity:0}
.bhl .glass{position:absolute;left:calc(50% - 290px);top:0;bottom:0;width:581px;display:flex;flex-direction:column;justify-content:center;z-index:2}
.bhl .glass h4{margin:0;font-size:22px;font-weight:600;letter-spacing:-.02em;color:#141414}
.bhl .glass .sub{margin-top:4px;font-size:13px;color:#5e5a6e}
.bhl .rows{margin-top:22px;display:grid;gap:14px}
.bhl .row{display:grid;grid-template-columns:150px 1fr 104px;align-items:center;gap:12px;font-size:14px;color:#222}
.bhl .track{position:relative;height:16px;border-radius:99px;background:rgba(255,255,255,.55)}
.bhl .track i{position:absolute;inset:0 auto 0 0;border-radius:99px}
.bhl .row em{font-style:normal;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;color:#333}
.bhl .legend{margin-top:18px;display:flex;gap:18px;font-size:12px;color:#5e5a6e}
.bhl .legend span{display:flex;align-items:center;gap:6px}
.bhl .legend i{width:9px;height:9px;border-radius:50%}
.bhl .steps{margin:22px 0 0;padding:0;list-style:none;display:grid;gap:18px}
.bhl .steps li{display:grid;grid-template-columns:30px 1fr;gap:14px;align-items:start}
.bhl .steps li > span{width:30px;height:30px;border-radius:50%;background:#141414;color:#fff;font-size:13px;font-weight:600;display:grid;place-items:center}
.bhl .steps b{display:block;font-size:15px;font-weight:600;color:#141414}
.bhl .steps p{margin:3px 0 0;font-size:13px;line-height:1.45;color:#4a4658}
.bhl .steps img{margin-top:10px;width:100%;display:block;border-radius:8px}
.bhl .nums{margin-top:22px;display:grid;grid-template-columns:1fr 1fr;gap:12px}
.bhl .num{padding:0}
.bhl .num b{display:block;font-size:64px;line-height:1;font-weight:500;letter-spacing:-.04em;color:var(--violet)}
.bhl .num small{display:block;margin-top:8px;font-size:14px;color:#4a4658}
.bhl .note{margin-top:26px;padding-top:18px;border-top:1px solid rgba(20,20,20,.12);font-size:14px;line-height:1.5;color:#3a3648}
/* narrow screens: a plain stacked page */
.bhm{min-height:100dvh;background:#fbfaf8;color:#141414;font-family:'DM Sans',system-ui,sans-serif}
.bhm .hero{position:relative;margin:10px;border-radius:26px;overflow:hidden;padding:20px 16px 28px;text-align:center}
.bhm .bh-pill{flex-wrap:wrap;justify-content:center;border-radius:24px}
.bhm .bh-pb{height:38px;padding:0 13px;font-size:13px}
`;

const ease = (x: number) => 1 - Math.pow(1 - x, 3);
const easeIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));

function Bars({ bars }: { bars: PlaceBar[] }) {
  return (
    <>
      <div className="rows">
        {bars.map((b) => (
          <div className="row" key={b.name}>
            <span>{b.name}</span>
            <div className="track">
              <i style={{ width: `${b.bill}%`, background: '#c4b5fd' }} />
              <i style={{ width: `${b.today}%`, background: '#2f2b3a' }} />
            </div>
            <em>
              {b.today}% → {b.bill}%
            </em>
          </div>
        ))}
      </div>
      <div className="legend">
        <span>
          <i style={{ background: '#2f2b3a' }} />
          today
        </span>
        <span>
          <i style={{ background: '#c4b5fd' }} />
          under HB 2186
        </span>
      </div>
    </>
  );
}

/** Callouts on the home lot photo (440 px square): label row y, and the point it marks in photo px. */
const CALLOUTS = [
  { label: 'Room for the unit', note: '27 × 36 ft in the back', color: '#8b5cf6', y: 120, px: 250, py: 140 },
  { label: 'Lot line', note: 'from the city parcels', color: '#ffffff', y: 230, px: 262, py: 232 },
  { label: 'House', note: 'from building outlines', color: '#eab308', y: 330, px: 196, py: 262 },
];

const HEADLINE = ['Room for a backyard home', 'on over a million Pennsylvania lots,', 'read from the sky and the law.'];

function Story(p: BackyardLandingProps) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const { facts } = p;

  useEffect(() => {
    const root = box.current!;
    const pg = page.current!;
    let HD = H;
    const fit = () => {
      // Scale the 1440 x 900 design to fit, then widen or heighten it to fill the whole window.
      const z = Math.min(root.clientWidth / W, root.clientHeight / H) || 1;
      HD = Math.max(H, root.clientHeight / z);
      pg.style.zoom = String(z);
      pg.style.height = `${STORY + HOLD + HD}px`;
      pg.style.setProperty('--wd', `${Math.max(W, root.clientWidth / z)}px`);
      pg.style.setProperty('--hd', `${HD}px`);
      pg.style.setProperty('--dy', `${(HD - H) / 2}px`);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    fit();

    const q = (k: string) => root.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
    const qa = (k: string) => Array.from(root.querySelectorAll<HTMLElement>(`[data-k="${k}"]`));
    const hero = q('hero'), scene = q('scene'), nav = q('nav'), heads = qa('h1'), hint = q('hint');
    const card = q('card'), cur = q('cur'), lines = qa('line'), h2 = q('h2'), h2s = qa('h2s'), panel = q('panel'), tabs = q('tabs'), pic = q('pic');
    const copies = [q('copy0'), q('copy1'), q('copy2')], views = [q('view0'), q('view1'), q('view2')];
    const tabEls = [q('tab0'), q('tab1'), q('tab2')], bars = [q('bar0'), q('bar1'), q('bar2')];

    const soft = (el: HTMLElement, k: number, dy = 0, o = 1, amt = 14) => {
      el.style.opacity = (k * o).toFixed(3);
      el.style.filter = `blur(${((1 - k) * amt).toFixed(2)}px)`;
      el.style.transform = `translateY(${((1 - k) * 10 + dy).toFixed(2)}px)`;
    };
    const reveal = (el: HTMLElement, k: number) => {
      el.style.opacity = k.toFixed(3);
      el.style.maxHeight = `${(k * 60).toFixed(1)}px`;
      el.style.marginTop = `${(k * 8).toFixed(1)}px`;
    };
    const SPLITS = [0.4, 0.6, 0.8, 1];

    const render = (t: number, s: number) => {
      // load: the backdrop opens, the nav, then the headline line by line
      const grow = ease(prog(t, 0.1, 0.9)), collapse = easeIO(prog(s, 0.2, 0.32));
      hero.style.height = `${(HD * grow - (HD - 316) * collapse).toFixed(1)}px`;
      nav.style.opacity = ease(prog(t, 0.72, 1)).toFixed(3);
      // first screen: the headline alone. scroll 1: it lifts away and the lot rises in while the fit test answers
      const out = 1 - easeIO(prog(s, 0.01, 0.06)), lift = -140 * easeIO(prog(s, 0, 0.07));
      heads.forEach((el, i) => soft(el, ease(prog(t, 0.95 + i * 0.2, 1.5 + i * 0.2)), lift * (1 - i * 0.1), out));
      const up = easeIO(prog(s, 0.03, 0.1)), sink = easeIO(prog(s, 0.17, 0.24));
      card.style.transform = `translateY(${(180 * (1 - up) + 420 * sink).toFixed(1)}px) scale(${(0.96 + up * 0.04).toFixed(4)})`;
      card.style.opacity = (up * (1 - prog(s, 0.2, 0.25))).toFixed(3);
      scene.style.transform = `scale(${(1 + 0.03 * up * (1 - collapse)).toFixed(4)})`;
      reveal(lines[0], ease(prog(s, 0.1, 0.125)));
      reveal(lines[1], ease(prog(s, 0.125, 0.15)));
      const ck = easeIO(prog(s, 0.09, 0.16));
      cur.style.opacity = (ease(prog(s, 0.08, 0.1)) * (1 - prog(s, 0.17, 0.2))).toFixed(3);
      cur.style.transform = `translate(${(820 - 570 * ck).toFixed(1)}px,${(60 + 80 * ck).toFixed(1)}px)`;
      hint.style.opacity = (prog(t, 1.8, 2.2) * (1 - prog(s, 0, 0.012))).toFixed(3);
      // scroll 2: the hero folds into a header band, the second headline arrives
      h2.style.opacity = s > 0.27 ? '1' : '0';
      soft(h2s[0], ease(prog(s, 0.28, 0.33)));
      soft(h2s[1], ease(prog(s, 0.3, 0.35)));
      const pk = ease(prog(s, 0.32, 0.4));
      pic.style.opacity = pk.toFixed(3);
      pic.style.filter = `blur(${((1 - pk) * 10).toFixed(2)}px)`;
      panel.style.opacity = ease(prog(s, 0.34, 0.4)).toFixed(3);
      tabs.style.opacity = ease(prog(s, 0.36, 0.42)).toFixed(3);
      // scroll 3: three tabs, each with its copy and its picture
      let active = 0;
      for (let i = 0; i < 3; i++) {
        const inK = i === 0 ? ease(prog(s, 0.38, 0.44)) : easeIO(prog(s, SPLITS[i] - 0.03, SPLITS[i] + 0.03));
        const outK = i === 2 ? 0 : easeIO(prog(s, SPLITS[i + 1] - 0.03, SPLITS[i + 1] + 0.03));
        const k = inK * (1 - outK);
        copies[i].style.opacity = k.toFixed(3);
        copies[i].style.transform = `translateY(${((1 - inK) * 14 - outK * 14).toFixed(1)}px)`;
        copies[i].style.filter = `blur(${((1 - inK) * 7 + outK * 8).toFixed(2)}px)`;
        copies[i].style.pointerEvents = k > 0.5 ? 'auto' : 'none';
        views[i].style.opacity = k.toFixed(3);
        views[i].style.transform = `translateY(${((1 - inK) * 16).toFixed(1)}px) scale(${(0.97 + inK * 0.03 - outK * 0.03).toFixed(4)})`;
        views[i].style.filter = `blur(${((1 - inK) * 8 + outK * 8).toFixed(2)}px)`;
        if (s >= SPLITS[i]) active = i;
        (bars[i].firstElementChild as HTMLElement).style.width = `${(prog(s, SPLITS[i], SPLITS[i + 1]) * 100).toFixed(2)}%`;
      }
      tabEls.forEach((el, i) => el.classList.toggle('off', i !== active));
    };

    const still = navigator.webdriver || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const INTRO = 2.6;
    const t0 = performance.now() - (still ? 10000 : 0);
    let sT = 0, sC = 0, raf = 0;
    const max = () => Math.max(1, root.scrollHeight - root.clientHeight);
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      sT = storyOf(clamp(root.scrollTop / max()));
      sC = still ? sT : sC + (sT - sC) * 0.12;
      if (Math.abs(sT - sC) < 0.0003) sC = sT;
      render(t, sC);
      raf = t < INTRO || sC !== sT ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    root.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', wake);
    const go = (s: number) => root.scrollTo({ top: scrollOf(s) * max(), behavior: still ? 'auto' : 'smooth' });
    const onTab = [0.5, 0.7, 0.95].map((s) => () => go(s));
    tabEls.forEach((el, i) => el.addEventListener('click', onTab[i]));
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      root.removeEventListener('scroll', wake);
      window.removeEventListener('resize', wake);
      tabEls.forEach((el, i) => el.removeEventListener('click', onTab[i]));
    };
  }, []);

  const TABS: [string, string][] = [
    ['The bill', 'House Bill 2186'],
    ['The method', 'Photos, rules, fit test'],
    ['The check', 'Lots looked at by hand'],
  ];
  const COPY: { title: string; body: ReactNode }[] = [
    {
      title: 'The bill',
      body: (
        <>
          House Bill 2186 passed the Pennsylvania House {facts.billVote}. It would let every home lot add one backyard home. Towns must allow at least
          850 sq ft, ask for no more than 4 ft of side and rear yard, and ask for no parking.
        </>
      ),
    },
    {
      title: 'The method',
      body: (
        <>
          A U-Net reads the aerial photos (test mIoU {facts.miou}). The zoning rules of {facts.towns} towns, each with its citation, set the yards. A fit
          test cuts the setbacks off every lot line, takes out the buildings and looks for room.
        </>
      ),
    },
    {
      title: 'The check',
      body: (
        <>
          A person labeled 250 sample lots from the photos. The tool agreed on {facts.handPhilly} in Philadelphia and {facts.handPitt} in Pittsburgh.
          About half the misses are definitions; {facts.handDataErrors} were real data errors.
        </>
      ),
    },
  ];

  return (
    <div ref={box} className="bhl">
      <style>{NAV_CSS + CSS}</style>
      <FloatingNav active="home" k="nav" />
      <div ref={page} className="bhl-body">
        <div className="stage">
          <section className="hero bh-grad" data-k="hero">
            <div className="scene" data-k="scene">
              <div className="card" data-k="card">
                <div className="ph">
                  <img src={p.lotImage} alt="Aerial photo of 305 Alice St, Pittsburgh: the lot line in white, the house in yellow and the spot for a backyard home in violet" />
                  <small>Aerial photo, PEMA 2022</small>
                </div>
                {/* Labels left of the photo, each with a thin line to what it names (points in photo px, photo at x 190). */}
                <svg className="callouts" viewBox="0 0 640 440" aria-hidden>
                  {CALLOUTS.map((c) => (
                    <g key={c.label}>
                      <path d={`M156 ${c.y} H172 L${190 + c.px} ${c.py}`} fill="none" stroke="rgba(20,16,40,.35)" strokeWidth="3" strokeLinecap="round" />
                      <path d={`M156 ${c.y} H172 L${190 + c.px} ${c.py}`} fill="none" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
                      <circle cx={190 + c.px} cy={c.py} r="4.5" fill={c.color} stroke="#fff" strokeWidth="1.5" />
                    </g>
                  ))}
                </svg>
                {CALLOUTS.map((c) => (
                  <div key={c.label} className="co" style={{ left: -190, top: c.y - 17 }}>
                    <b>
                      <i style={{ background: c.color, boxShadow: c.color === '#ffffff' ? 'inset 0 0 0 1px rgba(0,0,0,.25)' : undefined }} />
                      {c.label}
                    </b>
                    {c.note}
                  </div>
                ))}
                <div className="facts">
                  <div className="kick">One lot, tested</div>
                  <h2 className="addr serif">305 Alice St, Pittsburgh</h2>
                  <div className="addr-sub">4,388 sq ft lot · zoned R1D-M · Allegheny County</div>
                  <div className="stats">
                    <div className="stat">
                      <small>Room for</small>
                      <b style={{ color: '#5f7d3f' }}>1,000</b>
                      <em>sq ft, 27 × 36 ft</em>
                    </div>
                    <div className="stat">
                      <small>Today</small>
                      <b>Fits</b>
                      <em>by exception</em>
                    </div>
                    <div className="stat">
                      <small>Under HB 2186</small>
                      <b style={{ color: '#7c3aed' }}>Fits</b>
                      <em>allowed</em>
                    </div>
                  </div>
                  <div className="msg">
                    <div className="t">
                      <i /> Fit test
                    </div>
                    <p data-k="line">The house (yellow) and the setbacks leave a 27 × 36 ft spot in the back yard (violet).</p>
                    <p data-k="line">Every lot gets the same test, today and under the bill.</p>
                  </div>
                </div>
                <div className="cur" data-k="cur">
                  <svg viewBox="0 0 16 16">
                    <path d="M2 1.5l11.5 6.2-5.2 1.3-2.4 4.9z" fill="#7c3aed" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
                  </svg>
                  <span>Fit test</span>
                </div>
              </div>
            </div>

            <h1 className="h1 serif">
              {HEADLINE.map((l) => (
                <span key={l} data-k="h1">
                  {l}
                </span>
              ))}
            </h1>
            <div className="hint" data-k="hint">
              <i />
            </div>
            <h2 className="h2 serif" data-k="h2">
              <span data-k="h2s">From one bill</span>
              <span data-k="h2s">to every backyard.</span>
            </h2>
          </section>

          <section className="panel" data-k="panel">
            <div className="tabs" data-k="tabs">
              {TABS.map(([t, sub], i) => (
                <button type="button" key={t} className={`tab${i ? ' off' : ''}`} data-k={`tab${i}`} style={{ left: 34 + i * 220 }}>
                  <b>{t}</b>
                  <small>{sub}</small>
                </button>
              ))}
              {[0, 1, 2].map((i) => (
                <div key={i} className="bar" data-k={`bar${i}`} style={{ left: i * 232, width: 232 }}>
                  <i />
                </div>
              ))}
            </div>
            {COPY.map((c, i) => (
              <div key={c.title} className="copy" data-k={`copy${i}`} style={{ opacity: 0 }}>
                <h3 className="serif">{c.title}</h3>
                <p>{c.body}</p>
              </div>
            ))}
          </section>

          <section className="pic bh-grad" data-k="pic">
            <div className="glass" data-k="view0" style={{ opacity: 0 }}>
              <h4>A backyard home is legal and fits</h4>
              <div className="sub">Share of lots, today and under HB 2186</div>
              <Bars bars={p.bars} />
            </div>
            <div className="glass" data-k="view1" style={{ opacity: 0 }}>
              <h4>Three steps on every lot</h4>
              <div className="sub">From an aerial photo to a yes or no</div>
              <ol className="steps">
                <li>
                  <span>1</span>
                  <div>
                    <b>Read the photo</b>
                    <p>A U-Net marks buildings (red), trees (green) and open ground (yellow).</p>
                    <img src={p.methodImage} alt="An aerial photo next to the label, a Random Forest and two U-Net results" />
                  </div>
                </li>
                <li>
                  <span>2</span>
                  <div>
                    <b>Set the yards</b>
                    <p>Zoning rules from {facts.towns} towns, each with its citation, cut the setbacks off every lot line.</p>
                  </div>
                </li>
                <li>
                  <span>3</span>
                  <div>
                    <b>Test the fit</b>
                    <p>Take out the buildings and look for the largest open spot left: does a backyard home fit?</p>
                  </div>
                </li>
              </ol>
            </div>
            <div className="glass" data-k="view2" style={{ opacity: 0 }}>
              <h4>Checked by hand</h4>
              <div className="sub">250 sample lots, 600 sq ft unit</div>
              <div className="nums">
                <div className="num">
                  <b>{facts.handPhilly}</b>
                  <small>agree in Philadelphia</small>
                </div>
                <div className="num">
                  <b>{facts.handPitt}</b>
                  <small>agree in Pittsburgh</small>
                </div>
              </div>
              <div className="note">
                {facts.lots} lots tested in {facts.places} places. A backyard home is legal and fits on {facts.detachedToday} today, and on{' '}
                {facts.detachedBill} under the bill.
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Stacked(p: BackyardLandingProps) {
  const { facts } = p;
  return (
    <main className="bhm">
      <style>{NAV_CSS + CSS}</style>
      <section className="hero bh-grad">
        <Nav active="home" />
        <h1 className="serif" style={{ margin: '40px 0 8px', fontSize: 27, lineHeight: '32px', color: '#16151c' }}>
          {HEADLINE.map((l) => (
            <span key={l} style={{ display: 'block' }}>
              {l}
            </span>
          ))}
        </h1>
      </section>
      <section style={{ padding: '8px 16px 40px', display: 'grid', gap: 14 }}>
        <div style={{ background: '#fff', borderRadius: 20, overflow: 'hidden', boxShadow: '0 1px 2px rgba(0,0,0,.06)' }}>
          <img src={p.lotImage} alt="Aerial photo of 305 Alice St, Pittsburgh, with the spot for a backyard home in violet" style={{ width: '100%', display: 'block' }} />
          <div style={{ padding: '14px 16px' }}>
            <b style={{ fontSize: 17 }}>305 Alice St, Pittsburgh</b>
            <p style={{ margin: '4px 0 0', fontSize: 14, color: '#555' }}>Room for a 1,000 sq ft backyard home, today and under HB 2186.</p>
          </div>
        </div>
        {[
          ['The bill', `House Bill 2186 passed the House ${facts.billVote}. It would let every home lot add one backyard home of at least 850 sq ft.`],
          ['The method', `A U-Net reads the aerial photos (mIoU ${facts.miou}), ${facts.towns} towns' zoning rules set the yards, and a fit test looks for room on every lot.`],
          ['What we found', `${facts.lots} lots in ${facts.places} places. A backyard home is legal and fits on ${facts.detachedToday} today, ${facts.detachedBill} under the bill.`],
          ['The check', `A person labeled 250 lots: the tool agreed on ${facts.handPhilly} in Philadelphia and ${facts.handPitt} in Pittsburgh.`],
        ].map(([t, b]) => (
          <div key={t} style={{ background: '#f4f3f1', borderRadius: 20, padding: '18px 18px' }}>
            <h2 className="serif" style={{ margin: 0, fontSize: 28 }}>
              {t}
            </h2>
            <p style={{ margin: '8px 0 0', fontSize: 15, lineHeight: 1.5, color: '#3c3c3c' }}>{b}</p>
          </div>
        ))}
      </section>
    </main>
  );
}

/** The scroll story on wide screens, a stacked page on narrow ones. */
export function BackyardLandingScroll(props: BackyardLandingProps) {
  const query = '(min-width: 900px) and (min-height: 560px)';
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide ? <Story {...props} /> : <Stacked {...props} />;
}

export default BackyardLandingScroll;
