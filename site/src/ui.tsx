import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { big, COINS, match, month, usd, type Detail, type Facts, type Stock } from './data';
import type { Source } from './wallet';

// Greens and reds are left out, because here they mean up and down.
const HUES = [215, 245, 270, 300, 330, 60, 85, 230];
/** The ticker on a tinted tile. A drawn symbol would look like a real logo, and it isn't one. */
export function Logo({ id, size = 46 }: { id: string; name?: string; size?: number }) {
  const coin = COINS.find(c => c.id === id), n = [...id].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7), text = id.split('.')[0];
  return <svg className={coin ? 'logo coin' : 'logo'} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ '--h': HUES[n % 8], background: coin?.color, borderRadius: size * .26 } as CSSProperties}>
    <text x="16" y="16.500" dominantBaseline="middle" textAnchor="middle" fontSize={[0, 15, 13.5, 11.5, 9.6, 8][Math.min(5, text.length)]} fontWeight="700">{text}</text>
  </svg>;
}

/** Type a name or ticker and pick from the matches. A menu can't hold thousands of companies. */
export function Picker({ stocks, id, pick, label = 'Company' }: { stocks: Stock[]; id: string; pick: (s: string) => void; label?: string }) {
  const now = stocks.find(s => s.symbol === id), [text, setText] = useState<string>(), [at, setAt] = useState(0), box = useId();
  const open = text != null, list = open ? match(stocks, text).slice(0, 7) : [];
  const take = (s?: Stock) => { setText(undefined); setAt(0); if (s && s.symbol !== id) pick(s.symbol); };
  return <div className="picker"><label htmlFor={box}>{label}</label>
    <input id={box} role="combobox" aria-expanded={open} aria-controls={box + 'l'} aria-autocomplete="list" aria-activedescendant={open && list[at] ? box + at : undefined} autoComplete="off" placeholder="Name or ticker"
      value={text ?? (now ? `${now.name} (${now.symbol})` : '')} onFocus={() => { setText(''); setAt(0); }} onBlur={() => setText(undefined)} onChange={e => { setText(e.target.value); setAt(0); }}
      onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) setText(''); else setAt(Math.max(0, Math.min(list.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))); } else if (e.key === 'Enter') { e.preventDefault(); if (open) take(list[at]); } else if (e.key === 'Escape') setText(undefined); }} />
    {open && <ul id={box + 'l'} role="listbox" aria-label="Companies">{list.map((s, i) => <li key={s.symbol} id={box + i} role="option" aria-selected={i === at} onMouseDown={e => { e.preventDefault(); take(s); }}><Logo id={s.symbol} size={32} /><span><b>{s.name}</b><small>{s.symbol}</small></span></li>)}{!list.length && <li className="dim">No company matches that</li>}</ul>}</div>;
}

export function Spark({ line, up }: { line: number[]; up: boolean }) {
  const lo = Math.min(...line), hi = Math.max(...line);
  return <svg width="96" height="32" viewBox="-2 -2 100 36" className={up ? 'good' : 'bad'} aria-hidden="true"><polyline fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinejoin="round" points={line.map((v, i) => `${i / (line.length - 1) * 96},${(hi - v) / (hi - lo || 1) * 32}`).join(' ')} /></svg>;
}

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, set] = useState(0);
  useEffect(() => { const o = new ResizeObserver(e => set(Math.round(e[0].contentRect.width))); if (ref.current) o.observe(ref.current); return () => o.disconnect(); }, []);
  return [ref, w] as const;
}

