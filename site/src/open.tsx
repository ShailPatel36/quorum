// The public site. Company figures come from the SEC, and live prices only ever appear inside TradingView's own widgets.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { big, longDay, match, sourceName, type Stock } from './data';
import { Skyline } from './open-skyline';
import './open-style.css';
import './open.css';
import { Logo, Picker, Quarters, Spark } from './ui';

export const Ghost = ({ text }: { text: string }) => <div className="ghost"><p className="sr" role="status">{text}</p><i /><i /><i /></div>;
export const Windows = ({ lit }: { lit: number }) => <div className="windows" role="img" aria-label={`${Math.round(lit)} of 100 windows are lit`}>{Array.from({ length: 100 }, (_, i) => <i key={i} className={i * 37 % 100 < Math.round(lit) ? 'lit' : ''} />)}</div>;
export const Pill = ({ v, text }: { v: number; text: string }) => <span className={'pill ' + (Math.abs(v) < .0005 ? '' : v > 0 ? 'good' : 'bad')}>{text}</span>;

type Company = { symbol: string; name: string; group: string; chart: string; sales: number; growth: number | null; margin: number | null; profit: number | null;
  quarters: [string, number][]; source: { form: string; filed: string; period: string; url: string }; reports: [form: string, day: string, url: string][] };
type Row = Company & Stock;
type Hit = { title: string; text: string; published: string; url: string };
type Ranked = [hit: number, words: number | null, meaning: number | null][];
type Found = { hits: Hit[]; asked: { keyword: Ranked; vector: Ranked; hybrid: Ranked }[] };

const CODE = 'https://github.com/ShailPatel36/quorum';
const LINKS = [['companies', 'Companies'], ['markets', 'Live markets'], ['search', 'Search reports']] as const;
const ICONS: Record<string, string> = { home: 'M4 11l8-7 8 7v9H4z', companies: 'M4 20V11M10 20V4M16 20v-8M21 20H3', markets: 'M3 17l6-6 4 4 8-9M15 6h6v6', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5' };
const page = () => location.hash.slice(1) || 'home', n = (x: number) => x.toLocaleString('en-US');
const get = async <T,>(path: string): Promise<T> => { const r = await fetch('./' + path); if (!r.ok) throw new Error('This part did not load. Reload the page to try again.'); return r.json(); };
/** Percent, as the SEC file has it: 12.5 means 12.5%. */
const gain = (v: number) => (Math.abs(v) < .05 ? '' : v > 0 ? '+' : '−') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 1, minimumFractionDigits: Math.abs(v) >= 100 ? 0 : 1 }) + '%';
const Growth = ({ v }: { v: number | null }) => v == null ? <span className="dim">Not known</span> : <Pill v={Math.abs(v) < .05 ? 0 : v} text={gain(v)} />;
/** The city and the search box were made for stocks: height comes from `traded` and color from `day`. Here they are sales and growth. */
const asRow = (c: Company): Row => ({ ...c, traded: c.sales, day: c.growth == null ? null : c.growth / 100 * .15 }) as unknown as Row;

/** One TradingView widget. Their terms ask for the credit line to stay. */
function Live({ kind, set, tall, dark, label, href = 'https://www.tradingview.com/' }: { kind: string; set: object; tall: number; dark: boolean; label: string; href?: string }) {
  const box = useRef<HTMLDivElement>(null), config = JSON.stringify({ ...set, width: '100%', height: tall, locale: 'en', colorTheme: dark ? 'dark' : 'light', theme: dark ? 'dark' : 'light', isTransparent: false });
  useEffect(() => { const el = box.current!, wait = setTimeout(() => { const at = document.createElement('div'), s = document.createElement('script'); at.className = 'tradingview-widget-container__widget'; s.src = `https://s3.tradingview.com/external-embedding/embed-widget-${kind}.js`; s.async = true; s.textContent = config; el.append(at, s); }, 0);
    return () => { clearTimeout(wait); el.textContent = ''; }; }, [kind, config]);
  return <div className="tv" role="region" aria-label={label} style={{ '--tall': tall + 'px' } as React.CSSProperties}><div className="tradingview-widget-container" ref={box} /><p className="credit"><a href={href} target="_blank" rel="noopener noreferrer nofollow">{label} by TradingView</a></p></div>;
}

