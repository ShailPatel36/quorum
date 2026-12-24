import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { connect, getCoins, getStocks, pct, preview, usd, type State, type Stock } from './data';
import { Money } from './money';
import { Ask, Crypto, News, Record, Search, StockPage, Stocks } from './pages';
import { Skyline } from './skyline';
import './style.css';
import { Change, Logo, Picker } from './ui';
import { useWallet } from './wallet';

const LINKS = [['stocks', 'Stocks'], ['news', 'News'], ['crypto', 'Crypto'], ['money', 'My money'], ['ask', 'Ask'], ['search', 'Search'], ['record', 'Track record']] as const;
const TABS: [string, string, string][] = [['stocks', 'Stocks', 'M4 20V11M10 20V4M16 20v-8M21 20H3'], ['news', 'News', 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-3 2M8 9h5M8 13h5'], ['ask', 'Ask', 'M4 5h16v11H10l-5 4v-4H4z'], ['money', 'Money', 'M4 7h15a1 1 0 0 1 1 1v10H5a1 1 0 0 1-1-1zM4 7l11-3v3M16 13h1'], ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01']];
const page = () => location.hash.slice(1) || 'home';
type Theme = '' | 'dark' | 'light';
const saved = (): Theme => { try { return (localStorage.getItem('quorum-theme') as Theme) || ''; } catch { return ''; } };

function Movers({ title, list }: { title: string; list: Stock[] }) {
  return <section><h2>{title}</h2><ul className="list">{list.map(s => <li key={s.symbol}><Logo id={s.symbol} size={44} /><a href={'#stock-' + s.symbol}><b>{s.name}</b><small>{s.symbol}</small></a><span className="end"><b>{usd(s.price)}</b><Change v={s.day} text={pct(s.day!)} /></span></li>)}</ul></section>;
}

function Home({ stocks, state, dark }: { stocks: Stock[]; state: State; dark: boolean }) {
  const { city, up, down, flat, best, worst } = useMemo(() => {
    const ranked = [...stocks].sort((a, b) => b.traded - a.traded), moved = ranked.filter(s => s.day != null), known = moved.slice(0, 500).sort((a, b) => b.day! - a.day!);
    const up = moved.filter(s => s.day! > .0005).length, down = moved.filter(s => s.day! < -.0005).length;
    return { city: ranked.slice(0, 420), up, down, flat: moved.length - up - down, best: known.filter(s => s.day! > 0).slice(0, 5), worst: known.filter(s => s.day! < 0).slice(-5).reverse() };
  }, [stocks]);
  const card = state.cards['1m'], n = (x: number) => x.toLocaleString('en-US');
  return <><section className="hero"><Skyline stocks={city} dark={dark} />
    <div className="hero-top"><h1>See the whole market at once</h1><Picker stocks={stocks} id="" pick={s => { location.hash = 'stock-' + s; }} label="Look up a company" /><p>Each building is {state.sample ? 'an invented' : 'a'} company. The taller it is, the more it trades. Green is up today and red is down.</p></div></section>
    <div className="page home">
      <section className="breadth"><h2 className="big-h">{up === down ? 'As many stocks are up as down today' : `More stocks are ${up > down ? 'up' : 'down'} than ${up > down ? 'down' : 'up'} today`}</h2>
        <div className="votes" aria-hidden="true"><i style={{ flexGrow: up }} /><i style={{ flexGrow: flat }} /><i style={{ flexGrow: down }} /></div><div className="row spread"><span><b>{n(up)}</b> up</span><span><b>{n(flat)}</b> unchanged</span><span><b>{n(down)}</b> down</span></div></section>
      <div className="half movers"><Movers title="Biggest gains in the 500 most traded" list={best} /><Movers title="Biggest falls in the 500 most traded" list={worst} /></div>
      <section className="proof"><p className="huge">{card.inside_pct}%</p><div><h2>of past prices landed inside our one-month range</h2><p>The goal is 80%. We checked {n(card.forecasts)} past forecasts, and we show the misses too.</p><a className="btn" href="#record">See the track record</a></div></section>
      <nav className="ways" aria-label="More to do">{[['money', 'Practice with pretend money', 'Buy and sell without risking anything.'], ['search', 'Search company reports', 'Get the answer in the company’s own words.'], ['ask', 'Ask a question', 'Get a plain answer about a stock or a money word.']].map(([h, t, x]) => <a key={h} href={'#' + h}><b>{t}</b><span>{x}</span></a>)}</nav></div></>;
}

