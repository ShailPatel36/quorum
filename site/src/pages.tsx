import { useEffect, useMemo, useRef, useState } from 'react';
import { reply, type Reply } from './chat';
import { ASKS, big, COINS, coinsReady, day, getNews, getResearch, getStock, longDay, match, pct, preview, runCases, runJudge, runResearch, runRisk, search, sourceName, TRIES, usd, type Detail, type Hit, type Research, type State, type Stock, type Story } from './data';
import { Trade } from './money';
import { Practice } from './paper';
import { Analysts, Change, Dialog, Earnings, Fan, Ghost, Line, Logo, Odds, Picker, Pill, Quarters, Range, Seg, Spark, Windows } from './ui';
import { Star, useWatch } from './watch';

export const Feed = ({ items, big }: { items: Story[]; big?: boolean }) => <ul className={big ? 'feed stories' : 'feed'}>{items.map((n, i) => <li key={n.title + i} ><time dateTime={n.published}>{day(n.published)}</time><div>{n.tone && <span className={'pill ' + n.tone}>{n.tone === 'good' ? 'Good sign' : 'Bad sign'}</span>}<b>{/^https:\/\//.test(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{sourceName(n.title)}</a> : sourceName(n.title)}</b><p>{n.text}</p><small>{n.kind === 'news' ? 'News' : 'Company report'}</small></div></li>)}</ul>;

const From = ({ x }: { x: { quote: string; title: string; published: string; url: string } }) => <><p className="small dim">“{x.quote}”</p><p className="small dim">{/^https:\/\//.test(x.url) ? <a href={x.url} target="_blank" rel="noopener noreferrer">{sourceName(x.title)}</a> : sourceName(x.title)}{sourceName(x.title) === x.title && `, ${day(x.published)}`}</p></>;

/** What the agents found: both cases, then the checked claims they rest on. */
function Agents({ id, name, wild }: { id: string; name: string; wild?: boolean }) {
  const [r, setR] = useState<Research>(), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  useEffect(() => { let on = true; getResearch(id).then(x => on && setR(x)).catch(e => on && setErr(e.message)); return () => { on = false; }; }, [id]);
  const run = r?.run, half = !!run?.claims.length && !run.risk && !(wild && run.cases);
  const go = async (fresh: boolean) => { setErr(''); try {
    let now = r;
    if (fresh) { setBusy('Reading news and reports'); now = await runResearch(id); setR(now); }
    if (now?.run?.claims.length && !now.run.cases) { setBusy('Building both cases'); now = await runCases(id); setR(now); }
    if (now?.run?.cases && !now.run.verdict && !wild) { setBusy('Weighing both sides'); now = await runJudge(id); setR(now); }
    if (now?.run?.verdict && !now.run.risk && !wild) { setBusy('Checking the risk'); setR(await runRisk(id)); }
  } catch (e) { setErr((e as Error).message); } setBusy(''); };
  return <section><h2>What the agents found</h2>
    {r?.ready && !run && !busy && <p className="dim intro">AI agents read the latest news and reports, then argue for and against. This uses a few of your free Gemini requests for the day and can take a minute or two.</p>}
    {!wild && run?.verdict && <div className="verdict"><h3>Judge agent</h3><div className="stats">{(['1m', '6m'] as const).map(h => { const a = run.verdict!.before[h], b = run.verdict!.after[h], n = Math.round((b - a) * 100); return <div key={h}><span>Chance of a rise, {h === '1m' ? '1 month' : '6 months'}</span><strong><Odds v={b} /></strong><small>{n ? `${Math.abs(n)} ${Math.abs(n) === 1 ? 'point' : 'points'} ${n > 0 ? 'above' : 'below'} the model` : 'Same as the model'}</small></div>; })}</div>
      <p>{run.verdict.reason || run.verdict.note}</p>{run.verdict.sources.length > 0 && <details><summary className="small dim">See what it weighed</summary>{run.verdict.sources.map(x => <p key={x.text} className="small dim">{x.side === 'bull' ? 'Bull' : 'Bear'}: {x.text}</p>)}</details>}</div>}
    {!wild && run?.risk && <div className="verdict"><h3>Risk agent</h3><p><b>{{ full: 'Full size is fine.', half: 'Half size at most.', quarter: 'A quarter of the size at most.', stop: 'No trade.' }[run.risk.size]}</b> {run.risk.reason || run.risk.note}</p><Practice key={run.id} id={id} /></div>}
    {run?.cases && <div className="half">{([['Bull agent', 'good', run.cases.bull], ['Bear agent', 'bad', run.cases.bear]] as const).map(([t, c, s]) => <div key={t}><h3 className={c}>{t}</h3>{s.points.length ? s.points.map(p => <div key={p.text} className="reason">{p.text}<details><summary className="small dim">{p.sources.length === 1 ? 'See the source' : `See ${p.sources.length} sources`}</summary>{p.sources.map(x => <From key={x.quote} x={x} />)}</details></div>) : <p className="reason">It found no honest case to make.</p>}</div>)}</div>}
    {run && <>{run.claims.length ? <details open={!run.cases}><summary>{run.claims.length === 1 ? 'The checked claim' : `All ${run.claims.length} checked claims`}</summary>{([['Good signs', 'good'], ['Bad signs', 'bad'], ['Also worth knowing', 'neutral']] as const).map(([t, k]) => { const c = run.claims.filter(x => x.leaning === k); return c.length > 0 && <div key={k}><h3 className={k === 'neutral' ? '' : k}>{t}</h3>{c.map(x => <div key={x.claim} className="reason">{x.claim}<details><summary className="small dim">See the source</summary><From x={x} /></details></div>)}</div>; })}</details> : <p>They didn’t find enough evidence to say anything about {name}.</p>}
      {(() => { const n = run.dropped + (run.cases ? run.cases.bull.dropped + run.cases.bear.dropped : 0); return <p className="small dim">{day(run.at)}. Read {run.read} pieces of news and reports, and searched for: {run.searches.map(s => s.query).join('; ')}.{n > 0 && ` ${n} ${n === 1 ? 'statement was' : 'statements were'} removed because the checks failed.`}</p>; })()}</>}
    {r && !r.ready && <p className="small dim">Add GEMINI_API_KEY to .env to turn on the agents.</p>}
    {r?.ready && <div className="row">{half && !busy && <button type="button" className="btn" onClick={() => go(false)}>{run?.verdict ? 'Check the risk' : run?.cases ? 'Weigh both sides' : 'Build the bull and bear case'}</button>}<button type="button" className="btn line-btn" disabled={!!busy} onClick={() => go(true)}>{busy || (run ? 'Research again' : `Research ${name}`)}</button></div>}
    <div aria-live="polite">{err && <p className="problem">{err}</p>}</div></section>;
}

export function StockPage({ stock: s, state }: { stock: Stock; state: State }) {
  const [d, setD] = useState<Detail>(), [news, setNews] = useState<{ items: Story[]; note: string }>(), [err, setErr] = useState(''), [sheet, setSheet] = useState<'' | 'buy' | 'sell'>('');
  useEffect(() => { let on = true; setD(undefined); setNews(undefined); setErr('');
    getStock(s.symbol).then(x => on && setD(x)).catch(e => on && setErr(e.message)); getNews(s.symbol).then(x => on && setNews(x)).catch(e => on && setNews({ items: [], note: e.message })); return () => { on = false; }; }, [s.symbol]);
  const f = d?.facts, opinion = state.cards['6m'].method === 'model';
  const facts: [string, string][] = d ? [...(f?.value != null ? [['Company value', big(f.value)]] as [string, string][] : []), ...(f?.pe != null ? [['Price to earnings', String(f.pe)]] as [string, string][] : f?.loss ? [['Price to earnings', 'No profit']] as [string, string][] : []), ...(f?.growth != null ? [['Sales growth', pct(f.growth / 100, 0)]] as [string, string][] : []), ...(f?.margin != null ? [['Profit margin', f.margin + '%']] as [string, string][] : []), ['1-year low', usd(d.low)], ['1-year high', usd(d.high)], ['Usual weekly swing', d.swing + '%'], ...(f?.report ? [['Next report', day(f.report)]] as [string, string][] : [])] : [];
  return <div className="page"><div className="title"><Logo id={s.symbol} name={s.name} size={64} /><div><h1>{s.name}</h1><p className="dim">{s.symbol}{(s.sector ?? f?.sector) && `, ${s.sector ?? f?.sector}`}</p></div><div className="price"><b>{usd(s.price)}</b>{s.day != null && <Pill v={s.day} text={`${pct(s.day)} today`} />}</div><Star id={s.symbol} name={s.name} words /></div>
    {err && <p className="problem">{err}</p>}
    <div className="with-side"><div>
      <section className="card">{s.wild ? <><h2>Too unstable to forecast</h2><p>This price has swung so much that a six-month range would reach past four times the last weekly close. That tells you nothing useful, so there are no odds here.</p></> : <div className="stats">{(['1m', '6m'] as const).map(h => <div key={h}><span>{opinion ? 'Chance of a rise' : 'Likely range'}, {h === '1m' ? '1 month' : '6 months'}</span><strong>{opinion ? <Odds v={s[h][3]} /> : <>{usd(s[h][0], true)} <i>to</i> {usd(s[h][2], true)}</>}</strong><small>{opinion ? `${usd(s[h][0], true)} to ${usd(s[h][2], true)}` : `${Math.round(s[h][3] * 100)}% odds of a rise, the same for every stock`}</small></div>)}{opinion && <div><span>Middle forecast</span><strong>{usd(s['6m'][1], true)}</strong><small>{pct(s['6m'][1] / s.base - 1)} in 6 months</small></div>}</div>}
        {d ? <Fan stock={s} detail={d} /> : <p className="wait dim" role="status">{err ? 'The chart could not be loaded.' : 'Loading the chart'}</p>}<small className="dim">{s.wild ? 'Past prices only.' : opinion ? 'About 8 in 10 prices should land inside the wide band.' : `About 8 in 10 prices should land inside the wide band. It starts from last week’s close, ${usd(s.base)}. The model hasn’t beaten a simple guess, so it doesn’t favor any stock.`}</small></section>
      <dl className="facts">{facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      {f?.source && <p className="small dim">Sales and profit come from the <a href={f.source.url} target="_blank" rel="noopener noreferrer">{f.source.form} filed {longDay(f.source.filed)}</a>, up to {longDay(f.source.period)}. Growth compares the latest quarter with a year earlier. Profit margin covers four quarters.{f.source.shares_at && ` Shares counted ${longDay(f.source.shares_at)}.`}</p>}{d?.note && <p className="small dim">{d.note}</p>}
      {f?.bull && f.bear && <div className="half">{([['Bull case', 'good', f.bull], ['Bear case', 'bad', f.bear]] as const).map(([t, c, r]) => <section key={t}><h2 className={c}>{t}</h2>{r.map(([x, src]) => <p key={x} className="reason">{x} <small>{src}</small></p>)}</section>)}</div>}
      {!preview && !state.public && <Agents key={s.symbol} id={s.symbol} name={s.name} wild={s.wild} />}
      <section><h2>Latest news</h2>{!news ? <Ghost text="Loading news" /> : <><Feed items={news.items.slice(0, 5)} />{news.note && <p className="small dim">{news.note}</p>}{!news.items.length && !news.note && <p>No recent news.</p>}</>}</section>
    </div><aside><div className="desk"><Trade key={s.symbol} id={s.symbol} name={s.name} price={s.price} /></div>
      {f?.analysts && <section className="panel"><h2>What analysts say</h2><Analysts a={f.analysts} price={s.price} /></section>}{f?.earnings && <section className="panel"><h2>Profit against estimates</h2><Earnings e={f.earnings} /></section>}{f?.quarters && <section className="panel"><h2>Sales by quarter</h2><Quarters q={f.quarters} /></section>}</aside></div>
    <div className="buybar"><button type="button" className="btn" onClick={() => setSheet('buy')}>Buy</button><button type="button" className="btn line-btn" onClick={() => setSheet('sell')}>Sell</button></div>
    {sheet && <Dialog title={s.name} close={() => setSheet('')}><Trade id={s.symbol} name={s.name} price={s.price} start={sheet} /></Dialog>}
  </div>;
}

function Table({ rows, opinion }: { rows: Stock[]; opinion: boolean }) {
  return <table className={opinion ? 'odds' : ''}><thead><tr><th>Company</th><th>Price</th><th>Today</th><th className="w2">6 months</th><th className="w1 r">1-month range</th><th className="w1 r">6-month range</th>{opinion && <><th className="w0">Odds, 1 month</th><th>Odds, 6 months</th></>}<th><span className="sr">Watch</span></th></tr></thead><tbody>{rows.map(s => <tr key={s.symbol}><td><a href={'#stock-' + s.symbol}><Logo id={s.symbol} name={s.name} size={46} /><span><b>{s.name}</b><small>{s.symbol}{s.sector && `, ${s.sector}`}</small></span></a></td><td>{usd(s.price)}</td><td>{s.day == null ? '–' : <Pill v={s.day} text={pct(s.day)} />}</td><td className="w2"><Spark line={s.line} up={s.line[s.line.length - 1] >= s.line[0]} /></td>{s.wild ? <><td className="w1 dim r" colSpan={2}>Too unstable to forecast</td>{opinion && <><td className="w0">–</td><td><small>Too unstable</small></td></>}</> : <><td className="w1 r"><Range f={s['1m']} base={s.base} most={.6} /></td><td className="w1 r"><Range f={s['6m']} base={s.base} most={1.5} /></td>{opinion && <><td className="w0"><Odds v={s['1m'][3]} /></td><td><Odds v={s['6m'][3]} /></td></>}</>}<td><Star id={s.symbol} name={s.name} /></td></tr>)}</tbody></table>;
}

/** Rows you unstar stay until you leave, so a slip is easy to undo. */
function Watched({ stocks, opinion }: { stocks: Stock[]; opinion: boolean }) {
  const list = useWatch(), [first] = useState(list), all = [...list.filter(x => !first.includes(x)), ...first];
  const rows = all.map(x => stocks.find(s => s.symbol === x)).filter(s => s != null), lost = all.filter(x => !stocks.some(s => s.symbol === x));
  return <><h1>Your watchlist</h1><p className="lead">{all.length ? 'Companies you starred, newest first. The list is saved in this browser.' : 'Star a company to keep an eye on it here.'}</p>
    {rows.length > 0 && <Table rows={rows} opinion={opinion} />}{!all.length && <a className="btn first" href="#stocks">Find a company</a>}
    {lost.length > 0 && <section><h2>No price right now</h2><ul className="list">{lost.map(x => <li key={x}><b>{x}</b><span className="end"><Star id={x} name={x} /></span></li>)}</ul></section>}</>;
}

export type View = 'stocks' | 'watchlist' | 'record';
/** The three views share this page, so your search and sorting are still here when you come back. */
export function Stocks({ stocks, state, view }: { stocks: Stock[]; state: State; view: View }) {
  const [q, setQ] = useState(''), opinion = state.cards['6m'].method === 'model', [sort, setSort] = useState(opinion ? 'odds' : 'traded'), [kind, setKind] = useState(''), [n, setN] = useState(25);
  const kinds = useMemo(() => [...new Set(stocks.map(s => s.sector).filter(x => x != null))].sort(), [stocks]);
  const rows = useMemo(() => { const wide = (s: Stock) => (s['6m'][2] - s['6m'][0]) / s.base, by: Record<string, (a: Stock, b: Stock) => number> = { odds: (a, b) => b['6m'][3] - a['6m'][3], traded: (a, b) => b.traded - a.traded, day: (a, b) => (b.day ?? -9) - (a.day ?? -9), fall: (a, b) => (a.day ?? 9) - (b.day ?? 9), calm: (a, b) => wide(a) - wide(b), name: (a, b) => a.name.localeCompare(b.name) };
    const some = match(stocks, q).filter(s => !kind || s.sector === kind); return q.trim() ? some : [...some].sort((a, b) => (sort === 'odds' || sort === 'calm') && !!a.wild !== !!b.wild ? (a.wild ? 1 : -1) : by[sort](a, b)); }, [stocks, q, sort, kind]);
  const watched = useWatch().length, views: [View, string][] = [['stocks', 'All stocks'], ['watchlist', watched ? `Watchlist (${watched})` : 'Watchlist'], ['record', 'Track record']];
  return <div className="page"><nav className="views" aria-label="Stocks">{views.map(([v, t]) => <a key={v} href={'#' + v} aria-current={v === view ? 'page' : undefined}>{t}</a>)}</nav>
    {view === 'record' ? <Record state={state} /> : view === 'watchlist' ? <Watched stocks={stocks} opinion={opinion} /> : <><h1>{state.sample ? 'All stocks' : 'US stocks'}</h1><p className="lead">{stocks.length.toLocaleString('en-US')} companies. {state.quoted && !state.sample && `Prices checked ${new Date(state.quoted).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. The market is ${state.open ? 'open' : 'closed'}.`}{!opinion && ' Ranges show where 8 in 10 prices should land. No stock is favored, because the model hasn’t beaten a simple guess.'}</p><div className="filters"><label>Find a company<input type="search" value={q} onChange={e => { setQ(e.target.value); setN(25); }} autoComplete="off" placeholder="Name or ticker" /></label>{kinds.length > 0 && <label>Industry<select value={kind} onChange={e => { setKind(e.target.value); setN(25); }}><option value="">All</option>{kinds.map(k => <option key={k}>{k}</option>)}</select></label>}<div className="tries" role="group" aria-label="Sort by">{[...(opinion ? [['odds', 'Highest odds']] : []), ['traded', 'Most traded'], ['day', 'Biggest gains'], ['fall', 'Biggest falls'], ['calm', 'Narrowest range'], ['name', 'A to Z']].map(([v, t]) => <button type="button" key={v} aria-pressed={sort === v} onClick={() => { setSort(v); setN(25); }}>{t}</button>)}</div></div>
    <Table rows={rows.slice(0, n)} opinion={opinion} />
    {!rows.length && <p className="empty">No company matches that. Try a shorter name or a ticker.</p>}{rows.length > n && <button type="button" className="btn line-btn" onClick={() => setN(n + 50)}>Show more ({(rows.length - n).toLocaleString('en-US')} left)</button>}</>}</div>;
}

export function News({ stocks, pick }: { stocks: Stock[]; pick: (s: string) => void }) {
  const [id, setId] = useState(stocks[0].symbol), [data, setData] = useState<{ items: Story[]; note: string }>(), [show, setShow] = useState<'all' | 'good' | 'bad'>('all'), [n, setN] = useState(10);
  const s = stocks.find(x => x.symbol === id)!; useEffect(() => { let on = true; setData(undefined); setN(10); setShow('all'); getNews(id).then(x => on && setData(x)).catch(e => on && setData({ items: [], note: e.message })); return () => { on = false; }; }, [id]);
  const items = data?.items.filter(i => show === 'all' || i.tone === show) ?? [];
  return <div className="page narrow"><div className="title"><Logo id={id} name={s.name} size={64} /><h1>{s.name} news</h1></div><div className="filters"><Picker stocks={stocks} id={id} pick={setId} />{data?.items.some(i => i.tone) && <Seg label="Show" value={show} set={setShow} options={[['all', 'Everything'], ['good', 'Good signs'], ['bad', 'Bad signs']]} />}</div>
    {!data ? <Ghost text="Loading news" /> : items.length ? <><Feed big items={items.slice(0, n)} />{data.note && <p className="small dim">{data.note}</p>}</> : <p className="empty">{data.note || 'Nothing here right now.'}</p>}<div className="row wrap">{items.length > n && <button type="button" className="btn line-btn" onClick={() => setN(n + 10)}>Show more ({items.length - n} left)</button>}<button type="button" className="btn" onClick={() => pick(id)}>Open {s.name}</button></div></div>;
}

export function Crypto({ sample }: { sample: boolean }) {
  const [id, setId] = useState('BTC'), c = COINS.find(x => x.id === id)!;
  return <div className="page"><h1>Crypto</h1><p className="lead">Coins trade day and night and can drop fast. They have no company reports, so Quorum gives no forecast for them.</p>
    {!coinsReady(sample) ? <p className="empty">Live coin prices aren’t available right now. This page tries again every minute.</p> : <div className="with-side"><section>
      <ul className="list coins">{COINS.map(x => <li key={x.id}><Logo id={x.id} size={52} /><span><b>{x.name}</b><small>{x.short}</small></span><span className="end"><b>{usd(x.price)}</b>{x.day != null && <Change v={x.day} text={pct(x.day, 1)} />}</span><button type="button" className="btn line-btn" aria-pressed={x.id === id} onClick={() => { setId(x.id); document.getElementById('coin')?.scrollIntoView({ block: 'nearest' }); }}>Trade<span className="sr"> {x.name}</span></button></li>)}</ul>
      <p className="small dim">{sample ? 'These are made-up round prices, not live ones.' : 'Live prices from Alpaca, with the change since yesterday’s close.'}</p></section>
      <aside id="coin"><div className="who"><Logo id={c.id} size={40} /><b>{c.name}</b></div><Trade key={id} id={c.id} name={c.name} price={c.price} /></aside></div>}</div>;
}

type Turn = { me: boolean; text: string; reply?: Reply };
export function Ask({ stocks, state }: { stocks: Stock[]; state: State }) {
  const a = stocks[0].name, b = stocks[1].name, [turns, setTurns] = useState<Turn[]>([]), [text, setText] = useState(''), [order, setOrder] = useState<Reply['order']>(), end = useRef<HTMLDivElement>(null);
  const send = async (q: string) => { if (!q.trim()) return; setText(''); const last = [...turns].reverse().find(t => t.reply?.stock)?.reply?.stock; setTurns(t => [...t, { me: true, text: q }]);
    let r: Reply; try { r = await reply(q, stocks, state, last); } catch (e) { r = { text: (e as Error).message, checked: [] }; } setTurns(t => [...t, { me: false, text: r.text, reply: r }]); };
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns]);
  return <div className={turns.length ? 'page narrow chat' : 'page narrow chat new'}><h1>Ask Quorum</h1><p className="lead">Answers come only from this app’s data. {state.chat && 'Your question goes to Google’s Gemini, so leave out personal details. Your balance and holdings are never sent.'}</p>
    <div className="turns" aria-live="polite">{turns.map((t, i) => <div key={i} className={t.me ? 'me' : 'bot'}><p>{t.text}</p>{t.reply?.checked.length ? <small>Checked: {t.reply.checked.join(', ')}</small> : null}{t.reply?.note && <small>{t.reply.note}</small>}{t.reply?.order && <button type="button" className="btn" onClick={() => setOrder(t.reply!.order)}>Review: {t.reply.order.side} {t.reply.order.stock.name}</button>}{t.reply?.stock && !t.reply.order && <a href={'#stock-' + t.reply.stock.symbol}>Open {t.reply.stock.name}</a>}</div>)}</div>
    <div className="tries">{[`Is ${a} risky?`, `Any news at ${b}?`, 'What does price to earnings mean?', `Buy 10 of ${b}`].map(q => <button type="button" key={q} onClick={() => send(q)}>{q}</button>)}</div>
    <form className="send" onSubmit={e => { e.preventDefault(); send(text); }}><label className="sr" htmlFor="ask">Your question</label><input id="ask" value={text} onChange={e => setText(e.target.value)} placeholder="Ask about a stock or a word" autoComplete="off" maxLength={300} /><button className="btn">Send</button></form><div ref={end} />
    {order && <Dialog title={order.stock.name} close={() => setOrder(undefined)}><Trade id={order.stock.symbol} name={order.stock.name} price={order.stock.price} start={order.side} qty={order.qty} /></Dialog>}</div>;
}

export function Search({ stocks }: { stocks: Stock[] }) {
  const some = preview ? [...new Set(Object.keys(preview.search).map(k => k.split('|')[0]))].map(x => stocks.find(s => s.symbol === x)!) : stocks;
  const tries = preview ? TRIES : ASKS, [id, setId] = useState(some[0].symbol), [q, setQ] = useState(tries[0]), [text, setText] = useState(tries[0]), [got, setGot] = useState<{ q: string; k: Hit[]; v: Hit[]; h: Hit[] }>(), [err, setErr] = useState('');
  useEffect(() => { let on = true; setErr(''); setGot(undefined); Promise.all([search(id, q, 'keyword'), search(id, q, 'vector'), search(id, q, 'hybrid')]).then(([k, v, h]) => on && setGot({ q, k, v, h })).catch(e => on && setErr(e.message)); return () => { on = false; }; }, [id, q]);
  const name = stocks.find(s => s.symbol === id)!.name, short = (t: string) => t.replace(`putting pressure on ${name}`, 'adding pressure').replace(`${name} says `, '');
  const col = (t: string, sub: string, hits: Hit[], how: (h: Hit, i: number) => string, c = '') => <div className={'col ' + c}><h2>{t}</h2><p>{sub}</p>{hits.length ? <ol>{hits.slice(0, 4).map((h, i) => <li key={h.id}><b>{short(sourceName(h.title))}</b><small>{how(h, i)}</small></li>)}</ol> : <p className="none">No match</p>}</div>;
  return <div className="page"><h1>Search news and reports</h1><p className="lead">Ask in your own words. The answers are quoted from a company’s news and its reports to the SEC.</p>
    <div className="filters"><Picker stocks={some} id={id} pick={setId} />{!preview && <form className="ask" onSubmit={e => { e.preventDefault(); if (text.trim()) setQ(text.trim()); }}><label>Question<input value={text} onChange={e => setText(e.target.value)} maxLength={300} /></label><button className="btn">Search</button></form>}</div>
    <div className="tries">{tries.map(t => <button type="button" key={t} aria-pressed={q === t} onClick={() => { setQ(t); setText(t); }}>{t}</button>)}</div>{err && <p className="problem">{err}</p>}
    <div aria-live="polite">{!got && !err && <><p className="busy">Reading {name}’s news and reports</p><Ghost text="" /></>}</div>
    {got && (got.h.length ? <ol className="found">{got.h.slice(0, 4).map(h => <li key={h.id} className="card"><h2>{sourceName(h.title)}</h2><p>{h.text}</p><small>{h.kind === 'news' ? 'News' : 'Company report'}, {longDay(h.published.slice(0, 10))}</small></li>)}</ol> : <p className="empty">Nothing in {name}’s news or reports matches that. Try other words.</p>)}
    {got && got.h.length > 0 && <details className="how"><summary>How this search works</summary><p className="lead">Two searches run at once. One looks for your words and the other for similar meaning. Their results are joined into one list.</p>
      <div className="pipe">{col('By exact words', 'It looks for the same words.', got.k, (_, i) => `Place ${i + 1}`)}{col('By meaning', 'It looks for similar ideas.', got.v, (_, i) => `Place ${i + 1}`)}{col('Joined', 'A high place in either list counts. Newer sources get a small boost.', got.h, h => [h.keyword_rank && `words: ${h.keyword_rank}`, h.vector_rank && `meaning: ${h.vector_rank}`].filter(Boolean).join(', '), 'joined')}</div></details>}</div>;
}

function Record({ state }: { state: State }) {
  return <div className="record"><h1>How often are we right?</h1><div className="half">{(['1m', '6m'] as const).map(h => { const c = state.cards[h]; return <section className="card" key={h}><h2>{h === '1m' ? 'One month ahead' : 'Six months ahead'}</h2><strong className="huge">{c.inside_pct}%</strong><p>of past prices landed inside the range. The goal is 80%.</p><Windows lit={c.inside_pct} /><Line a="Past forecasts checked" b={c.forecasts.toLocaleString('en-US')} /><Line a="Beats “the price stays put”" b={c.used_gain_pct > 0 ? `Yes, by ${c.used_gain_pct}%` : 'Not clearly'} /></section>; })}</div><p className="lead">Each test used only what was known on that date. If the model can’t beat a simple guess, the app shows the plain range instead.</p>
    {state.judge?.['1m'] && <section><h2>Does the judge agent help?</h2>{(['1m', '6m'] as const).map(h => { const j = state.judge![h]!; return <Line key={h} a={`${h === '1m' ? 'One month' : 'Six months'} ahead, ${j.saved} saved and ${j.due} finished`} b={j.due < 30 || j.gain_pct == null ? 'Too early to say' : j.gain_pct > 0 ? `Yes, ${j.gain_pct}% closer than the model` : 'Not so far'} />; })}<p className="small dim">Only new forecasts count, because an AI may already know what happened in the past. It needs 30 finished ones for an answer.</p></section>}{state.sample && <p className="small dim">The sample market has a pattern built in so the model has something to find. Real stocks may not.</p>}</div>;
}
