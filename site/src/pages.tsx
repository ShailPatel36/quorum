import { deskLink } from './data';
import { headlineKey, matchesHeadline } from './analytics';
import { useWallet } from './wallet';
import { Lab, Scorecard } from './lab';
import { Health, Screen } from './insights';
import { defaults, metrics, qualifies, type Filters } from './analytics';
import { FilingHistory, Replay } from './daily';
import { Chart } from './Chart';
import { useLiveStock } from './stream';
import { Actions, financials, useDesk } from './workspace';
import { useEffect, useMemo, useRef, useState } from 'react';
import { reply, type Reply } from './chat';
import { big, COINS, coinsReady, day, getNews, getResearch, getStock, longDay, match, pct, preview, runCases, runJudge, runResearch, runRisk, sourceName, usd, type Detail, type Research, type State, type Stock, type Story } from './data';
import { Trade } from './money';
import { Practice } from './paper';
import { Analysts, Change, Dialog, Earnings, Fan, Line, Logo, Odds, Picker, Quarters, Seg, Spark } from './ui';

export const Feed = ({ items }: { items: Story[] }) => <ul className="feed">{items.map((n, i) => <li key={n.title + i} className={n.tone ?? (items.some(x => x.tone) ? '' : 'plain')}><div><b>{/^https:\/\//.test(n.url) ? <a href={n.url} target="_blank" rel="noopener noreferrer">{sourceName(n.title)}</a> : sourceName(n.title)}</b><p>{n.text}</p><small>{n.kind === 'news' ? 'News' : 'Company report'}, {day(n.published)}{n.tone && (n.tone === 'good' ? '. Good sign' : '. Bad sign')}</small></div></li>)}</ul>;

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
    {run && <>{run.claims.length ? <details open={!run.cases}><summary>{run.claims.length === 1 ? 'The checked claim' : `All ${run.claims.length} checked claims`}</summary>{([['Good signs', 'good'], ['Bad signs', 'bad'], ['Also worth knowing', 'neutral']] as const).map(([t, k]) => { const c = run.claims.filter(x => x.leaning === k); return c.length > 0 && <div key={k}><h3 className={k === 'neutral' ? '' : k}>{t}</h3>{c.map(x => <div key={x.claim} className="reason">{x.claim}<From x={x} /></div>)}</div>; })}</details> : <p>They didn’t find enough evidence to say anything about {name}.</p>}
      {(() => { const n = run.dropped + (run.cases ? run.cases.bull.dropped + run.cases.bear.dropped : 0); return <p className="small dim">{day(run.at)}. Read {run.read} pieces of news and reports, and searched for: {run.searches.map(s => s.query).join('; ')}.{n > 0 && ` ${n} ${n === 1 ? 'statement was' : 'statements were'} removed because the checks failed.`}</p>; })()}</>}
    {r && !r.ready && <p className="small dim">Add GEMINI_API_KEY to .env to turn on the agents.</p>}
    {r?.ready && <div className="row">{half && !busy && <button type="button" className="btn" onClick={() => go(false)}>{run?.verdict ? 'Check the risk' : run?.cases ? 'Weigh both sides' : 'Build the bull and bear case'}</button>}<button type="button" className="btn line-btn" disabled={!!busy} onClick={() => go(true)}>{busy || (run ? 'Research again' : `Research ${name}`)}</button></div>}
    <div aria-live="polite">{err && <p className="problem">{err}</p>}</div></section>;
}

export function StockPage({ stock, state }: { stock: Stock; state: State }) {
  const { stock: s, status } = useLiveStock(stock, state);
  const [d, setD] = useState<Detail>(), [news, setNews] = useState<{ items: Story[]; note: string }>(), [err, setErr] = useState(''), [sheet, setSheet] = useState<'' | 'buy' | 'sell'>('');
  useEffect(() => { let on = true; setD(undefined); setNews(undefined); setErr('');
    getStock(s.symbol, true).then(x => on && setD(previous => previous ?? x)).catch(() => {});
    getStock(s.symbol).then(x => on && setD(x)).catch(e => { if (on) { setErr(e.message); setD(prev => prev && {...prev, note: ""}); } }); getNews(s.symbol, true).then(x => on && setNews(x)).catch(e => on && setNews({ items: [], note: e.message })); return () => { on = false; }; }, [s.symbol]);
  const f = d?.facts;
  const facts: [string, string][] = d ? [...financials(f), ...(f?.value != null ? [['Company value', big(f.value)]] as [string, string][] : []), ...(f?.pe != null ? [['Price to earnings', String(f.pe)]] as [string, string][] : f?.loss ? [['Price to earnings', 'No profit']] as [string, string][] : []), ...(f?.growth != null ? [['Sales growth', pct(f.growth / 100, 0)]] as [string, string][] : []), ...(f?.margin != null ? [['Profit margin', f.margin + '%']] as [string, string][] : []), ['1-year low', usd(d.low)], ['1-year high', usd(d.high)], ['Usual weekly swing', d.swing + '%'], ...(f?.report ? [['Next report', day(f.report)]] as [string, string][] : [])] : [];
  return <div className="page"><div className="title"><Logo id={s.symbol} name={s.name} size={64} /><div><h1>{s.name}</h1><p className="dim">{s.symbol}{(s.sector ?? f?.sector) && `, ${s.sector ?? f?.sector}`}</p></div><div className="price"><b>{usd(s.price)}</b>{s.day != null && <Change v={s.day} text={`${pct(s.day)} vs prior close`} />}<small className="quote-time">{state.sample ? "Sample price" : s.price_source === "weekly_close" ? "Weekly close / live quote unavailable" : `${s.price_stale ? "Last trade" : "Latest trade"} / ${s.price_at ? new Date(s.price_at).toLocaleString() : "Time unavailable"}`}</small></div></div>
    <div className="row wrap"><Actions stock={s} report={f?.report} />{state.accounts && <a href={"#journal-"+s.symbol}>Journal</a>}<a className="btn line-btn" href={deskLink(s.symbol)}>Open research desk</a><a href="#stocks/accuracy">Forecast Accuracy</a></div>
    {err && <p className="problem">{err}</p>}
    <Chart stock={s} state={state} status={status} />
    {!preview && <Lab key={s.symbol} stock={s} sample={state.sample}/>}
    <div className="with-side"><div>
      <section className="card">{s.wild ? <><h2>Too unstable to forecast</h2><p>This price has swung so much that a six-month range would reach past four times the last weekly close. That tells you nothing useful, so there are no odds here.</p></> : <>
        <h2>Price forecast</h2>
        <p className="dim">Based on the weekly close of {usd(s.base)}{state.week && ' for the week of ' + longDay(state.week)}. The chart starts from that price.</p>
        <div className="estimates">{horizons.filter(h=>s[h] && state.cards[h]).map(h => {
          const [low, mid, high, up] = s[h], active = state.cards[h].method === 'model';
          const info = d?.diagnostics?.[h], record = info?.record;
          return <div key={h}>
            <h3>{durations[h]}</h3>
            <div className="row wrap"><strong>{usd(mid)}</strong>{active ? <Change v={mid/s.base-1} text={pct(mid/s.base-1,2)} /> : <span>Unchanged baseline</span>}</div>
            <small>{active ? 'Estimated median' : 'No reliable edge over a simple forecast'}</small>
            <Line a={active ? 'Chance of a rise' : 'Market-wide rise rate'} b={Math.round(up*100)+'%'}/>
            {!!info?.drivers?.length && <details className="drivers"><summary>What influenced the estimate?</summary>{info.drivers.map(([name,value])=><Line key={name} a={name} b={(value>0?'+':'')+value.toFixed(2)}/>)}
              <small>Largest model terms in log-return percentage points. These exclude the shared trend and calibration adjustment.</small></details>}
            {info && <Line a="50% range" b={usd(info.middle[0])+' to '+usd(info.middle[1])}/>}
            <Line a="80% range" b={usd(low)+' to '+usd(high)}/>
            {record ? <p className="small">{s.symbol} &middot; In {record.tests} historical tests, the median miss was <b>{usd(record.median_error)} per $100</b> of starting price. {record.within_5_pct}% missed by $5 or less.</p> : d && <small>Fewer than 12 historical tests available for this stock.</small>}
            {record?.replay?.length ? <Replay rows={record.replay}/> : null}
          </div>;
        })}</div></>}
        {d ? <Fan stock={s} detail={d} /> : <p className="wait dim" role="status">{err ? 'The chart could not be loaded.' : 'Loading the chart'}</p>}<small className="dim">{s.wild ? 'Past prices only.' : <>The dotted line connects estimates. The darker band targets 50% of outcomes and the wider band targets 80%. <a href="#stocks/accuracy">Check historical accuracy</a></>}</small></section>
      <Health stock={s} facts={f}/>
      <h2>Fundamentals &amp; price history</h2>{!state.sample && !state.filings && !state.public && <p className="dim">Set SEC_CONTACT in .env and restart for reported financials.</p>}<dl className="facts">{facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      {f?.source && <p className="small dim">Sales and profit come from the <a href={f.source.url} target="_blank" rel="noopener noreferrer">{f.source.form} filed {longDay(f.source.filed)}</a>, up to {longDay(f.source.period)}. Growth compares the latest quarter with a year earlier. Profit margin covers four quarters.{f.source.shares_at && ` Shares counted ${longDay(f.source.shares_at)}.`}</p>}{d?.note && <p className="small dim">{d.note}</p>}
      {f && <FilingHistory facts={f}/>}
      {f?.bull && f.bear && <div className="half">{([['Bull case', 'good', f.bull], ['Bear case', 'bad', f.bear]] as const).map(([t, c, r]) => <section key={t}><h2 className={c}>{t}</h2>{r.map(([x, src]) => <p key={x} className="reason">{x} <small>{src}</small></p>)}</section>)}</div>}
      {!preview && !state.public && <Agents key={s.symbol} id={s.symbol} name={s.name} wild={s.wild} />}
      <section><h2>Latest news</h2>{!news ? <p className="dim">Loading news</p> : <><Feed items={news.items.slice(0, 5)} />{news.note && <p className="small dim">{news.note}</p>}{!news.items.length && !news.note && <p>No recent news.</p>}</>}</section>
    </div><aside><div className="desk"><Trade key={s.symbol} id={s.symbol} name={s.name} price={s.price} /></div>
      {f?.analysts && <section><h2>What analysts say</h2><Analysts a={f.analysts} price={s.price} /></section>}{f?.earnings && <section><h2>Profit against estimates</h2><Earnings e={f.earnings} /></section>}{f?.quarters && <section><h2>Sales by quarter</h2><Quarters q={f.quarters} /></section>}</aside></div>
    <div className="buybar"><button type="button" className="btn" onClick={() => setSheet('buy')}>Buy</button><button type="button" className="btn line-btn" onClick={() => setSheet('sell')}>Sell</button></div>
    {sheet && <Dialog title={s.name} close={() => setSheet('')}><Trade id={s.symbol} name={s.name} price={s.price} start={sheet} done={() => setSheet('')} /></Dialog>}
  </div>;
}

export function Stocks({ stocks, state, accuracy }: { stocks: Stock[]; state: State; accuracy: boolean }) {
  const saved = history.state?.stockFilters;
  const {prefs}=useDesk();
  const [filters,filter]=useState<Filters>(()=>({...defaults,...saved?.filters}));
  const measures=useMemo(()=>new Map(stocks.map(s=>[s.symbol,metrics(s.line)])),[stocks]);
  const [q, setQ] = useState<string>(saved?.q ?? ''), opinion = state.cards['6m'].method === 'model';
  const [sort, setSort] = useState<string>(saved?.sort ?? (opinion ? 'odds' : 'traded'));
  const [kind, setKind] = useState<string>(saved?.kind ?? ''), [n, setN] = useState<number>(saved?.n ?? 25);
  useEffect(() => {
    if (location.hash === '#stocks') history.replaceState({...history.state, stockFilters: {q, sort, kind, n, filters}}, '');
  }, [q, sort, kind, n, filters]);
  const kinds = useMemo(() => [...new Set(stocks.map(s => s.sector).filter(x => x != null))].sort(), [stocks]);
  const rows = useMemo(() => { const wide = (s: Stock) => (s['6m'][2] - s['6m'][0]) / s.base, by: Record<string, (a: Stock, b: Stock) => number> = { odds: (a, b) => b['6m'][3] - a['6m'][3], traded: (a, b) => b.traded - a.traded, day: (a, b) => (b.day ?? -9) - (a.day ?? -9), fall: (a, b) => (a.day ?? 9) - (b.day ?? 9), calm: (a, b) => wide(a) - wide(b), name: (a, b) => a.name.localeCompare(b.name),
      month: (a,b)=>(measures.get(b.symbol)!.month??-Infinity)-(measures.get(a.symbol)!.month??-Infinity),
      swing: (a,b)=>(measures.get(a.symbol)!.volatility??Infinity)-(measures.get(b.symbol)!.volatility??Infinity) };
    const some = match(stocks, q).filter(s => (!kind || s.sector === kind) && qualifies(s, measures.get(s.symbol)!, filters, prefs.watch.includes(s.symbol)));
    const exact=q.trim().toUpperCase();
    return some.sort((a, b) => a.symbol===exact ? -1 : b.symbol===exact ? 1 : (sort === 'odds' || sort === 'calm') && !!a.wild !== !!b.wild ? (a.wild ? 1 : -1) : by[sort](a, b)); }, [stocks, q, sort, kind, filters, measures, prefs.watch]);
  return <div className="page">
    <div className="stock-heading">
      <h1>{accuracy ? 'Forecast Accuracy' : state.sample ? 'All stocks' : 'US stocks'}</h1>
      <nav aria-label="Stock views" className="stock-views">
        <a href="#stocks" aria-current={!accuracy ? 'page' : undefined}>Stock list</a>
        <a href="#stocks/compare">Compare</a><a href="#crypto">Crypto</a>
        <a href="#stocks/accuracy" aria-current={accuracy ? 'page' : undefined}>Forecast Accuracy</a>
      </nav>
    </div>
    {accuracy ? <ForecastAccuracy state={state} /> : <><div className="filters lookup-row"><label>Find a company<input type="search" value={q} onChange={e => { setQ(e.target.value); setN(25); }} autoComplete="off" placeholder="Name or ticker" /></label><label>Sort by<select value={sort} onChange={e => setSort(e.target.value)}>{opinion && <option value="odds">Highest odds, 6 months</option>}<option value="traded">Most traded</option><option value="day">Biggest gain today</option><option value="fall">Biggest fall today</option><option value="month">Highest 4-week return</option><option value="swing">Lowest weekly volatility</option><option value="calm">Narrowest range</option><option value="name">Name</option></select></label>{kinds.length > 0 && <label>Industry<select value={kind} onChange={e => { setKind(e.target.value); setN(25); }}><option value="">All</option>{kinds.map(k => <option key={k}>{k}</option>)}</select></label>}</div>
    <Screen filters={filters} sample={state.sample} set={f=>{filter(f);setN(25)}} reset={()=>{filter(defaults);setKind('');setQ('');setN(25);setSort(opinion?'odds':'traded')}} rows={rows} total={stocks.length}/>
    <p className="dim small">{state.quoted && !state.sample && `Prices checked ${new Date(state.quoted).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`} Estimates use weekly closes.</p>
    <table className={opinion ? 'odds' : ''}><thead><tr><th>Company</th><th>Price</th><th>Change</th><th className="w2">26 closes</th><th className="w1">4-week estimate</th><th className="w1">26-week estimate</th>{opinion && <><th className="w0">Odds, 1 month</th><th>Odds, 6 months</th></>}</tr></thead><tbody>{rows.slice(0, n).map(s => <tr key={s.symbol}><td><a href={'#stock-' + s.symbol}><Logo id={s.symbol} name={s.name} size={42} /><span><b>{s.name}</b><small>{s.symbol}{s.sector && `, ${s.sector}`}</small></span></a></td><td>{usd(s.price)}{!state.sample && s.price_stale && <small className="price-note" title={s.price_at ? new Date(s.price_at).toLocaleString() : "No recent quote"}>{s.price_source === "weekly_close" ? "Weekly close" : "Last trade"}</small>}</td><td>{s.day == null ? '–' : <Change v={s.day} text={pct(s.day)} />}
        <small>{sort==='swing' || filters.swing ? 'Vol '+(measures.get(s.symbol)!.volatility==null?'--':(100*measures.get(s.symbol)!.volatility!).toFixed(1)+'%') : '4w '+(measures.get(s.symbol)!.month==null?'--':pct(measures.get(s.symbol)!.month!))}</small></td><td className="w2"><Spark line={s.line} up={s.line[s.line.length - 1] >= s.line[0]} /></td>{s.wild ? <><td className="w1 dim" colSpan={2}>Too unstable to forecast</td>{opinion && <><td className="w0">–</td><td><small>Too unstable</small></td></>}</> : <><td className="w1">{usd(s['1m'][1])}<small>{state.cards['1m'].method === 'model' ? pct(s['1m'][1]/s.base-1) : 'Unchanged'}</small></td><td className="w1">{usd(s['6m'][1])}<small>{state.cards['6m'].method === 'model' ? pct(s['6m'][1]/s.base-1) : 'Unchanged'}</small></td>{opinion && <><td className="w0"><Odds v={s['1m'][3]} /></td><td><Odds v={s['6m'][3]} /></td></>}</>}</tr>)}</tbody></table>
    {!rows.length && <p className="empty">No matches. Try clearing filters or changing the company name.</p>}{rows.length > n && <button type="button" className="btn line-btn" onClick={() => setN(n + 50)}>Show more ({(rows.length - n).toLocaleString('en-US')} left)</button>}</>}</div>;
}

function Following({ids}:{ids:string[]}){
  const [limit,more]=useState(6),[filter,search]=useState('');
  const [hits,set]=useState<Record<string,Story[]|null>>({});
  const [revision,reload]=useState(0);
  const key=ids.slice(0,limit).join(',');
  useEffect(()=>{
    let active=true;
    const list=key.split(',').filter(Boolean);
    async function fetchBatch(){
      for(let i=0;i<list.length && active;i+=3){
        await Promise.all(list.slice(i,i+3).map(async symbol=>{
          let rows:Story[]|null=null;
          try{rows=(await getNews(symbol,true)).items.filter(s=>s.kind==='news')}catch{}
          if(active)set(old=>({...old,[symbol]:rows}));
        }));
      }
    }
    void fetchBatch();
    const timer=setTimeout(()=>reload(v=>v+1),300000);
    return ()=>{active=false;clearTimeout(timer)};
  },[key,revision]);
  const selected=ids.slice(0,limit);
  const seen=new Map<string,{item:Story;symbols:string[]}>();
  for(const symbol of selected){
    for(const item of hits[symbol]||[]){
      if(!matchesHeadline(item,filter))continue;
      const id=headlineKey(item);
      const row=seen.get(id)??{item,symbols:[]};
      if(!row.symbols.includes(symbol))row.symbols.push(symbol);
      seen.set(id,row);
    }
  }
  const stories=[...seen.values()].sort((a,b)=>Date.parse(b.item.published)-Date.parse(a.item.published));
  const waiting=selected.filter(id=>hits[id]===undefined).length;
  const failed=selected.filter(id=>hits[id]===null);
  return <section className="following">
    <h2>Watchlist and holdings</h2>
    <label>Filter headlines<input type="search" value={filter} onChange={e=>search(e.target.value)} placeholder="earnings, merger, dividend"/></label>
    <p role="status">{waiting?'Checking '+waiting+' stocks…':stories.length+' headlines from '+selected.length+' of '+ids.length+' stocks'}</p>
    {!!failed.length && <p>Unavailable for {failed.join(', ')}. <button className="textbtn" onClick={()=>reload(v=>v+1)}>Retry</button></p>}
    {limit<ids.length && <button className="btn line-btn" onClick={()=>more(limit+6)}>Include more stocks</button>}
    {stories.map(({item,symbols})=><article key={headlineKey(item)}>
      <div className="row wrap">{symbols.map(symbol=><a key={symbol} href={'#stock-'+symbol}>{symbol}</a>)}</div>
      <Feed items={[item]}/>
    </article>)}
  </section>
}

export function News({stocks,pick}:{stocks:Stock[];pick:(s:string)=>void}){
  const {prefs}=useDesk(), wallet=useWallet();
  const known=new Set(stocks.map(s=>s.symbol));
  const ids=[...new Set([...prefs.watch,...Object.keys(wallet.owned)])].filter(id=>known.has(id));
  const [mode,set]=useState<'company'|'following'>(ids.length?'following':'company');
  return <div className="page narrow"><h1>News</h1>
    <Seg label="News source" value={mode} set={set} options={[['following','For you'],['company','Company']]}/>
    {mode==='company'?<CompanyNews stocks={stocks} pick={pick}/>:ids.length?<Following ids={ids}/>:<p>Star a company in <a href="#stocks">Stocks</a> to see its headlines here.</p>}
  </div>
}

function CompanyNews({ stocks, pick }: { stocks: Stock[]; pick: (s: string) => void }) {
  const [id, setId] = useState(stocks[0].symbol), [data, setData] = useState<{ items: Story[]; note: string }>(), [show, setShow] = useState<'all' | 'good' | 'bad'>('all'), [n, setN] = useState(10);
  const s = stocks.find(x => x.symbol === id)!; useEffect(() => { let on = true; setData(undefined); setN(10); setShow('all'); getNews(id).then(x => on && setData(x)).catch(e => on && setData({ items: [], note: e.message })); return () => { on = false; }; }, [id]);
  const items = data?.items.filter(i => show === 'all' || i.tone === show) ?? [];
  return <div><div className="title"><Logo id={id} name={s.name} size={64} /><h2>{s.name} news</h2></div><div className="filters"><Picker stocks={stocks} id={id} pick={setId} />{data?.items.some(i => i.tone) && <Seg label="Show" value={show} set={setShow} options={[['all', 'Everything'], ['good', 'Good signs'], ['bad', 'Bad signs']]} />}</div>
    {!data ? <p className="dim">Loading news</p> : items.length ? <><Feed items={items.slice(0, n)} />{data.note && <p className="small dim">{data.note}</p>}</> : <p className="empty">{data.note || 'Nothing here right now.'}</p>}<div className="row wrap">{items.length > n && <button type="button" className="btn line-btn" onClick={() => setN(n + 10)}>Show more ({items.length - n} left)</button>}<button type="button" className="btn" onClick={() => pick(id)}>Open {s.name}</button></div></div>;
}

export function Crypto({ sample }: { sample: boolean }) {
  const [id, setId] = useState(''), c = COINS.find(x => x.id === id);
  return <div className="page narrow"><h1>Crypto</h1><p className="lead">Coins trade day and night and can drop fast. They have no company reports, so Quorum gives no forecast for them.</p>
    {!coinsReady(sample) ? <p className="empty">Live coin prices aren’t available right now. This page tries again every minute.</p> : <div className="coin-list"><section>
      <ul className="list coins">{COINS.map(x => <li key={x.id}><Logo id={x.id} size={52} /><span><b>{x.name}</b><small>{x.short}</small></span><span className="end"><b>{usd(x.price)}</b>{x.day != null && <Change v={x.day} text={pct(x.day, 1)} />}</span><button type="button" className="btn line-btn" aria-haspopup="dialog" onClick={() => setId(x.id)}>Trade<span className="sr"> {x.name}</span></button></li>)}</ul>
      <p className="small dim">{sample ? 'These are made-up round prices, not live ones.' : 'Live prices from Alpaca, with the change since yesterday’s close.'}</p></section>
      {c && <Dialog title={c.name} close={() => setId('')}>
        <Trade id={c.id} name={c.name} price={c.price} done={() => setId('')} />
      </Dialog>}</div>}</div>;
}

type Turn = { me: boolean; text: string; reply?: Reply };

export function Ask({ stocks, state }: { stocks: Stock[]; state: State }) {
  const chatKey='quorum-chat-'+(state.sample?'sample':'local');
  const a = stocks[0].name, b = stocks[1]?.name || a, [turns, setTurns] = useState<Turn[]>(()=>{
    try {return JSON.parse(sessionStorage.getItem(chatKey)||'[]');} catch {return [];}
  }), [text, setText] = useState(''), [order, setOrder] = useState<Reply['order']>(), end = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    try {sessionStorage.setItem(chatKey,JSON.stringify(turns.slice(-40),(k,v)=>k==='order'?undefined:v));}catch { /* this tab only */ }
  },[turns,chatKey]);
  const send = async (q: string) => { if (!q.trim()) return; setText(''); const last = [...turns].reverse().find(t => t.reply?.stock)?.reply?.stock; setTurns(t => [...t, { me: true, text: q }]);
    let r: Reply; try { r = await reply(q, stocks, state, last); } catch (e) { r = { text: (e as Error).message, checked: [] }; } setTurns(t => [...t, { me: false, text: r.text, reply: r }]); };
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns]);
  return <div className="page narrow chat"><div className="row spread wrap"><h1>Ask Quorum</h1>{!!turns.length && <button className="textbtn" onClick={()=>setTurns([])}>Clear chat</button>}</div><small>Last 40 messages kept in this tab. Trade forms expire when you leave.</small><p className="dim">Answers come only from this app’s data. {state.chat && 'Your question goes to Google’s Gemini, so leave out personal details. Your balance and holdings are never sent.'}</p>
    <div className="turns" aria-live="polite">{turns.map((t, i) => <div key={i} className={t.me ? 'me' : 'bot'}><p>{t.text}</p>{t.reply?.checked.length ? <small>Checked: {t.reply.checked.join(', ')}</small> : null}{t.reply?.note && <small>{t.reply.note}</small>}{t.reply?.order && <button type="button" className="btn" onClick={() => setOrder(t.reply!.order)}>Review: {t.reply.order.side} {t.reply.order.stock.name}</button>}{t.reply?.stock && !t.reply.order && <a href={'#stock-' + t.reply.stock.symbol}>Open {t.reply.stock.name}</a>}</div>)}</div>
    <div className="tries">{[`Is ${a} risky?`, `Any news at ${b}?`, 'What does price to earnings mean?', `Buy 10 of ${b}`].map(q => <button type="button" key={q} onClick={() => send(q)}>{q}</button>)}</div>
    <form className="send" onSubmit={e => { e.preventDefault(); send(text); }}><label className="sr" htmlFor="ask">Your question</label><input id="ask" value={text} onChange={e => setText(e.target.value)} placeholder="Ask about a stock or a word" autoComplete="off" maxLength={300} /><button className="btn">Send</button></form><div ref={end} />
    {order && <Dialog title={order.stock.name} close={() => setOrder(undefined)}><Trade id={order.stock.symbol} name={order.stock.name} price={order.stock.price} start={order.side} qty={order.qty} done={() => setOrder(undefined)} /></Dialog>}</div>;
}

