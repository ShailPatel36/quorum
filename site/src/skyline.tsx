// The market drawn as a city: one building per company, taller when it trades more, colored by today's change.
import { useEffect, useMemo, useRef, useState } from 'react';
import { pct, usd, type Stock } from './data';
import { Change, Logo } from './ui';

type RGB = [number, number, number];
type Block = { s: Stock; x: number; y: number; w: number; h: number; wait: number; far: number };
const hex = (c: string): RGB => { const n = parseInt(c.trim().slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t) as RGB;
const paint = (c: RGB) => `rgb(${c.map(Math.round).join()})`;

/** Lays the companies out from the center: the most traded get the middle of town. */
function plan(stocks: Stock[], W: number, H: number): Block[] {
  if (!W || !H) return [];
  const phone = W < 700, w = Math.max(phone ? 21 : 32, Math.min(76, Math.sqrt(W * H * .72 / stocks.length))), top = H * (phone ? .68 : .56), midX = W * (phone ? .6 : .68), midY = H * (phone ? .87 : .8);
  const spots: { x: number; y: number; d: number }[] = [];
  for (let row = 0; top + row * w / 2 < H + w * 1.5; row++) for (let x = row % 2 ? 0 : -w; x < W + w; x += 2 * w) { const y = top + row * w / 2; spots.push({ x, y, d: Math.hypot((x - midX) / W, (y - midY) / H * .7) }); }
  const ranked = [...stocks].sort((a, b) => b.traded - a.traded), most = ranked[0]?.traded || 1, far = Math.max(...spots.map(s => s.d));
  return spots.sort((a, b) => a.d - b.d).slice(0, ranked.length)
    .map((p, i) => ({ s: ranked[i], x: p.x, y: p.y, w: w * .74, h: 4 + H * (phone ? .3 : .56) * (ranked[i].traded / most) ** .46, wait: p.d / far, far: Math.max(0, 1 - (p.y - top) / (H * .12)) }))
    .sort((a, b) => a.y - b.y);
}

export function Skyline({ stocks, dark }: { stocks: Stock[]; dark: boolean }) {
  const box = useRef<HTMLDivElement>(null), art = useRef<HTMLCanvasElement>(null), grown = useRef(0), [size, setSize] = useState([0, 0]), [on, setOn] = useState<Block>();
  const blocks = useMemo(() => plan(stocks, size[0], size[1]), [stocks, size]);
  useEffect(() => { const el = box.current!, see = new ResizeObserver(() => { setSize([el.clientWidth, el.clientHeight]); setOn(undefined); }); see.observe(el); return () => see.disconnect(); }, []);
  useEffect(() => {
    const c = art.current!, g = c.getContext('2d'); if (!g || !blocks.length) return;
    const css = getComputedStyle(document.documentElement), read = (n: string) => hex(css.getPropertyValue(n)), bg = read('--bg'), ink = read('--ink'), up = read(dark ? '--up' : '--good'), down = read('--down');
    const plain = mix(bg, ink, dark ? .17 : .13), black: RGB = [0, 0, 0], white: RGB = [255, 255, 255], dpr = Math.min(2, devicePixelRatio || 1);
    c.width = size[0] * dpr; c.height = size[1] * dpr;
    const draw = (t: number) => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size[0], size[1]);
      const face = (color: RGB, p: number[]) => { g.fillStyle = g.strokeStyle = paint(color); g.lineWidth = .6; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); g.stroke(); };
      for (const b of blocks) {
        const q = Math.min(1, Math.max(0, t * 1.7 - b.wait * .7)), h = b.h * (1 - (1 - q) ** 4), day = b.s.day ?? 0, { x, y, w } = b, k = w / 2, r = y - h;
        let color = mix(plain, day > 0 ? up : down, Math.abs(day) < .0005 ? 0 : Math.min(1, .16 + Math.abs(day) / .035) * (dark ? .82 : .9));
        color = mix(color, bg, b.far * .75); if (on && on.s.symbol === b.s.symbol) color = read('--mid');
        face(mix(color, black, dark ? .5 : .3), [x - w, r, x, r + k, x, y + k, x - w, y]);
        face(mix(color, black, dark ? .28 : .13), [x + w, r, x, r + k, x, y + k, x + w, y]);
        face(mix(color, white, dark ? .06 : .22), [x, r - k, x + w, r, x, r + k, x - w, r]);
      }
      if (t < 1) return;
      const used: number[][] = []; g.font = '620 13px Geist, system-ui, sans-serif'; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = 5;
      for (const b of [...blocks].sort((a, z) => z.s.traded - a.s.traded).slice(0, 40)) {
        const y = b.y - b.h - b.w / 2 - 7, half = g.measureText(b.s.symbol).width / 2 + 7;
        if (used.length >= (size[0] < 700 ? 5 : 12) || used.some(u => Math.abs(u[0] - b.x) < u[2] + half && Math.abs(u[1] - y) < 20) || blocks.some(o => o.y > b.y && o.y - o.h - o.w / 2 < y && Math.abs(o.x - b.x) < o.w + half * .6)) continue;
        used.push([b.x, y, half]); g.strokeStyle = paint(bg); g.fillStyle = paint(ink); g.strokeText(b.s.symbol, b.x, y); g.fillText(b.s.symbol, b.x, y);
      }
    };
    if (grown.current || matchMedia('(prefers-reduced-motion: reduce)').matches) { grown.current = 1; draw(1); return; }
    let id = 0, start = 0; const step = (now: number) => { start ||= now; const t = Math.min(1, (now - start) / 1500); draw(t); if (t < 1) id = requestAnimationFrame(step); else grown.current = 1; };
    id = requestAnimationFrame(step); return () => cancelAnimationFrame(id);
  }, [blocks, on, dark, size]);
  const find = (e: React.PointerEvent | React.MouseEvent) => { const r = art.current!.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    for (let i = blocks.length - 1; i >= 0; i--) { const b = blocks[i], edge = (b.w - Math.abs(x - b.x)) / 2; if (edge > 0 && y > b.y - b.h - edge && y < b.y + edge) return b; } };
  const touch = useRef(false), rise = stocks.filter(s => (s.day ?? 0) > .0005).length, fall = stocks.filter(s => (s.day ?? 0) < -.0005).length;
  return <div className="skyline" ref={box} onPointerLeave={() => !touch.current && setOn(undefined)}>
    <canvas ref={art} role="img" aria-label={`A city where each building is a company. ${rise} of these ${stocks.length} are up today and ${fall} are down.`} style={{ cursor: on ? 'pointer' : undefined }}
      onPointerMove={e => { if (e.pointerType !== 'touch') { touch.current = false; const b = find(e); if (b?.s.symbol !== on?.s.symbol) setOn(b); } }} onPointerDown={e => { touch.current = e.pointerType === 'touch'; }}
      onClick={e => { const b = find(e); if (touch.current) setOn(b); else if (b) location.hash = 'stock-' + b.s.symbol; }} />
    {on && <a className="tip" href={'#stock-' + on.s.symbol} tabIndex={-1} style={{ left: Math.max(130, Math.min(size[0] - 130, on.x)), top: Math.max(84, on.y - on.h - on.w / 2 - 10) }}><Logo id={on.s.symbol} size={38} /><span><b>{on.s.name}</b><small>{usd(on.s.price)} {on.s.day != null && <Change v={on.s.day} text={`${pct(on.s.day)} today`} />}</small></span></a>}
  </div>;
}