function App() {
  const [state, setState] = useState<State>(), [stocks, setStocks] = useState<Stock[]>([]), [err, setErr] = useState(''), [at, setAt] = useState(page), [theme, setTheme] = useState<Theme>(saved), [more, setMore] = useState(false), [, redraw] = useState(0), w = useWallet();
  const dark = theme ? theme === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches, other = dark ? 'Light mode' : 'Dark mode', flip = () => setTheme(dark ? 'light' : 'dark');
  useEffect(() => { let timer = 0, on = true;
    const tick = async () => { let wait = 3000; try { const s = await connect(); if (!on) return; setState(s); setErr(s.error); if (s.forecast) { getCoins(s.sample).then(() => on && redraw(x => x + 1)); const rows = await getStocks(); if (!on) return; setStocks(rows); wait = 60000; } } catch (e) { if (on) setErr((e as Error).message); } if (on && !preview) timer = window.setTimeout(tick, wait); };
    tick(); return () => { on = false; clearTimeout(timer); }; }, []);
  useEffect(() => { const f = () => { setAt(page()); setMore(false); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => redraw(x => x + 1)); }, []);
  useEffect(() => { const r = document.documentElement; if (theme) r.dataset.theme = theme; try { theme ? localStorage.setItem('quorum-theme', theme) : 0; } catch { /* storage is off */ } }, [theme]);
  const stock = at.startsWith('stock-') ? stocks.find(s => s.symbol === at.slice(6)) : undefined, here = stock ? 'stocks' : at;
  const heading = stock ? `${stock.name} (${stock.symbol})` : LINKS.find(([h]) => h === here)?.[1];
  useEffect(() => { document.title = heading ? heading + ' | Quorum' : 'Quorum'; }, [heading]);
  let body;
  if (!state || !stocks.length) body = <div className="page"><h1>{err ? 'Something is in the way' : state && !state.forecast ? state.status : 'Opening Quorum'}</h1>{state && !state.forecast && <div className="meter"><i style={{ width: state.done * 100 + '%' }} /></div>}<p className="lead">{err || (state?.forecast ? 'Loading the latest prices.' : 'The first run on real data reads years of prices, so it can take several minutes.')}</p></div>;
  else if (stock) body = <StockPage stock={stock} state={state} />;
  else body = at === 'stocks' || at.startsWith('stock-') ? <Stocks stocks={stocks} state={state} /> : at === 'news' ? <News stocks={stocks} pick={s => { location.hash = 'stock-' + s; }} /> : at === 'crypto' ? <Crypto sample={state.sample} /> : at === 'money' ? <Money stocks={stocks} paper={state.paper} sample={state.sample} /> : at === 'ask' ? <Ask stocks={stocks} state={state} /> : at === 'search' ? <Search stocks={stocks} /> : at === 'record' ? <Record state={state} /> : <Home stocks={stocks} state={state} dark={dark} />;
  return <><header><a className="word" href="#home">Quorum</a><nav aria-label="Main">{LINKS.map(([h, t]) => <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{t}</a>)}</nav><button type="button" className="theme" onClick={flip} aria-label={other} title={other}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={dark ? 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400' : 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z'} /></svg><span>{dark ? 'Light' : 'Dark'}</span></button><a className="chip" href="#money">${Math.floor(w.cash / 100).toLocaleString('en-US')} pretend</a></header>
    {err && stocks.length > 0 && <p className="banner" role="status">{err}</p>}<main key={stock ? at : here}>{body}</main>
    <footer>{state?.sample && 'Sample data and invented companies. '}Forecasts can be wrong. This is not financial advice.</footer>
    <nav className="tabs" aria-label="Sections">{TABS.map(([h, t, d]) => { const a = <><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}</>; return h === 'more' ? <button key={h} type="button" aria-expanded={more} onClick={() => setMore(!more)}>{a}</button> : <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{a}</a>; })}{more && <div className="more">{LINKS.filter(([h]) => ['crypto', 'search', 'record'].includes(h)).map(([h, t]) => <a key={h} href={'#' + h}>{t}</a>)}</div>}</nav></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
