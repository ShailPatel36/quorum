import { PublicMarket, useDirectory } from './PublicMarket';
import {refreshProfile,useProfile} from './sync';
import {SyncWarning} from './account';
import { Journal } from './lab';
import { SearchShortcut, DemoResearch } from './daily';
import { StrictMode, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { deskLink, pages, connect, getCoins, getStocks, pct, preview, usd, type State, type Stock } from './data';
import { Funds, Portfolio, TradeNotifications } from './money';
import { Ask, Crypto, News, StockPage, Stocks } from './pages';
import { Skyline } from './skyline';
import './style.css';
import { Change, Logo, Picker } from './ui';

import { Workspace, Dashboard, Compare } from './workspace';
import './workspace.css';
import './insights.css';
const LINKS = [['dashboard', 'Dashboard'], ['stocks', 'Stocks'], ['research', 'Research'], ['news', 'News'], ['money', 'Portfolio'], ['funds', 'Money'], ['ask', 'Ask AI']] as const;
const TABS: [string, string, string][] = [['dashboard', 'Home', 'M3 10L12 3L21 10V21H3Z'], ['stocks', 'Stocks', 'M4 20V11M10 20V4M16 20v-8M21 20H3'], ['research', 'Research', 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h4'], ['money', 'Portfolio', 'M4 7h15a1 1 0 0 1 1 1v10H5a1 1 0 0 1-1-1zM4 7l11-3v3M16 13h1'], ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01']];
const page = () => {
  if (location.hash === '#record') history.replaceState(null, '', '#stocks/accuracy');
  return location.hash.slice(1) || 'dashboard';
};
function redirectLegacySearch() {
  if (page() === 'search') location.replace(pages?'#research':'/' + location.search + '#advanced');
}
redirectLegacySearch();
window.addEventListener('hashchange', redirectLegacySearch);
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
    <div className="hero-top"><h1>See the whole market at once</h1><Picker stocks={stocks} id="" pick={s => { location.hash = 'stock-' + s; }} label="Look up a company" /><p>Each building is {state.sample ? 'an invented' : 'a'} company. The taller it is, the more it trades. Green is up from the prior close and red is down.</p></div></section>
    <div className="page home">
      <section className="breadth"><h2 className="big-h">{!up && !down && !flat ? 'Waiting for price changes' : up === down ? 'As many stocks are up as down' : `More stocks are ${up > down ? 'up' : 'down'} than ${up > down ? 'down' : 'up'}`}</h2>
        <div className="votes" aria-hidden="true"><i style={{ flexGrow: up }} /><i style={{ flexGrow: flat }} /><i style={{ flexGrow: down }} /></div><div className="row spread"><span><b>{n(up)}</b> up</span><span><b>{n(flat)}</b> unchanged</span><span><b>{n(down)}</b> down</span></div></section>
      <div className="half movers"><Movers title="Biggest gains in the 500 most traded" list={best} /><Movers title="Biggest falls in the 500 most traded" list={worst} /></div>
      <section className="proof"><p className="huge">{card.inside_pct}%</p><div><h2>of past prices landed inside our one-month range</h2><p>The goal is 80%. We checked {n(card.forecasts)} past forecasts, and we show the misses too.</p><a className="btn" href="#stocks/accuracy">View forecast accuracy</a></div></section>
      <nav className="ways" aria-label="More to do">{[['money', 'Practice trading', 'Buy and sell without risking anything.'], ['research', 'Research a company', 'Find relevant passages and compare how they rank.'], ['ask', 'Ask a question', 'Get a plain answer about a stock or a money word.']].map(([h, t, x]) => <a key={h} href={h === 'research' ? '/' : '#' + h}><b>{t}</b><span>{x}</span></a>)}</nav></div></>;
}


