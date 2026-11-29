// Landing for Backyard Homes PA, in the style of a scroll story: the sky opens on load, the headline
// lands line by line and a real lot card rises out of the grass. Scrolling folds the hero into a header
// and steps through three tabs: the bill, the method, the check. The 1440 x 900 design scales to fit;
// narrow screens get a stacked page instead. Reduced motion skips the intro.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Home as HomeIcon, Map as MapIcon, Presentation } from 'lucide-react';

export interface PlaceBar {
  name: string;
  today: number;
  bill: number;
}

export interface BackyardLandingProps {
  slidesHref: string;
  methodHref: string;
  githubHref: string;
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

const CSS = `
.bhl{--ink:#141414;--violet:#7c3aed;position:relative;width:100%;height:100dvh;overflow-x:hidden;overflow-y:auto;scrollbar-width:none;overscroll-behavior:contain;background:#fbfaf8;color:var(--ink)}
.bhl::-webkit-scrollbar{display:none}
.bhl *,.bhm *{box-sizing:border-box}
.bhl-body{width:var(--wd,1440px);margin:0 auto;position:relative;font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:-.01em}
.bhl .stage{position:sticky;top:0;width:var(--wd,1440px);height:var(--hd,900px);overflow:hidden}
.bhl .serif,.bhm .serif{font-family:Newsreader,'Times New Roman',serif;font-variation-settings:'opsz' 72;font-weight:450;letter-spacing:-.035em}
.bhl a,.bhm a{color:inherit;text-decoration:none}
.bh-grad{background:radial-gradient(70% 60% at 18% 12%,#c9d6ff 0%,rgba(201,214,255,0) 70%),radial-gradient(60% 55% at 85% 22%,#f3d4f5 0%,rgba(243,212,245,0) 70%),radial-gradient(80% 60% at 55% 100%,#fde3cf 0%,rgba(253,227,207,0) 70%),linear-gradient(180deg,#eef1fb,#f7f3f4)}
.bhl .hero{position:absolute;left:0;top:0;width:100%;height:var(--hd,900px);border-radius:0 0 36px 36px;overflow:hidden;z-index:2}
.bhl .scene{position:absolute;inset:0;transform-origin:50% 30%}
.bhl .nav{position:absolute;inset:0 0 auto 0;height:110px;z-index:6}
.bh-pill{display:flex;gap:4px;padding:5px;border-radius:999px;background:rgba(255,255,255,.38);border:1px solid rgba(255,255,255,.7);backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 8px 30px -14px rgba(60,50,120,.35),inset 0 1px 0 rgba(255,255,255,.6)}
.bhl .bh-pill{position:absolute;left:50%;top:30px;transform:translateX(-50%)}
.bh-pb{height:42px;padding:0 17px;border-radius:999px;display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:500;color:#1b1b22;cursor:pointer;transition:background .25s,color .25s,transform .2s,box-shadow .25s;white-space:nowrap}
.bh-pb:hover{background:rgba(255,255,255,.75);box-shadow:0 2px 10px -4px rgba(60,50,120,.3);transform:translateY(-1px)}
.bh-pb:active{transform:translateY(0) scale(.97)}
.bh-pb:focus-visible{outline:2px solid var(--violet,#7c3aed);outline-offset:2px}
.bh-pb.on{background:rgba(20,18,30,.88);color:#fff}
.bh-pb.on:hover{background:rgba(20,18,30,.95)}
.bh-pb svg{flex:none}
.bhl .h1{position:absolute;left:0;right:0;top:calc(150px + var(--dy,0px));margin:0;text-align:center;font-size:40px;line-height:46px;color:#16151c;z-index:4}
.bhl .h1 span,.bhl .h2 span{display:block}
.bhl .h2{position:absolute;left:0;right:0;top:132px;margin:0;text-align:center;font-size:40px;line-height:46px;color:#16151c;z-index:4;opacity:0}
.bhl .card{position:absolute;left:calc(50% - 348px);top:calc(340px + var(--dy,0px));width:696px;height:380px;border-radius:26px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.8);backdrop-filter:blur(14px);z-index:2;box-shadow:0 30px 70px -36px rgba(50,40,110,.45)}
.bhl .card .ph{position:absolute;left:18px;top:18px;width:300px;height:344px;border-radius:16px;overflow:hidden;background:#cfd8d2}
.bhl .card .ph img{width:100%;height:100%;object-fit:cover;display:block}
.bhl .card .ph small{position:absolute;left:10px;bottom:10px;padding:3px 8px;border-radius:6px;background:rgba(0,0,0,.55);color:#fff;font-size:10.5px}
.bhl .card .hd{position:absolute;left:340px;top:26px;right:24px}
.bhl .card .hd b{display:block;font-size:19px;font-weight:600;letter-spacing:-.02em}
.bhl .card .hd span{display:block;margin-top:3px;font-size:12px;color:#8a8a8a}
.bhl .tiles{position:absolute;left:340px;top:88px;right:24px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.bhl .tile{background:#fff;border-radius:12px;padding:11px 12px;height:92px}
.bhl .tile small{display:block;font-size:11px;color:#a3a3a3}
.bhl .tile b{display:block;margin-top:10px;font-size:25px;line-height:1;font-weight:500;letter-spacing:-.04em}
.bhl .tile em{display:block;margin-top:5px;font-style:normal;font-size:10.5px;color:#555}
.bhl .msg{position:absolute;left:340px;top:196px;right:24px;background:#fff;border-radius:12px;padding:11px 13px;font-size:12px;line-height:1.45;color:#3a3a3a}
.bhl .msg p{margin:0;overflow:hidden}
.bhl .msg .t{display:flex;align-items:center;gap:7px;font-weight:600;font-size:11.5px;color:#141414}
.bhl .msg .t i{width:8px;height:8px;border-radius:50%;background:var(--violet)}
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

function GithubMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2 0-.3-.5-1.5.2-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.6 18.3 5 18.3 5c.7 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1.1.9 2.2v3.3c0 .3.1.7.8.6A12 12 0 0 0 12 .3" />
    </svg>
  );
}

function Nav({ slidesHref, toolHref, methodHref, githubHref }: { slidesHref: string; toolHref: string; methodHref: string; githubHref: string }) {
  return (
    <div className="bh-pill">
      <span className="bh-pb on">
        <HomeIcon size={15} /> Home
      </span>
      <a className="bh-pb" href={slidesHref}>
        <Presentation size={15} /> Slides
      </a>
      <a className="bh-pb" href={toolHref}>
        <MapIcon size={15} /> Tool
      </a>
      <a className="bh-pb" href={methodHref} target="_blank" rel="noreferrer">
        <BookOpen size={15} /> Method
      </a>
      <a className="bh-pb" href={githubHref} target="_blank" rel="noreferrer">
        <GithubMark /> GitHub
      </a>
    </div>
  );
}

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
      pg.style.height = `${STORY + HD}px`;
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
      // load: the backdrop opens, the nav, the headline line by line, then the lot card rises
      const grow = ease(prog(t, 0.1, 0.9)), collapse = easeIO(prog(s, 0.2, 0.32));
      hero.style.height = `${(HD * grow - (HD - 316) * collapse).toFixed(1)}px`;
      nav.style.opacity = ease(prog(t, 0.72, 1)).toFixed(3);
      // scroll 1: the copy lifts away, the card climbs while the fit test answers
      const out = 1 - easeIO(prog(s, 0.015, 0.1)), lift = -110 * easeIO(prog(s, 0, 0.12));
      heads.forEach((el, i) => soft(el, ease(prog(t, 0.95 + i * 0.2, 1.5 + i * 0.2)), lift * (1 - i * 0.1), out));
      const up = ease(prog(t, 1.5, 2.2)), climb = easeIO(prog(s, 0.02, 0.13)), sink = easeIO(prog(s, 0.17, 0.24));
      card.style.transform = `translateY(${(60 * (1 - up) - 160 * climb + 420 * sink).toFixed(1)}px) scale(${(1 + climb * 0.04).toFixed(4)})`;
      card.style.opacity = (up * (1 - prog(s, 0.2, 0.25))).toFixed(3);
      scene.style.transform = `scale(${(1 + 0.045 * climb * (1 - collapse)).toFixed(4)})`;
      reveal(lines[0], ease(prog(s, 0.06, 0.09)));
      reveal(lines[1], ease(prog(s, 0.09, 0.12)));
      const ck = easeIO(prog(s, 0.04, 0.15));
      cur.style.opacity = (ease(prog(s, 0.03, 0.06)) * (1 - prog(s, 0.17, 0.2))).toFixed(3);
      cur.style.transform = `translate(${(600 - 380 * ck).toFixed(1)}px,${(30 + 120 * ck).toFixed(1)}px)`;
      hint.style.opacity = (prog(t, 2.2, 2.6) * (1 - prog(s, 0, 0.015))).toFixed(3);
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
      sT = clamp(root.scrollTop / max());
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
    const go = (s: number) => root.scrollTo({ top: s * max(), behavior: still ? 'auto' : 'smooth' });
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
      <style>{CSS}</style>
      <div ref={page} className="bhl-body">
        <div className="stage">
          <section className="hero bh-grad" data-k="hero">
            <div className="scene" data-k="scene">
              <div className="card" data-k="card">
                <div className="ph">
                  <img src={p.lotImage} alt="Aerial photo of 305 Alice St, Pittsburgh: the lot line in white, the house in yellow and the spot for a backyard home in violet" />
                  <small>Aerial photo, PEMA 2022</small>
                </div>
                <div className="hd">
                  <b>305 Alice St, Pittsburgh</b>
                  <span>4,388 sq ft lot · zoned R1D-M</span>
                </div>
                <div className="tiles">
                  <div className="tile">
                    <small>Room for</small>
                    <b style={{ color: '#5f7d3f' }}>1,000</b>
                    <em>sq ft, 27 × 36 ft</em>
                  </div>
                  <div className="tile">
                    <small>Today</small>
                    <b>Fits</b>
                    <em>by exception</em>
                  </div>
                  <div className="tile">
                    <small>HB 2186</small>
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
                <div className="cur" data-k="cur">
                  <svg viewBox="0 0 16 16">
                    <path d="M2 1.5l11.5 6.2-5.2 1.3-2.4 4.9z" fill="#7c3aed" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
                  </svg>
                  <span>Fit test</span>
                </div>
              </div>
            </div>

            <nav className="nav" data-k="nav">
              <Nav slidesHref={p.slidesHref} toolHref={p.toolHref} methodHref={p.methodHref} githubHref={p.githubHref} />
            </nav>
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
      <style>{CSS}</style>
      <section className="hero bh-grad">
        <Nav slidesHref={p.slidesHref} toolHref={p.toolHref} methodHref={p.methodHref} githubHref={p.githubHref} />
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