const STEPS: [string, string, number, number][] = [['20% or more', 'bad', -9e9, -20], ['10 to 20%', 'bad', -20, -10], ['5 to 10%', 'bad', -10, -5], ['Under 5%', 'bad', -5, 0], ['Under 5%', 'good', 0, 5], ['5 to 10%', 'good', 5, 10], ['10 to 20%', 'good', 10, 20], ['20% or more', 'good', 20, 9e9]];
function Top({ title, list }: { title: string; list: Row[] }) {
  return <section className="panel"><h2>{title}</h2><ul className="list">{list.map(c => <li key={c.symbol}><Logo id={c.symbol} size={44} /><a href={'#stock-' + c.symbol}><b>{c.name}</b><small>{c.symbol}</small></a><span className="cost"><b>{big(c.sales)}</b><Growth v={c.growth} /></span></li>)}</ul></section>;
}

function Home({ rows, dark }: { rows: Row[]; dark: boolean }) {
  const { city, known, steps, up, down, best, worst, paid, told } = useMemo(() => {
    const known = rows.filter(c => c.growth != null), top = rows.slice(0, 500).filter(c => c.growth != null).sort((a, b) => b.growth! - a.growth!), told = rows.filter(c => c.margin != null);
    return { city: rows.slice(0, innerWidth < 760 ? 360 : 620), known, up: known.filter(c => c.growth! > 0).length, down: known.filter(c => c.growth! < 0).length, best: top.slice(0, 5), worst: top.slice(-5).reverse(), told,
      steps: STEPS.map(([, tone, lo, hi]) => known.filter(c => tone === 'bad' ? c.growth! > lo && c.growth! <= hi && c.growth! < 0 : c.growth! >= lo && c.growth! < hi).length), paid: told.filter(c => c.margin! > 0).length };
  }, [rows]);
  const share = Math.round(paid / told.length * 100);
  return <><section className="hero"><Skyline stocks={city} dark={dark} about={`A city where each building is a company. ${city.filter(c => (c.growth ?? 0) > 0).length} of these ${city.length} are selling more than a year ago.`} note={s => { const c = s as Row; return <>{big(c.sales)} in sales {c.growth != null && <span className={c.growth < 0 ? 'bad' : 'good'}>{gain(c.growth)}</span>}</>; }} />
    <div className="hero-top"><h1>See corporate America at once</h1><p>Each building is a real company. Taller ones sell more. Green is growing and red is shrinking.</p><Picker stocks={rows} id="" pick={s => { location.hash = 'stock-' + s; }} label="Look up a company" /></div></section>
    <div className="page home">
      <section className="breadth"><h2 className="big-h">{up > down ? 'More companies are growing than shrinking' : up < down ? 'More companies are shrinking than growing' : 'As many companies are growing as shrinking'}</h2>
        <div className="spreadchart" style={{ gridTemplateColumns: 'repeat(8,1fr)' }}>{STEPS.map(([t, tone], i) => <div key={i} className={tone}><span><b>{n(steps[i])}</b><i style={{ height: steps[i] / Math.max(...steps) * 84 + '%' }} /></span><em><span className="sr">{tone === 'bad' ? 'Down ' : 'Up '}</span>{t}</em></div>)}</div>
        <p className="sums"><span><b className="bad">{n(down)}</b> selling less</span><span><b className="good">{n(up)}</b> selling more</span></p><p className="small dim">Sales in the latest quarter, compared with a year earlier, for {n(known.length)} companies.</p></section>
      <div className="half movers"><Top title="Growing fastest in the 500 largest" list={best} /><Top title="Shrinking fastest in the 500 largest" list={worst} /></div>
      <section className="proof"><Windows lit={share} /><div><h2>{share}% of these companies made a profit in the last year</h2><p>Each lit window is 1 in every 100. This counts {n(told.length)} companies that reported both sales and profit to the SEC.</p><a className="btn" href="#companies">See every company</a></div></section>
      <nav className="ways" aria-label="More to do" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,320px),1fr))' }}><a href="#markets"><q>How is the market doing today?</q><b>See live markets</b><span>Prices, crypto and news from TradingView.</span></a><a href="#search"><q>What are the main risks?</q><b>Search company reports</b><span>Get the answer in the company’s own words.</span></a></nav>
      <section className="full"><h2>The full app does more</h2><p>It adds price forecasts that are checked against what really happened, practice trades with fake money, and AI agents that argue for and against a stock. It runs on your own computer with your own free keys, because its price data can’t be shown on a public website.</p><a className="btn" href={CODE} target="_blank" rel="noopener noreferrer">See the code on GitHub</a></section></div></>;
}

