// The market drawn as a city: one building per company, taller when it trades more, colored by today's change.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { City } from './city';
import { pct, usd, type Stock } from './data';
import { Change, Logo } from './ui';

/** The public site has no prices, so it passes its own words for the picture (`about`) and for one building (`note`). */
export function Skyline({ stocks, dark, about, note }: { stocks: Stock[]; dark: boolean; about?: string; note?: (s: Stock) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), art = useRef<HTMLCanvasElement>(null), tags = useRef<HTMLDivElement>(null), tip = useRef<HTMLAnchorElement>(null), city = useRef<City>(undefined), drag = useRef({ down: false, x: 0, far: 0, touch: false });
  const [on, setOn] = useState<Stock>(), latest = useRef({ stocks, dark, on }); latest.current = { stocks, dark, on };
  const place = () => { const c = city.current, s = latest.current.on, el = tip.current, w = box.current?.clientWidth ?? 0, p = c && s && c.where(s); if (el && p) { el.style.left = Math.max(140, Math.min(w - 140, p.x)) + 'px'; el.style.top = Math.max(150, p.y - 14) + 'px'; } };
  useEffect(() => { let live = true, see: ResizeObserver | undefined;
    // Without 3D graphics the page keeps its sky, headline and search.
    import('./city').then(({ build }) => { if (!live) return; const el = box.current!, c = city.current = build(art.current!, tags.current!, latest.current.stocks, latest.current.dark, matchMedia('(prefers-reduced-motion: reduce)').matches);
      c.onMove(place); c.night(latest.current.dark); see = new ResizeObserver(() => { const words = el.parentElement!.querySelector<HTMLElement>('.hero-top')!; c.size(el.clientWidth, el.clientHeight, el.clientWidth < 760 ? words.offsetTop + words.offsetHeight + 46 : 132, [words.offsetLeft + Math.max(...[...words.children].map(x => (x as HTMLElement).offsetLeft + (x as HTMLElement).offsetWidth)), words.offsetTop + words.offsetHeight]); }); see.observe(el); }).catch(e => { box.current?.parentElement?.classList.add('plain'); console.warn('The 3D city could not start.', e); });
    return () => { live = false; see?.disconnect(); city.current?.end(); city.current = undefined; }; }, []);
  useEffect(() => { city.current?.night(dark); }, [dark]);
  useEffect(() => { if (city.current) city.current.update(stocks); }, [stocks]);
  useEffect(() => { city.current?.choose(on); place(); }, [on]);
  const find = (e: React.PointerEvent | React.MouseEvent) => { const r = art.current!.getBoundingClientRect(); return city.current?.find(e.clientX - r.left, e.clientY - r.top); };
  const rise = stocks.filter(s => (s.day ?? 0) > .0005).length, fall = stocks.filter(s => (s.day ?? 0) < -.0005).length;
  return <div className="skyline" ref={box} onPointerLeave={() => { drag.current.down = false; if (!drag.current.touch) setOn(undefined); }}>
    <i className="sky day" /><i className="sky night" />
    <canvas ref={art} role="img" aria-label={about ?? `A city where each building is a company. ${rise} of these ${stocks.length} are up today and ${fall} are down.`} style={{ cursor: on ? 'pointer' : 'grab' }}
      onPointerDown={e => { drag.current = { down: true, x: e.clientX, far: 0, touch: e.pointerType === 'touch' }; }} onPointerUp={() => { drag.current.down = false; }} onPointerCancel={() => { drag.current.down = false; }}
      onPointerMove={e => { const d = drag.current; if (d.down) { const by = e.clientX - d.x; d.x = e.clientX; d.far += Math.abs(by); if (d.far > 5) { city.current?.turn(-by * .005); return; } } if (e.pointerType !== 'touch') { d.touch = false; const s = find(e); if (s?.symbol !== on?.symbol) setOn(s); } }}
      onClick={e => { if (drag.current.far > 5) return; const s = find(e); if (drag.current.touch) setOn(s); else if (s) location.hash = 'stock-' + s.symbol; }} />
    <div className="tags" ref={tags} aria-hidden="true" />
    {on && <a className="tip" ref={tip} href={'#stock-' + on.symbol} tabIndex={-1}><Logo id={on.symbol} size={40} /><span><b>{on.name}</b><small>{note ? note(on) : <>{usd(on.price)} {on.day != null && <Change v={on.day} text={`${pct(on.day)} today`} />}</>}</small></span></a>}
  </div>;
}
