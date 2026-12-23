import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import cityDark from './city.jpg';
import cityLight from './city-light.jpg';
import { connect, getCoins, getStocks, pct, preview, usd, type State, type Stock } from './data';
import { Money } from './money';
import { Ask, Crypto, News, Record, Search, StockPage, Stocks } from './pages';
import './style.css';
import { Change, Logo, Odds } from './ui';
import { useWallet } from './wallet';

const LINKS = [['stocks', 'Stocks'], ['news', 'News'], ['crypto', 'Crypto'], ['money', 'My money'], ['ask', 'Ask'], ['search', 'Search'], ['record', 'Track record']] as const;
const TABS: [string, string, string][] = [['stocks', 'Stocks', 'M4 20V11M10 20V4M16 20v-8M21 20H3'], ['news', 'News', 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-3 2M8 9h5M8 13h5'], ['ask', 'Ask', 'M4 5h16v11H10l-5 4v-4H4z'], ['money', 'Money', 'M4 7h15a1 1 0 0 1 1 1v10H5a1 1 0 0 1-1-1zM4 7l11-3v3M16 13h1'], ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01']];
const page = () => location.hash.slice(1) || 'home';
type Theme = '' | 'dark' | 'light';
const saved = (): Theme => { try { return (localStorage.getItem('quorum-theme') as Theme) || ''; } catch { return ''; } };

function Home({ stocks, state }: { stocks: Stock[]; state: State }) {
  const opinion = state.cards['6m'].method === 'model', top = stocks.filter(s => !s.wild).sort((a, b) => b.traded - a.traded).slice(0, 4);
  return <><section className="hero" onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); e.currentTarget.style.setProperty('--x', String((e.clientX - r.left) / r.width - .5)); }}><img src={cityDark} className="d" alt="" /><img src={cityLight} className="l" alt="" /><div className="veil" />
    <div className="hero-top"><h1>The whole market, with the facts</h1><div><p>{opinion ? 'Forecasts with odds' : 'Likely price ranges'}, the case for and against, news and analyst views. Practice with pretend money first.</p><a className="btn big" href="#stocks">See the stocks</a></div></div>
    <div className="floats">{top.map(s => <a key={s.symbol} href={'#stock-' + s.symbol}><Logo id={s.symbol} name={s.name} size={44} /><span><b>{s.name}</b>{opinion ? <small><Odds v={s['6m'][3]} /> odds of a rise</small> : <small>{usd(s.price)} {s.day != null && <Change v={s.day} text={pct(s.day)} />}</small>}</span></a>)}</div></section>
    <div className="page"><h2 className="big-h">Three things to try</h2><div className="thirds">{[['stocks', 'Look into a stock', 'See its range, key facts, news, analysts and both sides of the argument.'], ['money', 'Move pretend money', 'Add it from a demo card or bank, buy ten shares, sell them and withdraw.'], ['search', 'Search the reports', 'Ask a question and read the answer in the company’s own words.']].map(([h, t, x]) => <a key={h} href={'#' + h}><h3>{t}</h3><p>{x}</p></a>)}</div>
      <p className="lead">{state.sample ? `Showing ${state.found} invented companies.` : `Covering ${state.forecast.toLocaleString('en-US')} US stocks.`} Built with Python, React and TypeScript.</p></div></>;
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
  else body = at === 'stocks' || at.startsWith('stock-') ? <Stocks stocks={stocks} state={state} /> : at === 'news' ? <News stocks={stocks} pick={s => { location.hash = 'stock-' + s; }} /> : at === 'crypto' ? <Crypto sample={state.sample} /> : at === 'money' ? <Money stocks={stocks} paper={state.paper} sample={state.sample} /> : at === 'ask' ? <Ask stocks={stocks} state={state} /> : at === 'search' ? <Search stocks={stocks} /> : at === 'record' ? <Record state={state} /> : <Home stocks={stocks} state={state} />;
  return <><header><a className="word" href="#home">Quorum</a><nav aria-label="Main">{LINKS.map(([h, t]) => <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{t}</a>)}</nav><button type="button" className="textbtn theme" onClick={flip}>{other}</button><a className="chip" href="#money">${Math.floor(w.cash / 100).toLocaleString('en-US')} pretend</a></header>
    {err && stocks.length > 0 && <p className="banner" role="status">{err}</p>}<main key={stock ? at : here}>{body}</main>
    <footer>{state?.sample && 'Sample data and invented companies. '}Forecasts can be wrong. This is not financial advice.</footer>
    <nav className="tabs" aria-label="Sections">{TABS.map(([h, t, d]) => { const a = <><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}</>; return h === 'more' ? <button key={h} type="button" aria-expanded={more} onClick={() => setMore(!more)}>{a}</button> : <a key={h} href={'#' + h} aria-current={here === h ? 'page' : undefined}>{a}</a>; })}{more && <div className="more">{LINKS.filter(([h]) => ['crypto', 'search', 'record'].includes(h)).map(([h, t]) => <a key={h} href={'#' + h}>{t}</a>)}<button type="button" onClick={() => { flip(); setMore(false); }}>{other}</button></div>}</nav></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