const horizons = ['1w','1m','3m','6m'] as const;
const durations = { '1w':'1 week','1m':'4 weeks','3m':'13 weeks','6m':'26 weeks' };
const judgeHorizons = ['1m','6m'] as const;
const formatCount = (count: number) => count.toLocaleString('en-US');

function ForecastAccuracy({ state }: { state: State }) {
  return <>
    <p className="lead">How close was the estimate? Errors below are shown for every $100 of starting value. Smaller misses are better.</p>
    {state.sample && <p className="lead">These results use invented companies and prices.</p>}
    <div className="half accuracy">
      {horizons.filter(h=>state.cards[h]).map(h => {
        const card = state.cards[h], live = state.live?.[h];
        const gain = card.used_gain_pct;
        return <section key={h} className="card">
          <h2>{durations[h]} ahead</h2><Scorecard card={card}/>
          <small>{card.method === 'model' ? 'Current method: volatility-adjusted model' : 'Current method: unchanged price'}</small>
          <div className="coverage-value">{card.median_error == null ? 'Pending' : usd(card.median_error)}</div>
          <p>Median miss per $100</p>
          <Line a="Within $5 per $100" b={card.within_5_pct == null ? 'Pending' : card.within_5_pct+'%'} />
          <Line a="Average miss" b={card.mean_error == null ? 'Pending' : usd(card.mean_error)} />
          <Line a="Average if price predicted flat" b={card.flat_error == null ? 'Pending' : usd(card.flat_error)} />
          <Line a="Forecasts tested" b={formatCount(card.forecasts)} />
          {card.dates != null && <Line a="Test dates" b={String(card.dates)} />}
          <Line a="Correct direction" b={card.direction_pct == null ? 'No directional calls' : card.direction_pct+'% of '+formatCount(card.calls || 0)+' calls'} />
          <h3>Range coverage</h3>
          <Line a="Inside the 50% range" b={card.central_pct == null ? 'Pending' : card.central_pct+'%'} />
          <Line a="Inside the 80% range" b={card.inside_pct == null ? 'Pending' : card.inside_pct+'%'} />
          <div className="meter" aria-hidden="true"><i style={{width: (card.inside_pct ?? 0) + '%'}} /><u /></div>
          <Line a="Range score vs. flat" b={gain == null ? 'Pending' : gain === 0 ? 'Same' : Math.abs(gain) + (gain > 0 ? '% lower loss' : '% higher loss')} />
          {live && <div className="saved-results">
            <h3>Since setup</h3>
            {live.median_error != null && <Line a="Median miss per $100" b={usd(live.median_error)}/>}
            <Line a="Forecasts evaluated" b={formatCount(live.due) + ' of ' + formatCount(live.saved)} />
            {live.inside_pct != null ? <Line a="Inside the range" b={live.inside_pct + '%'} /> :
              <p className="small dim">Results appear automatically once {durations[h]} of prices are available after a forecast.</p>}
          </div>}
        </section>;
      })}
    </div>
    <details className="how"><summary>How to read these results</summary>
      <p>Each test uses only outcomes already known at the forecast date. Half of the absolute errors were at or below the median miss. A $5 miss per $100 means a $10 gap for a stock starting at $200.</p>
      <p>Every four weeks we compare the model with unchanged prices and a common trend. The model is used only after at least eight completed test dates and a lower average error than both alternatives. A small historical difference may be noise.</p>
      <p>Coverage counts prices inside each band. The range score penalizes misses and overly wide ranges using quantile loss. The marker shows the 80% target. Tests include overlapping periods and use today's stock universe, so results may be optimistic.</p>
      <p>Since setup uses forecasts actually saved on this device, including earlier model versions. Weekly prices are adjusted for splits.</p>
    </details>
    {judgeHorizons.some(h => state.judge?.[h]?.saved) && <section><h2>Does the AI judge improve the odds?</h2>
      {judgeHorizons.map(h => {
        const j = state.judge?.[h];
        return j && <Line key={h} a={`${h === '1m' ? 'One month' : 'Six months'} ahead, ${j.saved} saved and ${j.due} finished`} b={j.due < 30 || j.gain_pct == null ? 'Too early to say' : j.gain_pct > 0 ? `${j.gain_pct}% closer than the model` : 'Not so far'} />;
      })}
      <p className="small dim">Each time period needs 30 completed forecasts before we compare results.</p>
    </section>}
  </>;
}