function Companies({ rows }: { rows: Row[] }) {
  const [q, setQ] = useState(''), [group, setGroup] = useState(''), [sort, setSort] = useState('sales'), [most, setMost] = useState(25), groups = useMemo(() => [...new Set(rows.map(c => c.group))].sort(), [rows]);
  const list = useMemo(() => { const by: Record<string, (a: Row, b: Row) => number> = { sales: (a, b) => b.sales - a.sales, up: (a, b) => (b.growth ?? -1e9) - (a.growth ?? -1e9), down: (a, b) => (a.growth ?? 1e9) - (b.growth ?? 1e9), margin: (a, b) => (b.margin ?? -1e9) - (a.margin ?? -1e9), name: (a, b) => a.name.localeCompare(b.name) };
    const some = (match(rows, q) as Row[]).filter(c => !group || c.group === group); return q.trim() ? some : [...some].sort(by[sort]); }, [rows, q, group, sort]);
  return <div className="page"><h1>US companies</h1><p className="lead">{n(rows.length)} large companies that file reports with the SEC, with their sales over the last four quarters.</p>
    <div className="filters"><label>Company<input type="search" value={q} placeholder="Name or ticker" onChange={e => { setQ(e.target.value); setMost(25); }} /></label>
      <label>Industry<select value={group} onChange={e => { setGroup(e.target.value); setMost(25); }}><option value="">All</option>{groups.map(g => <option key={g}>{g}</option>)}</select></label>
      <label>Sort by<select value={sort} onChange={e => setSort(e.target.value)}><option value="sales">Largest sales</option><option value="up">Fastest growth</option><option value="down">Biggest drop in sales</option><option value="margin">Highest profit margin</option><option value="name">Name</option></select></label></div>
    {list.length ? <table><thead><tr><th>Company</th><th>Sales</th><th>Growth</th><th className="w2">Profit margin</th><th className="w1">Last 4 quarters</th></tr></thead><tbody>{list.slice(0, most).map(c => <tr key={c.symbol}><td><a href={'#stock-' + c.symbol}><Logo id={c.symbol} /><span><b>{c.name}</b><small>{c.symbol}, {c.group}</small></span></a></td><td>{big(c.sales)}</td><td><Growth v={c.growth} /></td><td className="w2">{c.margin == null ? <span className="dim">Not known</span> : (c.margin < 0 ? '−' : '') + Math.abs(c.margin).toFixed(1) + '%'}</td><td className="w1"><Spark line={c.quarters.map(x => x[1])} up={(c.growth ?? 0) >= 0} /></td></tr>)}</tbody></table> : <p className="empty">No company matches that. Try another name or industry.</p>}
    {list.length > most && <button type="button" className="btn line-btn" onClick={() => setMost(most + 50)}>Show more companies</button>}</div>;
}

