import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { connect, getCoins, getStocks, pct, preview, usd, type State, type Stock } from './data';
import { Money } from './money';
import { Ask, Crypto, News, Search, StockPage, Stocks } from './pages';
import { Skyline } from './skyline';
import './style.css';
import { Logo, Picker, Pill, Windows } from './ui';
import { useWallet } from './wallet';

const LINKS = [['stocks', 'Stocks'], ['news', 'News'], ['crypto', 'Crypto'], ['money', 'My money'], ['ask', 'Ask'], ['search', 'Search']] as const;
const VIEWS: Record<string, string> = { stocks: 'Stocks', watchlist: 'Watchlist', record: 'Track record' };
const TABS: [string, string, string][] = [['stocks', 'Stocks', 'M4 20V11M10 20V4M16 20v-8M21 20H3'], ['news', 'News', 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-3 2M8 9h5M8 13h5'], ['ask', 'Ask', 'M4 5h16v11H10l-5 4v-4H4z'], ['money', 'Money', 'M4 7h15a1 1 0 0 1 1 1v10H5a1 1 0 0 1-1-1zM4 7l11-3v3M16 13h1'], ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01']];
const page = () => location.hash.slice(1) || 'home';
type Theme = '' | 'dark' | 'light';
const saved = (): Theme => { try { return (localStorage.getItem('quorum-theme') as Theme) || ''; } catch { return ''; } };

function Movers({ title, list }: { title: string; list: Stock[] }) {
  return <section className="panel"><h2>{title}</h2><ul className="list">{list.map(s => <li key={s.symbol}><Logo id={s.symbol} size={44} /><a href={'#stock-' + s.symbol}><b>{s.name}</b><small>{s.symbol}</small></a><span className="cost"><b>{usd(s.price)}</b><Pill v={s.day!} text={pct(s.day!)} /></span></li>)}</ul></section>;
}

/** How many stocks moved by how much today, from big falls to big gains. */
const STEPS: [string, string, number, number][] = [['5% or more', 'bad', -9e9, -.05], ['3 to 5%', 'bad', -.05, -.03], ['1 to 3%', 'bad', -.03, -.01], ['Under 1%', 'bad', -.01, -.0005], ['Flat', '', -.0005, .0005], ['Under 1%', 'good', .0005, .01], ['1 to 3%', 'good', .01, .03], ['3 to 5%', 'good', .03, .05], ['5% or more', 'good', .05, 9e9]];

function Home({ stocks, state, dark }: { stocks: Stock[]; state: State; dark: boolean }) {
  const { city, up, down, flat, best, worst, steps } = useMemo(() => {
    const ranked = [...stocks].sort((a, b) => b.traded - a.traded), moved = ranked.filter(s => s.day != null), known = moved.slice(0, 500).sort((a, b) => b.day! - a.day!);
    const up = moved.filter(s => s.day! > .0005).length, down = moved.filter(s => s.day! < -.0005).length;
    return { city: ranked.slice(0, innerWidth < 760 ? 360 : 620), steps: STEPS.map(([, tone, lo, hi]) => moved.filter(s => tone === 'bad' ? s.day! >= lo && s.day! < hi : tone ? s.day! > lo && s.day! <= hi : s.day! >= lo && s.day! <= hi).length), up, down, flat: moved.length - up - down, best: known.filter(s => s.day! > 0).slice(0, 5), worst: known.filter(s => s.day! < 0).slice(-5).reverse() };
  }, [stocks]);
  const card = state.cards['1m'], w = useWallet(), n = (x: number) => x.toLocaleString('en-US');
  return <><section className="hero"><Skyline stocks={city} dark={dark} />
    <div className="hero-top"><h1>See the whole market at once</h1><p>Each building is {state.sample ? 'an invented' : 'a'} company. Taller ones trade more. Green is up today and red is down.</p><Picker stocks={stocks} id="" pick={s => { location.hash = 'stock-' + s; }} label="Look up a company" /></div></section>
    <div className="page home">
      <section className="breadth"><h2 className="big-h">{up === down ? 'As many stocks are up as down today' : `More stocks are ${up > down ? 'up' : 'down'} than ${up > down ? 'down' : 'up'} today`}</h2>
        <div className="spreadchart">{STEPS.map(([t, tone], i) => <div key={i} className={tone}><span><b>{n(steps[i])}</b><i style={{ height: steps[i] / Math.max(...steps) * 84 + '%' }} /></span><em><span className="sr">{tone === 'bad' ? 'Down ' : tone ? 'Up ' : ''}</span>{t}</em></div>)}</div>
        <p className="sums"><span><b className="bad">{n(down)}</b> down</span><span><b>{n(flat)}</b> unchanged</span><span><b className="good">{n(up)}</b> up</span></p></section>
      <div className="half movers"><Movers title="Biggest gains in the 500 most traded" list={best} /><Movers title="Biggest falls in the 500 most traded" list={worst} /></div>
      <section className="proof"><Windows lit={card.inside_pct} /><div><h2>{card.inside_pct}% of past prices landed inside our one-month range</h2><p>Each lit window is 1 in every 100. The goal is 80%. We checked {n(card.forecasts)} past forecasts, and we show the misses too.</p><a className="btn" href="#record">See the track record</a></div></section>
      <nav className="ways" aria-label="More to do"><a href="#money"><strong>{usd(w.cash / 100)}</strong><b>Practice with pretend money</b><span>Buy and sell without risking anything.</span></a><a href="#search"><q>What are the main risks?</q><b>Search company reports</b><span>Get the answer in the company’s own words.</span></a><a href="#ask"><q>Is {stocks[0].name} risky?</q><b>Ask a question</b><span>Get a plain answer about a stock or a money word.</span></a></nav></div></>;
}