export function Fan({ stock, detail, h = 360 }: { stock: Stock; detail: Detail; h?: number }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number>(), past = detail.history.slice(w < 520 ? -34 : -70), k = past.length - 1, T = stock.wild ? k : k + 26, pw = w - 62, foot = h - 34;
  const all = [...past.map(p => p[1]), ...(stock.wild ? [] : [stock['6m'][0], stock['6m'][2]])], lo = Math.min(...all), hi = Math.max(...all);
  const X = (i: number) => i / T * pw, Y = (v: number) => 44 + (hi - v) / (hi - lo || 1) * (foot - 54), b = stock.base, m = stock['1m'], s = stock['6m'];
  const band = (q: number) => { const at = (f: number[], i: 0 | 2) => f[1] + (f[i] - f[1]) * q; return `${X(k)},${Y(b)} ${X(k + 4)},${Y(at(m, 2))} ${X(T)},${Y(at(s, 2))} ${X(T)},${Y(at(s, 0))} ${X(k + 4)},${Y(at(m, 0))}`; };
  const line = past.map((p, i) => `${X(i).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' '), fade = useId(), seen = at != null ? past[at] : undefined;
  return <div ref={ref} className="chart" style={{ height: h }} onPointerLeave={() => setAt(undefined)} onPointerMove={e => { const i = Math.round((e.clientX - e.currentTarget.getBoundingClientRect().left) / pw * T); setAt(i >= 0 && i <= k ? i : undefined); }}>{w > 0 && <svg width={w} height={h} role="img" aria-label={`${stock.name}: past price${stock.wild ? '' : `, then a six-month range of ${usd(s[0], true)} to ${usd(s[2], true)}`}`}>
    <defs><linearGradient id={fade} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--ink)" stopOpacity=".13" /><stop offset="1" stopColor="var(--ink)" stopOpacity="0" /></linearGradient></defs>
    {[0, .33, .66, 1].map(q => <line key={q} x1="0" x2={pw} y1={44 + q * (foot - 54)} y2={44 + q * (foot - 54)} stroke="var(--line)" />)}
    {!stock.wild && <><polygon className="fan" points={band(1)} /><polygon className="fan" points={band(.5)} /></>}
    <polygon fill={`url(#${fade})`} points={`0,${foot} ${line} ${X(k)},${foot}`} /><polyline className="past" fill="none" strokeWidth="2.500" strokeLinejoin="round" points={line} />
    {!stock.wild && <polyline className="mid" fill="none" strokeWidth="2.500" strokeDasharray="2 6" strokeLinecap="round" points={`${X(k)},${Y(b)} ${X(k + 4)},${Y(m[1])} ${X(T)},${Y(s[1])}`} />}
    <line x1={X(k)} x2={X(k)} y1="36" y2={foot} stroke="var(--mid)" strokeDasharray="3 4" /><circle className="dot" cx={X(k)} cy={Y(b)} r="7" />
    {!stock.wild && [2, 1, 0].map(i => <text key={i} className="strong" x={X(T) + 9} y={Y(s[i]) + 5}>{usd(s[i], true)}</text>)}
    <text x="0" y={h - 8}>{new Date(past[0][0] + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</text><text x={X(k)} y={h - 8} textAnchor="middle">Now</text>{!stock.wild && <text x={X(T)} y={h - 8} textAnchor="middle">6 months</text>}
    {seen && <><line x1={X(at!)} x2={X(at!)} y1="34" y2={foot} stroke="var(--ink)" /><circle className="dot" cx={X(at!)} cy={Y(seen[1])} r="6" /></>}
  </svg>}{seen && <div className="read" style={{ left: Math.max(84, Math.min(w - 84, X(at!))) }}><b>{usd(seen[1])}</b>{new Date(seen[0] + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>}</div>;
}

/** Where 8 in 10 prices should land. Every row uses one scale, so a longer bar really is a wider range. */
export function Range({ f, base, most }: { f: [number, number, number, number] | number[]; base: number; most: number }) {
  const P = (v: number) => Math.max(0, Math.min(100, (v / base - (1 - most * .6)) / (most * 1.6) * 100));
  return <span className="range"><i aria-hidden="true"><u style={{ left: P(f[0]) + '%', right: 100 - P(f[2]) + '%' }} /><em style={{ left: P(base) + '%' }} /></i>{usd(f[0], true)} to {usd(f[2], true)}</span>;
}

/** Grey shapes that hold the place of text while it loads. */
export const Ghost = ({ text }: { text: string }) => <div className="ghost"><p className="sr" role="status">{text}</p><i /><i /><i /></div>;

/** A hundred windows. A lit one is a price that landed inside the range. */
export const Windows = ({ lit }: { lit: number }) => <div className="windows" role="img" aria-label={`${Math.round(lit)} of 100 windows are lit`}>{Array.from({ length: 100 }, (_, i) => <i key={i} className={i * 37 % 100 < Math.round(lit) ? 'lit' : ''} />)}</div>;

export function Analysts({ a, price }: { a: Facts['analysts']; price: number }) {
  const { low, average, high } = a, share = (n: [number, number, number]) => Math.round(n[0] / (n[0] + n[1] + n[2]) * 100);
  return <div><div className="votes" role="img" aria-label={`${a.buy} buy, ${a.hold} hold, ${a.sell} sell`}><i style={{ flexGrow: a.buy }} /><i style={{ flexGrow: a.hold }} /><i style={{ flexGrow: a.sell }} /></div>
    <div className="row spread"><span><b>{a.buy}</b> buy</span><span><b>{a.hold}</b> hold</span><span><b>{a.sell}</b> sell</span></div>
    {a.month && <p className="small dim">{share([a.buy, a.hold, a.sell])}% say buy in {month(a.month)}{a.before && a.before_month && a.before[0] + a.before[1] + a.before[2] > 0 ? `, against ${share(a.before)}% in ${month(a.before_month)}` : ''}. Ratings from Finnhub.</p>}
    {low != null && average != null && high != null && <Targets low={low} average={average} high={high} price={price} />}</div>;
}

function Targets({ low, average, high, price }: { low: number; average: number; high: number; price: number }) {
  const lo = Math.min(low, price), hi = Math.max(high, price), P = (v: number) => 4 + (v - lo) / (hi - lo) * 92;
  return <><div className="target"><span style={{ left: P(price) + '%' }} className="now"><b>{usd(price, true)}</b>now</span><hr />{([['low', low, 'lowest'], ['avg', average, 'average'], ['high', high, 'highest']] as const).map(([c, v, t]) => <span key={c} className={'pt ' + c} style={{ left: P(v) + '%' }} title={t} />)}<em className="nowdot" style={{ left: P(price) + '%' }} /></div>
    <div className="row spread small"><span>Lowest {usd(low, true)}</span><span>Average {usd(average, true)}</span><span>Highest {usd(high, true)}</span></div></>;
}

export function Earnings({ e }: { e: Facts['earnings'] }) {
  return <div>{e.map(([name, made, want]) => <Line key={name} a={name} b={<>{usd(made)} <small className={made >= want ? 'good' : 'bad'}>{made === want ? 'as expected' : `${made > want ? 'above' : 'below'} ${usd(want)}`}</small></>} />)}
    <p className="small dim">Profit for each share, next to what analysts expected. Quarters follow the company’s own year. From Finnhub.</p></div>;
}

export function Quarters({ q }: { q: Facts['quarters'] }) {
  const top = Math.max(...q.flatMap(x => [x[1], x[2] ?? 0])), guessed = q.every(x => x[2] != null), beat = q.filter(x => x[2] != null && x[1] >= x[2]).length;
  return <div><div className="quarters">{q.map(([n, made, want]) => <div key={n}><div>{want != null && <i style={{ height: want / top * 100 + '%' }} />}<i className={want == null || made >= want ? 'up' : 'down'} style={{ height: made / top * 100 + '%' }} /></div>{n}<b>{big(made)}</b></div>)}</div><p className="small dim">{guessed ? `Grey is what analysts expected. It beat them in ${beat} of 4 quarters.` : 'Each quarter is named by the month it ended.'}</p></div>;
}

export function BankCard({ s, on, pick }: { s: Source; on?: boolean; pick?: () => void }) {
  const body = <><svg viewBox="0 0 300 186" aria-hidden="true">{[48, 78, 108, 138, 168].map(r => <circle key={r} cx="276" cy="15" r={r} fill="none" stroke="currentColor" opacity=".22" strokeWidth="1.300" />)}</svg>
    <span className="row spread"><b>{s.name}</b><span>Demo</span></span><span className="num">{s.number}{s.balance != null && <em>{usd(s.balance / 100)}</em>}</span></>;
  return pick ? <button type="button" className={`bankcard ${s.kind}`} aria-pressed={on} onClick={pick}>{body}</button> : <div className={`bankcard ${s.kind}`}>{body}</div>;
}

export function Seg<T extends string>({ value, set, options, label }: { value: T; set: (v: T) => void; options: [T, string][]; label: string }) {
  return <div className="seg" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length},1fr)` }}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => set(v)}>{t}</button>)}</div>;
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return createPortal(<dialog ref={ref} aria-label={title} onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close(); }}><div className="dialog"><div className="row spread"><h2>{title}</h2><button type="button" className="x" aria-label="Close" onClick={() => ref.current!.close()}>×</button></div>{children}</div></dialog>, document.body);
}
export const Odds = ({ v }: { v: number }) => <b className={v >= .55 ? 'good' : v < .45 ? 'bad' : ''}>{Math.round(v * 100)}%</b>;
export const Change = ({ v, text }: { v: number | null; text: string }) => <span className={v == null || Math.abs(v) < .0005 ? '' : v > 0 ? 'good' : 'bad'}>{text}</span>;
export const Pill = ({ v, text }: { v: number; text: string }) => <span className={'pill ' + (Math.abs(v) < .0005 ? '' : v > 0 ? 'good' : 'bad')}>{text}</span>;
export const Line = ({ a, b }: { a: ReactNode; b: ReactNode }) => <div className="line"><span>{a}</span><b>{b}</b></div>;