const FORMS: Record<string, string> = { '10-K': 'Yearly report', '10-Q': 'Quarterly report', '8-K': 'Announcement' };
function CompanyPage({ c, dark, asks }: { c: Row; dark: boolean; asks: boolean }) {
  const facts: [string, string][] = [['Sales, last year', big(c.sales)], ...(c.growth != null ? [['Sales growth', gain(c.growth)]] as [string, string][] : []), ...(c.profit != null ? [[c.profit < 0 ? 'Loss, last year' : 'Profit, last year', big(Math.abs(c.profit))]] as [string, string][] : []), ...(c.margin != null ? [['Profit margin', (c.margin < 0 ? '−' : '') + Math.abs(c.margin).toFixed(1) + '%']] as [string, string][] : [])];
  const at = `https://www.tradingview.com/symbols/${c.chart.replace(':', '-')}/`;
  return <div className="page openpage"><div className="title"><Logo id={c.symbol} size={64} /><div><h1>{c.name}</h1><p className="dim">{c.symbol}, {c.group}</p></div></div>
    <div className="with-side"><div><Live kind="advanced-chart" tall={innerWidth < 760 ? 420 : 520} dark={dark} label={`${c.symbol} chart`} href={at} set={{ symbol: c.chart, interval: 'D', range: '12M', style: '3', hide_side_toolbar: true, allow_symbol_change: false, save_image: false, timezone: 'America/New_York' }} />
      <p className="small dim" style={{ margin: '12px 0 0' }}>Prices come from TradingView and can be delayed.</p>
      <section><h2>The business</h2><dl className="facts">{facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl><p className="small dim">From the <a href={c.source.url} target="_blank" rel="noopener noreferrer">{c.source.form} filed {longDay(c.source.filed)}</a>, up to {longDay(c.source.period)}. A year here means the last four quarters. Growth compares the latest quarter with a year earlier.</p></section>
      <section><h2>Latest news</h2><Live kind="timeline" tall={480} dark={dark} label={`${c.symbol} news`} href={at} set={{ feedMode: 'symbol', symbol: c.chart, displayMode: 'regular' }} /></section></div>
      <aside><section className="panel"><h2>Sales by quarter</h2><Quarters q={c.quarters.map(([a, b]) => [a, b, null])} /></section>
        <section className="panel"><h2>Reports to the SEC</h2><ul className="list docs">{c.reports.map(([form, when, url]) => <li key={url}><a href={url} target="_blank" rel="noopener noreferrer"><b>{FORMS[form]}</b><time dateTime={when}>{longDay(when)}</time></a></li>)}</ul>{asks && <a className="btn line-btn" href={'#search-' + c.symbol} style={{ marginTop: 18, width: '100%' }}>Search these reports</a>}</section></aside></div></div>;
}

function Markets({ dark }: { dark: boolean }) {
  const tab = (title: string, list: [string, string][]) => ({ title, symbols: list.map(([s, d]) => ({ s, d })) });
  return <div className="page"><h1>Live markets</h1><p className="lead">Prices and news from TradingView. Some prices can be delayed.</p>
    <section><h2>The S&P 500 today</h2><Live kind="stock-heatmap" tall={innerWidth < 760 ? 460 : 620} dark={dark} label="Stock map" set={{ dataSource: 'SPX500', grouping: 'sector', blockSize: 'market_cap_basic', blockColor: 'change', hasTopBar: false, isZoomEnabled: true, hasSymbolTooltip: true }} /></section>
    <div className="half" style={{ marginTop: 48 }}><section><h2>Prices</h2><Live kind="market-overview" tall={620} dark={dark} label="Prices" set={{ dateRange: '12M', showChart: true, showSymbolLogo: true, tabs: [tab('Crypto', [['COINBASE:BTCUSD', 'Bitcoin'], ['COINBASE:ETHUSD', 'Ethereum'], ['COINBASE:SOLUSD', 'Solana']]), tab('Funds', [['AMEX:SPY', 'S&P 500 fund'], ['NASDAQ:QQQ', 'Nasdaq 100 fund'], ['AMEX:DIA', 'Dow Jones fund'], ['AMEX:IWM', 'Smaller companies fund']]), tab('Stocks', [['NASDAQ:AAPL', 'Apple'], ['NASDAQ:NVDA', 'NVIDIA'], ['NASDAQ:MSFT', 'Microsoft'], ['NASDAQ:AMZN', 'Amazon']])] }} /></section>
      <section><h2>News</h2><Live kind="timeline" tall={620} dark={dark} label="News" set={{ feedMode: 'market', market: 'stock', displayMode: 'regular' }} /></section></div></div>;
}

function Search({ rows, index, start }: { rows: Row[]; index: { asks: string[]; companies: string[] }; start: string }) {
  const some = useMemo(() => index.companies.map(s => rows.find(c => c.symbol === s)).filter(c => c != null), [rows, index]);
  const [id, setId] = useState(some.some(c => c.symbol === start) ? start : some[0].symbol), [q, setQ] = useState(0), [got, setGot] = useState<Found & { id: string }>(), [err, setErr] = useState('');
  useEffect(() => { let on = true; setErr(''); get<Found>(`search/${id}.json`).then(x => on && setGot({ ...x, id })).catch(e => on && setErr(e.message)); return () => { on = false; }; }, [id]);
  const name = some.find(c => c.symbol === id)!.name, r = got?.id === id ? got.asked[q] : undefined, hit = (x: Ranked[number]) => got!.hits[x[0]];
  const col = (t: string, sub: string, list: Ranked, how: (x: Ranked[number], i: number) => string, c = '') => <div className={'col ' + c}><h2>{t}</h2><p>{sub}</p>{list.length ? <ol>{list.slice(0, 4).map((x, i) => <li key={x[0]}><b>{sourceName(hit(x).title)}</b><small>{how(x, i)}</small></li>)}</ol> : <p className="none">No match</p>}</div>;
  return <div className="page"><h1>Search company reports</h1><p className="lead">Pick a company and a question. The answers are quoted from its reports to the SEC.</p>
    <div className="filters"><Picker stocks={some} id={id} pick={setId} label={`Company, one of ${some.length}`} /></div>
    <div className="tries">{index.asks.map((t, i) => <button type="button" key={t} aria-pressed={q === i} onClick={() => setQ(i)}>{t}</button>)}</div>{err && <p className="problem">{err}</p>}
    {!r && !err && <Ghost text={`Loading ${name}’s reports`} />}
    {r && (r.hybrid.length ? <ol className="found">{r.hybrid.slice(0, 4).map(x => <li key={x[0]} className="card"><h2><a href={hit(x).url} target="_blank" rel="noopener noreferrer">{sourceName(hit(x).title)}</a></h2><p>{hit(x).text}</p></li>)}</ol> : <p className="empty">Nothing in {name}’s reports matches that. Try another question.</p>)}
    {r && r.hybrid.length > 0 && <details className="how"><summary>How this search works</summary><p className="lead">Two searches run at once. One looks for your words and the other for similar meaning. Their results are joined, and a small model then rereads the best 20. These answers were saved ahead of time. The full app takes any question.</p>
      <div className="pipe">{col('By exact words', 'It looks for the same words.', r.keyword, (_, i) => `Place ${i + 1}`)}{col('By meaning', 'It looks for similar ideas.', r.vector, (_, i) => `Place ${i + 1}`)}{col('Joined', 'The final order, with each search’s place.', r.hybrid, x => [x[1] && `words: ${x[1]}`, x[2] && `meaning: ${x[2]}`].filter(Boolean).join(', '), 'joined')}</div></details>}</div>;
}

function App() {
  const [data, setData] = useState<{ read: string; rows: Row[]; index: { asks: string[]; companies: string[] } }>(), [err, setErr] = useState(''), [at, setAt] = useState(page), [top, setTop] = useState(true), [, redraw] = useState(0);
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('quorum-theme') || ''; } catch { return ''; } });
  const dark = theme ? theme === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches, other = dark ? 'Light mode' : 'Dark mode';
  useEffect(() => { Promise.all([get<{ read: string; companies: Company[] }>('companies.json'), get<{ asks: string[]; companies: string[] }>('search/index.json')]).then(([c, index]) => { const rows = c.companies.map(asRow), has = new Set(rows.map(r => r.symbol)); setData({ read: c.read, rows, index: { ...index, companies: index.companies.filter(s => has.has(s)) } }); }).catch(e => setErr(e.message)); }, []);
  useEffect(() => { const f = () => { setAt(page()); scrollTo(0, 0); }, g = () => setTop(scrollY < 40), m = matchMedia('(prefers-color-scheme: light)'), h = () => redraw(x => x + 1); addEventListener('hashchange', f); addEventListener('scroll', g, { passive: true }); m.addEventListener('change', h); return () => { removeEventListener('hashchange', f); removeEventListener('scroll', g); m.removeEventListener('change', h); }; }, []);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; try { if (theme) localStorage.setItem('quorum-theme', theme); } catch { /* storage is off */ } }, [theme, dark]);
  const one = at.startsWith('stock-') ? data?.rows.find(c => c.symbol === at.slice(6)) : undefined, here = at.startsWith('stock-') ? 'companies' : at.startsWith('search') ? 'search' : LINKS.some(([h]) => h === at) ? at : 'home';
  const heading = one ? `${one.name} (${one.symbol})` : LINKS.find(([h]) => h === here)?.[1];
  useEffect(() => { document.title = heading ? heading + ' | Quorum' : 'Quorum'; }, [heading]);
  const body = !data ? <div className="page"><h1>{err ? 'Something is in the way' : 'Opening Quorum'}</h1><p className="lead">{err || 'Loading the companies.'}</p></div>
    : one ? <CompanyPage key={one.symbol} c={one} dark={dark} asks={data.index.companies.includes(one.symbol)} /> : here === 'companies' ? <Companies rows={data.rows} /> : here === 'markets' ? <Markets dark={dark} /> : here === 'search' ? <Search key={at} rows={data.rows} index={data.index} start={at.slice(7)} /> : <Home rows={data.rows} dark={dark} />;
  return <><header className={top && data && here === 'home' ? 'over' : ''}><a className="word" href="#home"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M1 15h7v12H1zM10.500 1h7v26h-7zM20 9h7v18h-7z" /></svg>Quorum</a><nav aria-label="Main">{LINKS.map(([h, t]) => <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{t}</a>)}</nav><button type="button" className="theme" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={other} title={other}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={dark ? 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400' : 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z'} /></svg></button><a className="chip" href={CODE} target="_blank" rel="noopener noreferrer">GitHub</a></header>
    <main key={one ? at : here}>{body}</main>
    <footer>{data && `Company figures read from the SEC on ${longDay(data.read)}. `}Live prices and news are from TradingView. This is not financial advice.</footer>
    <nav className="tabs" aria-label="Sections" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>{[['home', 'Home'], ...LINKS].map(([h, t]) => <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[h]} /></svg>{t.split(' ').pop()!.replace(/^./, x => x.toUpperCase()).replace('Reports', 'Search')}</a>)}</nav></>;
}
createRoot(document.getElementById('root')!).render(<App />);