function App() {
  const [state, setState] = useState<State>(), [stocks, setStocks] = useState<Stock[]>([]), [err, setErr] = useState(''), [at, setAt] = useState(page), [theme, setTheme] = useState<Theme>(saved), [more, setMore] = useState(false), [top, setTop] = useState(true), [, redraw] = useState(0), w = useWallet();
  const dark = theme ? theme === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches, other = dark ? 'Light mode' : 'Dark mode', flip = () => setTheme(dark ? 'light' : 'dark');
  useEffect(() => { let timer = 0, on = true;
    const tick = async () => { let wait = 3000; try { const s = await connect(); if (!on) return; setState(s); setErr(s.error); if (s.forecast) { getCoins(s.sample).then(() => on && redraw(x => x + 1)); const rows = await getStocks(); if (!on) return; setStocks(rows); wait = 60000; } } catch (e) { if (on) setErr((e as Error).message); } if (on && !preview) timer = window.setTimeout(tick, wait); };
    tick(); return () => { on = false; clearTimeout(timer); }; }, []);
  useEffect(() => { const f = () => { setAt(page()); setMore(false); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => redraw(x => x + 1)); }, []);
  useEffect(() => { const r = document.documentElement; r.dataset.theme = dark ? 'dark' : 'light'; try { theme ? localStorage.setItem('quorum-theme', theme) : 0; } catch { /* storage is off */ } }, [theme, dark]);
  useEffect(() => { const f = () => setTop(scrollY < 40); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f); }, []);
  const stock = at.startsWith('stock-') ? stocks.find(s => s.symbol === at.slice(6)) : undefined, here = at in VIEWS || at.startsWith('stock-') ? 'stocks' : at;
  const heading = stock ? `${stock.name} (${stock.symbol})` : VIEWS[at] ?? LINKS.find(([h]) => h === here)?.[1];
  useEffect(() => { document.title = heading ? heading + ' | Quorum' : 'Quorum'; }, [heading]);
  let body;
  if (!state || !stocks.length) body = <div className="page"><h1>{err ? 'Something is in the way' : state && !state.forecast ? state.status : 'Opening Quorum'}</h1>{state && !state.forecast && <div className="meter"><i style={{ width: state.done * 100 + '%' }} /></div>}<p className="lead">{err || (state?.forecast ? 'Loading the latest prices.' : 'The first run on real data reads years of prices, so it can take several minutes.')}</p></div>;
  else if (stock) body = <StockPage stock={stock} state={state} />;
  else body = here === 'stocks' ? <Stocks stocks={stocks} state={state} view={at === 'watchlist' || at === 'record' ? at : 'stocks'} /> : at === 'news' ? <News stocks={stocks} pick={s => { location.hash = 'stock-' + s; }} /> : at === 'crypto' ? <Crypto sample={state.sample} /> : at === 'money' ? <Money stocks={stocks} paper={state.paper} sample={state.sample} /> : at === 'ask' ? <Ask stocks={stocks} state={state} /> : at === 'search' ? <Search stocks={stocks} /> : <Home stocks={stocks} state={state} dark={dark} />;
  return <><header className={top && stocks.length && at === 'home' && !state?.sample ? 'over' : ''}><a className="word" href="#home"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M1 15h7v12H1zM10.500 1h7v26h-7zM20 9h7v18h-7z" /></svg>Quorum</a><nav aria-label="Main">{LINKS.map(([h, t]) => <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{t}</a>)}</nav><button type="button" className="theme" onClick={flip} aria-label={other} title={other}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={dark ? 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400' : 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z'} /></svg></button><a className="chip" href="#money">${Math.floor(w.cash / 100).toLocaleString('en-US')} pretend</a></header>
    {state?.sample && <p className="banner">Demo with invented companies and made-up prices. <a href="https://github.com/ShailPatel36/quorum" target="_blank" rel="noopener noreferrer">See the code on GitHub</a></p>}
    {err && stocks.length > 0 && <p className="banner" role="status">{err}</p>}<main key={stock ? at : here}>{body}</main>
    <footer>{state?.sample && 'Sample data and invented companies. '}Forecasts can be wrong. This is not financial advice.</footer>
    <nav className="tabs" aria-label="Sections">{TABS.map(([h, t, d]) => { const a = <><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}</>; return h === 'more' ? <button key={h} type="button" aria-expanded={more} onClick={() => setMore(!more)}>{a}</button> : <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{a}</a>; })}{more && <div className="more">{LINKS.filter(([h]) => ['crypto', 'search'].includes(h)).map(([h, t]) => <a key={h} href={'#' + h}>{t}</a>)}</div>}</nav></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
