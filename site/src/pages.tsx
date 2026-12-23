import { useEffect, useMemo, useRef, useState } from 'react';
import { reply, type Reply } from './chat';
import { big, COINS, day, getNews, getResearch, getStock, longDay, pct, preview, runCases, runJudge, runResearch, runRisk, search, TRIES, usd, type Detail, type Hit, type Research, type State, type Stock, type Story } from './data';
import { Trade } from './money';
import { Practice } from './paper';
import { Analysts, Change, Dialog, Earnings, Fan, Line, Logo, Odds, Quarters, Seg, Spark } from './ui';

export const Feed = ({ items }: { items: Story[] }) => <ul className="feed">{items.map((n, i) => <li key={n.title + i} className={n.tone ?? ''}><div><b>{/^https:\/\//.test(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{n.title}</a> : n.title}</b><p>{n.text}</p><small>{n.kind === 'news' ? 'News' : 'Company report'}, {day(n.published)}{n.tone && (n.tone === 'good' ? '. Good sign' : '. Bad sign')}</small></div></li>)}</ul>;

const From = ({ x }: { x: { quote: string; title: string; published: string; url: string } }) => <><p className="small dim">“{x.quote}”</p><p className="small dim">{/^https:\/\//.test(x.url) ? <a href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a> : x.title}, {day(x.published)}</p></>;

/** What the agents found: both cases, then the checked claims they rest on. */
function Agents({ id, name }: { id: string; name: string }) {
  const [r, setR] = useState<Research>(), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  useEffect(() => { let on = true; getResearch(id).then(x => on && setR(x)).catch(e => on && setErr(e.message)); return () => { on = false; }; }, [id]);
  const run = r?.run, half = !!run?.claims.length && !run.risk;
  const go = async (fresh: boolean) => { setErr(''); try {
    let now = r;
    if (fresh) { setBusy('Reading news and reports'); now = await runResearch(id); setR(now); }
    if (now?.run?.claims.length && !now.run.cases) { setBusy('Building both cases'); now = await runCases(id); setR(now); }
    if (now?.run?.cases && !now.run.verdict) { setBusy('Weighing both sides'); now = await runJudge(id); setR(now); }
    if (now?.run?.verdict && !now.run.risk) { setBusy('Checking the risk'); setR(await runRisk(id)); }
  } catch (e) { setErr((e as Error).message); } setBusy(''); };
  return <section><h2>What the agents found</h2>
    {run?.verdict && <div className="verdict"><h3>Judge agent</h3><div className="stats">{(['1m', '6m'] as const).map(h => { const a = run.verdict!.before[h], b = run.verdict!.after[h], n = Math.round((b - a) * 100); return <div key={h}><span>Chance of a rise, {h === '1m' ? '1 month' : '6 months'}</span><strong><Odds v={b} /></strong><small>{n ? `${Math.abs(n)} ${Math.abs(n) === 1 ? 'point' : 'points'} ${n > 0 ? 'above' : 'below'} the model` : 'Same as the model'}</small></div>; })}</div>
      <p>{run.verdict.reason || run.verdict.note}</p>{run.verdict.sources.length > 0 && <details><summary className="small dim">See what it weighed</summary>{run.verdict.sources.map(x => <p key={x.text} className="small dim">{x.side === 'bull' ? 'Bull' : 'Bear'}: {x.text}</p>)}</details>}</div>}
    {run?.risk && <div className="verdict"><h3>Risk agent</h3><p><b>{{ full: 'Full size is fine.', half: 'Half size at most.', quarter: 'A quarter of the size at most.', stop: 'No trade.' }[run.risk.size]}</b> {run.risk.reason || run.risk.note}</p><Practice key={run.id} id={id} /></div>}
    {run?.cases && <div className="half">{([['Bull agent', 'good', run.cases.bull], ['Bear agent', 'bad', run.cases.bear]] as const).map(([t, c, s]) => <div key={t}><h3 className={c}>{t}</h3>{s.points.length ? s.points.map(p => <div key={p.text} className="reason">{p.text}<details><summary className="small dim">{p.sources.length === 1 ? 'See the source' : `See ${p.sources.length} sources`}</summary>{p.sources.map(x => <From key={x.quote} x={x} />)}</details></div>) : <p className="reason">It found no honest case to make.</p>}</div>)}</div>}
    {run && <>{run.claims.length ? <details open={!run.cases}><summary>{run.claims.length === 1 ? 'The checked claim' : `All ${run.claims.length} checked claims`}</summary>{([['Good signs', 'good'], ['Bad signs', 'bad'], ['Also worth knowing', 'neutral']] as const).map(([t, k]) => { const c = run.claims.filter(x => x.leaning === k); return c.length > 0 && <div key={k}><h3 className={k === 'neutral' ? '' : k}>{t}</h3>{c.map(x => <div key={x.claim} className="reason">{x.claim}<From x={x} /></div>)}</div>; })}</details> : <p>They didn’t find enough evidence to say anything about {name}.</p>}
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
  return <div className="page"><div className="title"><Logo id={s.symbol} name={s.name} size={64} /><div><h1>{s.name}</h1><p className="dim">{s.symbol}{(s.sector ?? f?.sector) && `, ${s.sector ?? f?.sector}`}</p></div><div className="price"><b>{usd(s.price)}</b>{s.day != null && <Change v={s.day} text={`${pct(s.day)} today`} />}</div></div>
    {err && <p className="problem">{err}</p>}
    <div className="with-side"><div>
      <section className="card"><div className="stats">{(['1m', '6m'] as const).map(h => <div key={h}><span>Chance of a rise, {h === '1m' ? '1 month' : '6 months'}</span><strong><Odds v={s[h][3]} /></strong><small>{usd(s[h][0], true)} to {usd(s[h][2], true)}</small></div>)}<div><span>Middle forecast</span><strong>{usd(s['6m'][1], true)}</strong><small>{pct(s['6m'][1] / s.base - 1)} in 6 months</small></div></div>
        {d ? <Fan stock={s} detail={d} /> : <div style={{ height: 280 }} />}<small className="dim">{opinion ? 'About 8 in 10 prices should land inside the wide band.' : 'The model has no proven view on this stock, so this is the plain range.'}</small></section>
      <dl className="facts">{facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      {f?.source && <p className="small dim">Sales and profit come from the <a href={f.source.url} target="_blank" rel="noopener noreferrer">{f.source.form} filed {longDay(f.source.filed)}</a>, up to {longDay(f.source.period)}. Growth compares the latest quarter with a year earlier. Profit margin covers four quarters.{f.source.shares_at && ` Shares counted ${longDay(f.source.shares_at)}.`}</p>}{d?.note && <p className="small dim">{d.note}</p>}
      {f?.bull && f.bear && <div className="half">{([['Bull case', 'good', f.bull], ['Bear case', 'bad', f.bear]] as const).map(([t, c, r]) => <section key={t}><h2 className={c}>{t}</h2>{r.map(([x, src]) => <p key={x} className="reason">{x} <small>{src}</small></p>)}</section>)}</div>}
      {!preview && !state.public && <Agents key={s.symbol} id={s.symbol} name={s.name} />}
      <section><h2>Latest at {s.name}</h2>{!news ? <p className="dim">Loading news</p> : <><Feed items={news.items.slice(0, 5)} />{news.note && <p className="small dim">{news.note}</p>}{!news.items.length && !news.note && <p>No recent news.</p>}</>}</section>
    </div><aside><div className="desk"><Trade key={s.symbol} id={s.symbol} name={s.name} price={s.price} /></div>
      {f?.analysts && <section><h2>What analysts say</h2><Analysts a={f.analysts} price={s.price} /></section>}{f?.earnings && <section><h2>Profit against estimates</h2><Earnings e={f.earnings} /></section>}{f?.quarters && <section><h2>Sales by quarter</h2><Quarters q={f.quarters} /></section>}</aside></div>
    <div className="buybar"><button type="button" className="btn" onClick={() => setSheet('buy')}>Buy</button><button type="button" className="btn line-btn" onClick={() => setSheet('sell')}>Sell</button></div>
    {sheet && <Dialog title={s.name} close={() => setSheet('')}><Trade id={s.symbol} name={s.name} price={s.price} start={sheet} /></Dialog>}
  </div>;
}

export function Stocks({ stocks, state }: { stocks: Stock[]; state: State }) {
  const [q, setQ] = useState(''), [sort, setSort] = useState('odds'), [kind, setKind] = useState(''), [n, setN] = useState(25);
  const kinds = useMemo(() => [...new Set(stocks.map(s => s.sector).filter(x => x != null))].sort(), [stocks]);
  const rows = useMemo(() => { const t = q.trim().toLowerCase(), wide = (s: Stock) => (s['6m'][2] - s['6m'][0]) / s.base, by: Record<string, (a: Stock, b: Stock) => number> = { odds: (a, b) => b['6m'][3] - a['6m'][3], day: (a, b) => (b.day ?? -9) - (a.day ?? -9), calm: (a, b) => wide(a) - wide(b), name: (a, b) => a.name.localeCompare(b.name) };
    return stocks.filter(s => (!kind || s.sector === kind) && (!t || s.symbol.toLowerCase().startsWith(t) || s.name.toLowerCase().includes(t))).sort(by[sort]); }, [stocks, q, sort, kind]);
  return <div className="page"><h1>{state.sample ? 'All stocks' : 'All US stocks'}</h1><div className="filters"><label>Find a company<input type="search" value={q} onChange={e => { setQ(e.target.value); setN(25); }} autoComplete="off" /></label><label>Sort by<select value={sort} onChange={e => setSort(e.target.value)}><option value="odds">Highest odds, 6 months</option><option value="day">Biggest gain today</option><option value="calm">Narrowest range</option><option value="name">Name</option></select></label>{kinds.length > 0 && <label>Industry<select value={kind} onChange={e => { setKind(e.target.value); setN(25); }}><option value="">All</option>{kinds.map(k => <option key={k}>{k}</option>)}</select></label>}</div>
    <table className="stocks"><thead><tr><th>Company</th><th>Price</th><th>Today</th><th className="w2">6 months</th><th className="w1">1-month range</th><th className="w1">6-month range</th><th className="w0">Odds, 1 month</th><th>Odds, 6 months</th></tr></thead><tbody>{rows.slice(0, n).map(s => <tr key={s.symbol}><td><a href={'#stock-' + s.symbol}><Logo id={s.symbol} name={s.name} size={42} /><span><b>{s.name}</b><small>{s.symbol}{s.sector && `, ${s.sector}`}</small></span></a></td><td>{usd(s.price)}</td><td>{s.day == null ? '–' : <Change v={s.day} text={pct(s.day)} />}</td><td className="w2"><Spark line={s.line} up={s.line[s.line.length - 1] >= s.line[0]} /></td><td className="w1">{usd(s['1m'][0], true)} to {usd(s['1m'][2], true)}</td><td className="w1">{usd(s['6m'][0], true)} to {usd(s['6m'][2], true)}</td><td className="w0"><Odds v={s['1m'][3]} /></td><td><Odds v={s['6m'][3]} /></td></tr>)}</tbody></table>
    {!rows.length && <p className="empty">No company matches that. Try a shorter name or a ticker.</p>}{rows.length > n && <button type="button" className="btn line-btn" onClick={() => setN(n + 50)}>Show more ({(rows.length - n).toLocaleString('en-US')} left)</button>}</div>;
}

export function News({ stocks, pick }: { stocks: Stock[]; pick: (s: string) => void }) {
  const [id, setId] = useState(stocks[0].symbol), [data, setData] = useState<{ items: Story[]; note: string }>(), [show, setShow] = useState<'all' | 'good' | 'bad'>('all');
  const s = stocks.find(x => x.symbol === id)!; useEffect(() => { let on = true; setData(undefined); getNews(id).then(x => on && setData(x)).catch(e => on && setData({ items: [], note: e.message })); return () => { on = false; }; }, [id]);
  const items = data?.items.filter(i => show === 'all' || i.tone === show) ?? [];
  return <div className="page narrow"><div className="title"><Logo id={id} name={s.name} size={64} /><h1>What’s new at {s.name}</h1></div><div className="filters"><label>Company<select value={id} onChange={e => setId(e.target.value)}>{[...stocks].sort((a, b) => a.name.localeCompare(b.name)).map(x => <option key={x.symbol} value={x.symbol}>{x.name}</option>)}</select></label><Seg label="Show" value={show} set={setShow} options={[['all', 'Everything'], ['good', 'Good signs'], ['bad', 'Bad signs']]} /></div>
    {!data ? <p className="dim">Loading news</p> : items.length ? <Feed items={items} /> : <p className="empty">{data.note || 'Nothing here right now.'}</p>}<button type="button" className="btn line-btn" onClick={() => pick(id)}>Open {s.name}</button></div>;
}

export function Crypto() {
  const [id, setId] = useState('BTC'), c = COINS.find(x => x.id === id)!;
  return <div className="page"><h1>Crypto</h1><div className="with-side"><div><p className="lead">Coins trade day and night and can drop fast. They have no company reports, so Quorum gives no forecast for them.</p><ul className="list coins">{COINS.map(x => <li key={x.id}><Logo id={x.id} name={x.name} size={52} /><span><b>{x.name}</b><small>{x.short}</small></span><b className="end">{usd(x.price)}</b><button type="button" className="btn line-btn" aria-pressed={x.id === id} onClick={() => { setId(x.id); document.getElementById('coin')?.scrollIntoView({ block: 'nearest' }); }}>Trade</button></li>)}</ul><p className="small dim">These are made-up round prices, not live ones.</p></div><aside id="coin"><div className="who"><Logo id={c.id} name={c.name} size={40} /><b>{c.name}</b></div><Trade key={id} id={c.id} name={c.name} price={c.price} /></aside></div></div>;
}

type Turn = { me: boolean; text: string; reply?: Reply };
export function Ask({ stocks, state }: { stocks: Stock[]; state: State }) {
  const a = stocks[0].name, b = stocks[1].name, [turns, setTurns] = useState<Turn[]>([]), [text, setText] = useState(''), [order, setOrder] = useState<Reply['order']>(), end = useRef<HTMLDivElement>(null);
  const send = async (q: string) => { if (!q.trim()) return; setText(''); const last = [...turns].reverse().find(t => t.reply?.stock)?.reply?.stock; setTurns(t => [...t, { me: true, text: q }]);
    let r: Reply; try { r = await reply(q, stocks, state, last); } catch (e) { r = { text: (e as Error).message, checked: [] }; } setTurns(t => [...t, { me: false, text: r.text, reply: r }]); };
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns]);
  return <div className="page narrow chat"><h1>Ask Quorum</h1><p className="dim">Answers come only from this app’s data. {state.chat && 'Your question goes to Google’s Gemini, so leave out personal details. Your balance and holdings are never sent.'}</p>
    <div className="turns" aria-live="polite">{turns.map((t, i) => <div key={i} className={t.me ? 'me' : 'bot'}><p>{t.text}</p>{t.reply?.checked.length ? <small>Checked: {t.reply.checked.join(', ')}</small> : null}{t.reply?.note && <small>{t.reply.note}</small>}{t.reply?.order && <button type="button" className="btn" onClick={() => setOrder(t.reply!.order)}>Review: {t.reply.order.side} {t.reply.order.stock.name}</button>}{t.reply?.stock && !t.reply.order && <a href={'#stock-' + t.reply.stock.symbol}>Open {t.reply.stock.name}</a>}</div>)}</div>
    <div className="tries">{[`Is ${a} risky?`, `Any news at ${b}?`, 'What does price to earnings mean?', `Buy 10 of ${b}`].map(q => <button type="button" key={q} onClick={() => send(q)}>{q}</button>)}</div>
    <form className="send" onSubmit={e => { e.preventDefault(); send(text); }}><label className="sr" htmlFor="ask">Your question</label><input id="ask" value={text} onChange={e => setText(e.target.value)} placeholder="Ask about a stock or a word" autoComplete="off" maxLength={300} /><button className="btn">Send</button></form><div ref={end} />
    {order && <Dialog title={order.stock.name} close={() => setOrder(undefined)}><Trade id={order.stock.symbol} name={order.stock.name} price={order.stock.price} start={order.side} qty={order.qty} /></Dialog>}</div>;
}

export function Search({ stocks }: { stocks: Stock[] }) {
  const some = preview ? [...new Set(Object.keys(preview.search).map(k => k.split('|')[0]))].map(x => stocks.find(s => s.symbol === x)!) : stocks;
  const [id, setId] = useState(some[0].symbol), [q, setQ] = useState(TRIES[0]), [text, setText] = useState(TRIES[0]), [got, setGot] = useState<{ q: string; k: Hit[]; v: Hit[]; h: Hit[] }>(), [err, setErr] = useState('');
  useEffect(() => { let on = true; setErr(''); Promise.all([search(id, q, 'keyword'), search(id, q, 'vector'), search(id, q, 'hybrid')]).then(([k, v, h]) => on && setGot({ q, k, v, h })).catch(e => on && setErr(e.message)); return () => { on = false; }; }, [id, q]);
  const name = stocks.find(s => s.symbol === id)!.name, short = (t: string) => t.replace(`putting pressure on ${name}`, 'adding pressure').replace(`${name} says `, '');
  const col = (t: string, sub: string, hits: Hit[], how: (h: Hit, i: number) => string, c = '') => <div className={'col ' + c}><h2>{t}</h2><p>{sub}</p>{hits.length ? <ol>{hits.slice(0, 4).map((h, i) => <li key={h.id}><b>{short(h.title)}</b><small>{how(h, i)}</small></li>)}</ol> : <p className="none">No match</p>}</div>;
  return <div className="page"><h1>How hybrid search works</h1><p className="lead">RAG means looking things up before answering. Pick a question and watch it go through the pipeline.</p>
    <div className="filters"><label>Company<select value={id} onChange={e => setId(e.target.value)}>{some.map(s => <option key={s.symbol} value={s.symbol}>{s.name}</option>)}</select></label>{!preview && <form onSubmit={e => { e.preventDefault(); if (text.trim()) setQ(text.trim()); }}><label>Question<input value={text} onChange={e => setText(e.target.value)} maxLength={300} /></label></form>}</div>
    <div className="tries">{TRIES.map(t => <button type="button" key={t} aria-pressed={q === t} onClick={() => { setQ(t); setText(t); }}>{t}</button>)}</div>{err && <p className="problem">{err}</p>}
    <ol className="prep">{[['Collect', 'News and company reports'], ['Clean', 'Drop repeats and page code'], ['Split', 'One piece per section'], ['Index twice', 'By words and by meaning']].map(([a, b]) => <li key={a}><b>{a}</b><small>{b}</small></li>)}</ol>
    {got && <><div className="question"><small>Question</small>“{got.q}”</div><div className="pipe">{col('By exact words', 'BM25 looks for the same words.', got.k, (_, i) => `Place ${i + 1}`)}{col('By meaning', 'Vectors look for similar ideas.', got.v, (_, i) => `Place ${i + 1}`)}{col('Joined', 'Rank fusion rewards a high place in either list. Newer sources get a small boost.', got.h, h => [h.keyword_rank && `words: ${h.keyword_rank}`, h.vector_rank && `meaning: ${h.vector_rank}`].filter(Boolean).join(', '), 'joined')}</div>
      {got.h[0] && <section className="card answer"><small>Best source, passed to the answer</small><p>{got.h[0].text}</p><small>{got.h[0].kind === 'news' ? 'News' : 'Company report'}, {day(got.h[0].published)}</small></section>}</>}</div>;
}

export function Record({ state }: { state: State }) {
  return <div className="page"><h1>How often are we right?</h1><div className="half">{(['1m', '6m'] as const).map(h => { const c = state.cards[h]; return <section className="card" key={h}><h2>{h === '1m' ? 'One month ahead' : 'Six months ahead'}</h2><strong className="huge">{c.inside_pct}%</strong><p>of prices landed inside the range. The goal is 80%.</p><div className="meter"><i style={{ width: c.inside_pct + '%' }} /><u /></div><Line a="Past forecasts checked" b={c.forecasts.toLocaleString('en-US')} /><Line a="Beats “the price stays put”" b={c.used_gain_pct > 0 ? `Yes, by ${c.used_gain_pct}%` : 'Not clearly'} /></section>; })}</div><p className="lead">Each test used only what was known on that date. If the model can’t beat a simple guess, the app shows the plain range instead.</p>
    {state.judge?.['1m'] && <section><h2>Does the judge agent help?</h2>{(['1m', '6m'] as const).map(h => { const j = state.judge![h]!; return <Line key={h} a={`${h === '1m' ? 'One month' : 'Six months'} ahead, ${j.saved} saved and ${j.due} finished`} b={j.due < 30 || j.gain_pct == null ? 'Too early to say' : j.gain_pct > 0 ? `Yes, ${j.gain_pct}% closer than the model` : 'Not so far'} />; })}<p className="small dim">Only new forecasts count, because an AI may already know what happened in the past. It needs 30 finished ones for an answer.</p></section>}{state.sample && <p className="small dim">The sample market has a pattern built in so the model has something to find. Real stocks may not.</p>}</div>;
}