function MarketStatus({ state }: { state?: State }) {
  if (!state) return null;
  return <div className="market-status"><div className="row spread"><span><i className={state.sample || state.error || !state.quoted ? 'sample-dot' : ''} />{state.sample ? 'Demo workspace' : `Alpaca / ${(state.data_feed || 'iex').toUpperCase()}`}</span><span>{state.sample ? 'Invented companies & prices' : `${!state.forecast ? 'Preparing data' : state.open == null ? 'Market hours unavailable' : state.open ? 'Market open' : 'Market closed'} / Refreshes every ${state.refresh_seconds || 15}s`}</span></div>{pages && <a href="./#dashboard">Return to real stocks</a>}{state.sample && !state.public && <details><summary>Connect real market data</summary><p>Add your Alpaca paper API key and secret to the local <code>.env</code> file, then restart Quorum. Choose <code>ALPACA_DATA_FEED=iex</code> for the free IEX feed, or <code>sip</code> for a subscribed consolidated feed.</p><a href="https://app.alpaca.markets/paper/dashboard/overview" target="_blank" rel="noopener noreferrer">Get Alpaca API keys</a></details>}</div>;
}

function App() {
  const profile=useProfile();
  const directory=useDirectory();
  const [state, setState] = useState<State>(), [stocks, setStocks] = useState<Stock[]>([]), [err, setErr] = useState(''), [at, setAt] = useState(page), [theme, setTheme] = useState<Theme>(saved), [more, setMore] = useState(false), [, redraw] = useState(0);
  const real=pages && !(at.startsWith('stock-') && stocks.some(s=>s.symbol===at.slice(6))) && !new URLSearchParams(location.search).has('practice') &&
    (['dashboard','stocks','news','crypto','research','home'].includes(at) || at.startsWith('stock-') || at.startsWith('research-'));
  const dark = theme ? theme === 'dark' : !matchMedia('(prefers-color-scheme: light)').matches, other = dark ? 'Light mode' : 'Dark mode', flip = () => setTheme(dark ? 'light' : 'dark');
  useEffect(()=>{
    document.documentElement.dataset.accounts=String(!!state?.accounts);
    if(!state?.accounts)return;
    const check=()=>{if(!document.hidden)void refreshProfile()};
    const timer=setInterval(check,30000);
    document.addEventListener('visibilitychange',check);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',check)};
  },[state?.accounts]);
  useEffect(() => {
    if(real)return;
    let timer = 0, on = true, initial=true;
    const tick = async () => { let wait = 3000; try { const s = await connect(); if (!on) return; if (!s.forecast) { setStocks([]); setState(s); setErr(s.error); } else { getCoins(s.sample).then(() => on && redraw(x => x + 1)); const [rows] = await Promise.all([getStocks(), initial && s.accounts ? refreshProfile() : null]); initial=false; if (!on) return; setState(s); setErr(s.error); setStocks(rows); wait = s.sample ? 60000 : (s.refresh_seconds || 15) * 1000; } } catch (e) { if (on) setErr((e as Error).message); } if (on && !preview) timer = window.setTimeout(tick, wait); };
    tick(); return () => { on = false; clearTimeout(timer); }; }, [real]);
  useEffect(() => { const f = () => { setAt(page()); setMore(false); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)'), change = () => redraw(x => x + 1);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (!more) return;
    const close = (event: Event) => { if (!(event.target as Element)?.closest('.tabs')) setMore(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMore(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [more]);
  useEffect(() => { const r = document.documentElement; if (theme) r.dataset.theme = theme; try { theme ? localStorage.setItem('quorum-theme', theme) : 0; } catch { /* storage is off */ } }, [theme]);
  useLayoutEffect(() => {
    if (pages || stocks.length) scrollTo(0, history.state?.scrollY || 0);
  }, [at, !!stocks.length]);
  const company=real?directory.companies.find(c=>at==='stock-'+c.symbol):undefined;
  const stock = at.startsWith('stock-') ? stocks.find(s => s.symbol === at.slice(6)) : undefined, here = pages && at.startsWith('research') ? 'research' : company || stock || at.startsWith('stocks/') || at === 'crypto' ? 'stocks' : at;
  const researchUrl = deskLink(company?.symbol??stock?.symbol);
  const heading = at.startsWith('research-hybrid') ? 'Hybrid search' : company?.name ?? (at.startsWith('journal') ? 'Research journal' : at === 'stocks/compare' ? 'Compare stocks' : at === 'crypto' ? 'Crypto' : at === 'stocks/accuracy' ? 'Forecast Accuracy' : stock ? `${stock.name} (${stock.symbol})` : LINKS.find(([h]) => h === here)?.[1]);
  useEffect(() => { document.title = heading ? heading + ' | Quorum' : 'Quorum'; }, [heading]);
  let body;
  if (real) body=<PublicMarket directory={directory} at={at} dark={dark}/>;
  else if (!state || !stocks.length) body = <div className="page"><h1>{err ? 'Something is in the way' : state && !state.forecast ? state.status : 'Opening Quorum'}</h1>{state && !state.forecast && <div className="meter"><i style={{ width: state.done * 100 + '%' }} /></div>}<p className="lead" role="status">{err || (!state || state.forecast ? 'Loading the latest prices.' : 'Preparing weekly price history and forecasts.')}</p>{!err && <div className="skeleton" aria-hidden="true"><i/><i/><i/><i/></div>}</div>;
  else if (pages && at.startsWith('research')) body=<DemoResearch stocks={stocks} state={state} symbol={at.slice(9)}/>;
  else if (state.accounts && (at==='journal'||at.startsWith('journal-'))) body=<Journal stocks={stocks} symbol={at.slice(8)}/>;
  else if (at === 'dashboard') body = <Dashboard stocks={stocks} state={state} />;
  else if (at === 'stocks/compare') body = <Compare stocks={stocks} state={state} />;
  else if (stock) body = <StockPage stock={stock} state={state} />;
  else body = at !== 'crypto' && here === 'stocks' || at.startsWith('stock-') ? <Stocks stocks={stocks} state={state} accuracy={at === 'stocks/accuracy'} /> : at === 'news' ? <News stocks={stocks} pick={s => { location.hash = 'stock-' + s; }} /> : at === 'crypto' ? <Crypto sample={state.sample} /> : at === 'funds' ? <Funds /> : at === 'money' ? <Portfolio stocks={stocks} state={state} /> : at === 'ask' ? <Ask stocks={stocks} state={state} /> : <Home stocks={stocks} state={state} dark={dark} />;
  return <><header><div className="quorum-brand">{at !== 'dashboard' && <button className="quorum-back" type="button" aria-label="Back" title="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg></button>}<a className="word" href="#dashboard">Quorum</a></div><nav aria-label="Main">{LINKS.map(([h, t]) => <a key={h} href={h === 'research' ? researchUrl : '#' + h} aria-current={here === h ? 'page' : undefined}>{t}</a>)}</nav><SearchShortcut stocks={real?directory.companies:stocks} /><button type="button" className="theme" onClick={flip} aria-label={other} title={other}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={dark ? 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400' : 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z'} /></svg><span>{dark ? 'Light' : 'Dark'}</span></button></header>
    {real?<div className="market-status"><div className="row spread"><b>US stocks &middot; SEC filings</b><span>TradingView prices may be delayed</span><a href="?practice=1#dashboard">Practice mode</a></div></div>:<MarketStatus state={state} />}{err && stocks.length > 0 && <p className="banner" role="status">{err}</p>}<SyncWarning/>{real?<main key={at}>{body}</main>:<Workspace key={(state?.sample ? "demo" : "market")+profile.epoch} stocks={stocks} state={state}><TradeNotifications><main key={at}>{body}</main></TradeNotifications></Workspace>}
    <footer>{!real && state?.sample && 'Sample data and invented companies. '}Forecasts can be wrong. This is not financial advice.</footer>
    <nav className="tabs" aria-label="Sections">{TABS.map(([h, t, d]) => { const a = <><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}</>; return h === 'more' ? <button key={h} type="button" aria-expanded={more} onClick={() => setMore(!more)}>{a}</button> : <a key={h} href={h === "research" ? researchUrl : "#" + h} aria-current={here === h ? "page" : undefined}>{a}</a>; })}{more && <div className="more">{state?.accounts && <a href="#journal">Journal</a>}<a href="#crypto">Crypto</a>{LINKS.filter(([h]) => ['news', 'funds', 'ask'].includes(h)).map(([h, t]) => <a key={h} href={'#' + h}>{t}</a>)}</div>}</nav></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

import './polish.css';
