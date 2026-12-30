import { deskLink } from './data';
import { headlineKey, headlineUpdate } from './analytics';
import { queueSnapshot, useProfile } from './sync';
import { portable } from './wallet';
import { Morning } from './lab';
import { compareHistory } from './analytics';
import { Benchmarks, Briefing, Heatmap, ResearchComparison } from './daily';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { big, coinsReady, COINS, getNews, getStock, pct, usd, type Detail, type Facts, type State, type Stock, type Story } from './data';
import { Change, Logo, Picker, Spark } from './ui';
import { useWallet } from './wallet';

type Rule = { id: string; symbol: string; kind: string; value: string; fired?: string };
type Dividend = { id:string; symbol:string; date:string; cents:number };
export type Settings = { hidden?:string[]; dividends?: Dividend[]; newsAlerts?:boolean; newsKeywords?:string; newsHoldings?:boolean; notifications?:boolean; otherLists?: {name:string; symbols:string[]}[]; active?:string; watch: string[]; compare: string[]; rules: Rule[] };
export type Point = { date: string; profit: number; equity?:number; spy?:number };
type Account = { total: number; gain: number; partial: boolean; positions: [string, number][]; history: Point[] };
const Context = createContext<{ prefs: Settings; update: (patch: Partial<Settings>) => void; account: Account } | null>(null);
export const useDesk = () => useContext(Context)!;
const today = () => new Date().toLocaleDateString('sv-SE');
function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
const toggle = (list: string[], id: string) => list.includes(id) ? list.filter(x => x !== id) : [...list, id];
const labels: Record<string,string> = { above: 'At or above', below: 'At or below', move: 'Daily move of at least', earnings: 'Earnings reminder' };
function describe(r: Rule) {
  return r.symbol + ' · ' + labels[r.kind] + ' ' + (r.kind === 'earnings' ? r.value : r.kind === 'move' ? r.value + '%' : usd(+r.value));
}
function check(rule: Rule, s?: Stock) {
  if (rule.fired) return rule;
  const n = Number(rule.value);
  const due = rule.kind === 'earnings' ? today() >= rule.value :
    s && !s.price_stale && (s.price_source === 'sample' || (!!s.price_at && Date.now()-Date.parse(s.price_at) <= 900000)) && s.price_source !== 'weekly_close' &&
      (rule.kind === 'above' ? s.price >= n : rule.kind === 'below' ? s.price <= n : s.day != null && Math.abs(s.day * 100) >= n);
  return due ? { ...rule, fired: new Date().toLocaleString() } : rule;
}

export function Workspace({ stocks, state, children }: { stocks: Stock[]; state?: State; children: ReactNode }) {
  const {data}=useProfile();
  const key = 'quorum-desk-v1-' + (state?.sample ? 'demo' : 'market');
  const [prefs, set] = useState<Settings>(() => data?.prefs ?? load(key, { watch: [], compare: [], rules: [] }));
  const spy = state?.benchmarks?.SPY?.price;
  const [failed, fail] = useState(false);
  useEffect(()=>{
    if(data)return;
    const sync=(event:StorageEvent)=>{
      if(event.key!==key || !event.newValue)return;
      try{
        const value=JSON.parse(event.newValue);
        if(Array.isArray(value.watch)&&Array.isArray(value.rules)&&Array.isArray(value.compare))set(value);
      }catch{fail(true);}
    };
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[key]);
  const notified=useRef(new Set(prefs.rules.filter(r=>r.fired).map(r=>r.id+r.fired)));
  useEffect(()=>{
    if(!prefs.notifications || !('Notification' in window) || Notification.permission!=='granted')return;
    for(const rule of prefs.rules){
      if(!rule.fired || notified.current.has(rule.id+rule.fired)) continue;
      notified.current.add(rule.id+rule.fired);
      try {new Notification('Quorum alert',{body:describe(rule),tag:rule.id});} catch { /* in-app notice remains */ }
    }
  },[prefs.rules,prefs.notifications]);
  const update = (patch: Partial<Settings>) => set(old => ({ ...old, ...patch }));
  useEffect(() => {
    if(data)return;
    try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { fail(true); }
  }, [key, prefs]);
  useEffect(() => {
    const rules = prefs.rules.map(r => check(r, stocks.find(s => s.symbol === r.symbol)));
    if (rules.some((r,i) => r !== prefs.rules[i])) update({ rules });
  }, [stocks, prefs.rules]);
  const w = useWallet();
  let partial = false;
  const positions: [string,number][] = [['Cash', w.cash / 100]];
  for (const [id, o] of Object.entries(w.owned)) {
    const s = stocks.find(x => x.symbol === id);
    const price = s?.price ?? (coinsReady(!!state?.sample) ? COINS.find(c => c.id === id)?.price : undefined);
    if (price == null || s?.price_source === 'weekly_close') partial = true;
    positions.push([id, price == null ? o.cost / 100 : price * o.qty]);
  }
  const total = positions.reduce((sum, [, v]) => sum + v, 0), gain = total - w.put / 100;
  const historyKey = key + '-history';
  const [saved, save] = useState<Point[]>(() => data?.history ?? load(historyKey, []));
  const date = today(), start = w.log[w.log.length - 1]?.at;
  const since = start ? new Date(start).toLocaleDateString('sv-SE') : date;
  useEffect(() => {
    if (!stocks.length || partial) return;
    save(old => {
      const last = old[old.length - 1];
      if (last?.date === date && last.profit === gain && last.spy === spy && last.equity === total && old[0].date >= since) return old;
      return [...old.filter(x => x.date >= since && x.date !== date).slice(-364), { date, profit: gain, equity:total, spy }];
    });
  }, [stocks, partial, gain, date, since, total, spy]);
  useEffect(() => {
    if(data)return;
    try { localStorage.setItem(historyKey, JSON.stringify(saved)); } catch { fail(true); }
  }, [saved, historyKey]);
  useEffect(()=>{
    if(data)queueSnapshot({prefs,history:saved,wallet:portable(w)});
  },[prefs,saved,w,data]);
  return <Context.Provider value={{ prefs, update, account: { total, gain, partial, positions, history: saved } }}>
    {prefs.newsAlerts && !state?.sample && !!stocks.length && <NewsAlerts stocks={stocks}/>}
    {failed && <p className="banner">Browser storage unavailable. Changes will last only until you reload.</p>}
    {prefs.rules.filter(r => r.fired).map(r => <div role="status" key={r.id} className="notice">
      <a href={'#stock-' + r.symbol}>{describe(r)}</a> · {r.fired} <button className="textbtn" onClick={() => update({ rules: prefs.rules.filter(x => x.id !== r.id) })}>Dismiss</button></div>)}
    {children}
  </Context.Provider>;
}

export function Actions({ stock, report }: { stock: Stock; report?: string }) {
  const { prefs, update } = useDesk(), id = stock.symbol, watched = prefs.watch.includes(id), added = prefs.compare.includes(id);
  const modal = useRef<HTMLDialogElement>(null), [kind, choose] = useState('above');
  useEffect(() => {
    if (stock.price_source !== 'alpaca') return;
    const rules = prefs.rules.map(r => r.symbol === id ? check(r, stock) : r);
    if (rules.some((r,i) => r !== prefs.rules[i])) update({ rules });
  }, [stock, prefs.rules, id]);
  const count = prefs.rules.filter(r => r.symbol === id && !r.fired).length;
  return <>
    <button className="btn" aria-pressed={watched} onClick={() => update({ watch: toggle(prefs.watch,id) })}>{watched ? '★ Watching' : '☆ Watch'}</button>
    {added || prefs.compare.length >= 4 ? <a className="btn line-btn" href="#stocks/compare">Compare ({prefs.compare.length})</a> :
      <button className="btn line-btn" onClick={() => { update({ compare: [...prefs.compare,id] }); location.hash = 'stocks/compare'; }}>Compare</button>}
    <button className="btn line-btn" onClick={() => modal.current?.showModal()}>Set alert{count ? ' (' + count + ')' : ''}</button>
    <dialog className="rulebox" ref={modal} aria-label={'Alert for ' + id}>
      <form onSubmit={e => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get('target'));
        const rule = { symbol:id, kind, value, id: [id,kind,value].join('/') };
        update({ rules: [...prefs.rules.filter(x => x.id !== rule.id), rule] });
        modal.current?.close();
      }}>
        <h2>{id} alert · {usd(stock.price)}</h2>
        <label>Notify me<select value={kind} onChange={e => choose(e.target.value)}>{Object.entries(labels).map(([k,v]) => <option value={k} key={k}>{v}</option>)}</select></label>
        <label>{kind === 'earnings' ? 'Report date' : kind === 'move' ? 'Absolute change from prior close (%)' : 'Price (USD)'}
          {kind === 'earnings' ? <input key="date" name="target" type="date" min={today()} defaultValue={report && report >= today() ? report : ''} required /> :
            <input key={kind} name="target" type="number" min="0.01" step="0.01" required defaultValue={kind === 'move' ? 5 : stock.price.toFixed(2)} />}</label>
        <p className="dim">{kind === 'earnings' ? 'Confirm the date. Changes to the reporting schedule are not synced.' : 'Checked on each dashboard or market refresh. Stale and weekly prices are skipped.'} One-time alerts appear in this browser while the market app is open.</p>
        <div className="row wrap"><button className="btn">Save alert</button><button className="textbtn" type="button" onClick={() => modal.current?.close()}>Cancel</button></div>
      </form>
    </dialog>
  </>;
}

export function Performance() {
  const { account: { positions, history, total, partial } } = useDesk();
  const [index,inspect]=useState<number>();
  const current=history[index ?? history.length-1] ?? history[history.length-1];
  const prior=history[history.length-2], last=history[history.length-1];
  const series=compareHistory(history);
  const high=Math.max(0,...series.flatMap(p=>[p.portfolio,p.spy]));
  const low=Math.min(0,...series.flatMap(p=>[p.portfolio,p.spy]));
  const y=(v:number)=>high===low?60:110-100*(v-low)/(high-low);
  const x=(i:number)=>4+i*292/Math.max(1,series.length-1);
  const selected=series.findIndex(p=>p.date===current?.date);
  const point=series[selected];
  const largest=positions.slice(1).sort((a,b)=>b[1]-a[1])[0];
  const palette=['var(--dim)','var(--up)','#be842b','#9275d7','#408dc4','#c96455'];
  let angle=0;
  const ring=positions.map(([,v],i)=>{
    const from=angle;
    angle+=360*v/(total||1);
    return palette[i%palette.length]+' '+from+'deg '+angle+'deg';
  });
  return <section className="card performance"><h2>Allocation</h2>
    {total>0 && <div className="ring" style={{background:'conic-gradient('+ring.join(',')+')'}}><div><b>{positions.length-1}</b>holdings</div></div>}
    {positions.map(([id,v],i) => <div className="allocation" key={id}><b style={{borderLeft:'4px solid '+palette[i%palette.length],paddingLeft:5}}>{id}</b><meter min={0} max={total || 1} value={v}/>{(100*v/(total||1)).toFixed(1)}%</div>)}
    {largest && total>0 && <p className="small">Largest position is {largest[0]} at {(100*largest[1]/total).toFixed(1)}% of the portfolio.</p>}
    <Industry/>
    <h2>Profit &amp; loss</h2>
    {partial && <p>Some prices are unavailable or weekly. History is paused.</p>}
    {prior && <><p>Since {prior.date} <b>{usd(last.profit-prior.profit)}</b></p>
      <Spark line={history.map(p => p.profit)} up={last.profit >= 0} />
      <input aria-label="Inspect profit history" type="range" min={0} max={history.length-1} value={index ?? history.length-1} onChange={e=>inspect(+e.target.value)}/>
      <p>{current.date} &middot; {usd(current.profit)}</p></>}
    <p className="dim">One snapshot per active day, excluding deposits and withdrawals.</p>
    <h3>Portfolio vs. SPY</h3>
    {series.length>1 ? <>
      <svg width="100%" viewBox="0 0 300 120" role="img" aria-label="Cumulative dollar gain of the portfolio and an equivalent investment in SPY">
        <path d={'M0 '+y(0)+'H300'} stroke="var(--dim)" strokeDasharray="3 4"/>
        {(['portfolio','spy'] as const).map((key,i)=><polyline key={key} points={series.map((p,j)=>x(j)+','+y(p[key])).join(' ')}
          fill="none" stroke={i?'var(--ink)':'var(--up)'} strokeDasharray={i?'6 3':undefined} strokeWidth="2.4"/>)}
        {point && <path d={'M'+x(selected)+' 0v120'} stroke="var(--dim)" />}
      </svg>
      <small>From {series[0].date} through {series.at(-1)!.date}</small>
      {point ? <><p>On {point.date}</p>
        <div className="row spread"><span style={{borderLeft:'4px solid var(--up)',paddingLeft:6}}>Portfolio</span><b>{usd(point.portfolio)}</b></div>
        <div className="row spread"><span style={{borderLeft:'4px dashed var(--ink)',paddingLeft:6}}>SPY</span><b>{usd(point.spy)}</b></div>
      </> : <p>No comparison for the selected day.</p>}
      <small>Move the history slider to inspect dollar gains. SPY starts with the same balance and applies net deposits or withdrawals at the next recorded price. Excludes SPY dividends. The comparison ends if a withdrawal would exceed its value.</small>
    </> : <p className="small dim">{series.length?'First snapshot saved on '+series[0].date+'. Return on another trading day to compare gains.':'Comparison starts when there is a positive balance and a SPY price.'}</p>}
    {!!history.length && <details><summary>Daily history ({history.length})</summary>{history.slice().reverse().map(p => <div className="row spread" key={p.date}>{p.date}<b>{usd(p.profit)}</b></div>)}</details>}
  </section>;
}

function NewsAlerts({stocks}:{stocks:Stock[]}){
  const {prefs}=useDesk();
  const w=useWallet();
  const valid=new Set(stocks.map(s=>s.symbol));
  const symbols=[...new Set([...prefs.watch,...(prefs.newsHoldings?Object.keys(w.owned):[])])]
    .filter(id=>valid.has(id)).join(',');
  const [stories,set]=useState<{symbol:string;item:Story}[]>([]);
  useEffect(()=>{
    let active=true,timer=0,offset=0;
    const ids=symbols.split(',').filter(Boolean);
    const seen=new Map<string,ReturnType<typeof headlineUpdate>>();
    set([]);
    async function refresh(){
      if(!ids.length)return;
      for(let i=0;i<Math.min(5,ids.length);i++){
        if(!active)return;
        const symbol=ids[offset++%ids.length];
        try{
          const items=(await getNews(symbol,true)).items.filter(s=>s.kind==='news');
          if(!active || !items.length)continue;
          const result=headlineUpdate(items,prefs.newsKeywords||'',seen.get(symbol));
          seen.set(symbol,result);
          const {latest}=result;
          if(!latest)continue;
          set(old=>[{symbol,item:latest},...old.filter(row=>row.symbol!==symbol)].slice(0,10));
          if(prefs.notifications && 'Notification' in window && Notification.permission==='granted'){
            new Notification(symbol+' news',{body:latest.title,tag:headlineKey(latest)});
          }
        }catch{ /* retry on the next refresh */ }
      }
      if(active)timer=window.setTimeout(refresh,300000);
    }
    refresh();
    return ()=>{active=false;clearTimeout(timer);};
  },[symbols,prefs.notifications,prefs.newsKeywords]);
  return <>{stories.map(({symbol,item})=><div className="notice" role="status" key={symbol}>
    <a href={'#stock-'+symbol}>{symbol} · {item.title}</a>{' '}
    <button className="textbtn" onClick={()=>set(old=>old.filter(r=>r.symbol!==symbol))}>Dismiss</button>
  </div>)}</>;
}

export function Income(){
  const {prefs,update}=useDesk();
  const rows=prefs.dividends || [];
  const total=rows.filter(row=>row.date.slice(0,4)===today().slice(0,4)).reduce((sum,row)=>sum+row.cents,0);
  return <section className="deskpanel income">
    <div className="row spread"><h2>Dividend income</h2><b>{usd(total/100)} this year</b></div>
    <small>Manual log only. Dividends do not change simulated cash or trading returns.</small>
    <details><summary>Log a payment</summary>
      <form onSubmit={e=>{
        e.preventDefault();
        const form=new FormData(e.currentTarget);
        const symbol=String(form.get('symbol')).toUpperCase();
        const cents=Math.round(Number(form.get('amount'))*100);
        const date=String(form.get('date'));
        if(!Number.isSafeInteger(cents)||cents<1||date>today())return;
        update({dividends:[{id:crypto.randomUUID(),symbol,cents,date},...rows].sort((a,b)=>b.date.localeCompare(a.date))});
        e.currentTarget.reset();
      }}>
        <label>Ticker<input required name="symbol" pattern="[a-zA-Z][a-zA-Z0-9.]{0,9}" maxLength={10}/></label>
        <label>Payment date<input required type="date" name="date" max={today()} defaultValue={today()}/></label>
        <label>Amount ($)<input required type="number" name="amount" step="0.01" min="0.01"/></label>
        <button className="btn">Save payment</button>
      </form>
    </details>
    {rows.map(row=><div key={row.id} className="row spread wrap"><span>{row.date} · {row.symbol}</span><b>{usd(row.cents/100)}</b>
      <button className="textbtn" onClick={()=>update({dividends:rows.filter(r=>r.id!==row.id)})}>Remove</button></div>)}
  </section>;
}

export function Industry(){
  const {account:{positions,total}}=useDesk();
  const [sectors,set]=useState<Record<string,string>>({});
  const ids=positions.slice(1).map(([id])=>id).filter(id=>!COINS.some(c=>c.id===id)).sort().join(',');
  useEffect(()=>{
    let active=true;
    async function collect(){
      for(const id of ids.split(',').filter(Boolean)){
        if(!active)return;
        try{
          const sector=(await getStock(id)).facts.sector;
          if(active && sector)set(old=>({...old,[id]:sector}));
        }catch{ /* keep the unknown weight in the total */ }
      }
    }
    collect();
    return ()=>{active=false;};
  },[ids]);
  const groups=new Map<string,number>();
  for(const [id,value] of positions){
    const group=id==='Cash'?'Cash':COINS.some(c=>c.id===id)?'Crypto':sectors[id]||'Unclassified';
    groups.set(group,(groups.get(group)||0)+value);
  }
  return <details><summary>Industry breakdown</summary>{[...groups].sort((a,b)=>b[1]-a[1]).map(([name,value])=>
    <div key={name} className="row spread"><span>{name}</span><b>{(100*value/(total||1)).toFixed(1)}%</b></div>)}</details>;
}

export function Backup(){
  const { prefs, account }=useDesk(), wallet=useWallet();
  function download(){
    const data={version:1,created:new Date().toISOString(),dividends:prefs.dividends||[],watchlists:[{name:prefs.active||'Favorites',symbols:prefs.watch},...(prefs.otherLists||[])],alerts:prefs.rules,comparison:prefs.compare,performance:account.history,practice:{cashCents:wallet.cash,netDepositsCents:wallet.put,holdings:wallet.owned,transactions:wallet.log}};
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download='quorum-'+today()+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }
  return <button className="textbtn" onClick={download}>Export practice data and watchlists</button>;
}

function WatchEvents({ids}:{ids:string[]}){
  const {prefs}=useDesk();
  const [dates,set]=useState<Record<string,string>>({});
  const symbols=ids.slice(0,6).join(',');
  useEffect(()=>{
    let live=true;
    set({});
    async function loadDates(){
      for(const id of symbols.split(',').filter(Boolean)){
        if(!live)return;
        try{
          const report=(await getStock(id)).facts.report;
          if(live && report && report>=today())set(old=>({...old,[id]:report}));
        }catch{ /* other companies may still have coverage */ }
      }
    }
    if(symbols)loadDates();
    return ()=>{live=false;};
  },[symbols]);
  const events=Object.entries(dates).map(([id,date])=>({id,date,source:'Calendar'}));
  for(const r of prefs.rules)if(!r.fired && r.kind==='earnings' && !events.some(e=>e.id===r.symbol && e.date===r.value))events.push({id:r.symbol,date:r.value,source:'Reminder'});
  return <section className="deskpanel"><h2>Upcoming earnings</h2>
    {events.sort((a,b)=>a.date.localeCompare(b.date)).map(e=><a className="row spread headline" href={'#stock-'+e.id} key={e.id+e.date}><b>{e.id}</b><span>{e.date} &middot; {e.source}</span></a>)}
    <small>{!events.length && 'No upcoming dates available. '}Check the first six watched stocks for calendar dates when connected, or set an earnings reminder on a stock.</small>
  </section>;
}

function Headlines({ symbol }: { symbol: string }) {
  const [items, set] = useState<Story[]>(), [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () => getNews(symbol, true).then(r => { if (active) { set(r?.items ?? []); fail(''); } }).catch(() => { if (active) fail('News unavailable. Retrying shortly.'); });
    refresh();
    const timer = setInterval(refresh, 300000);
    return () => { active = false; clearInterval(timer); };
  }, [symbol]);
  return <section className="deskpanel"><div className="row spread"><h2>{symbol} news</h2><a href={deskLink(symbol)}>Research ↗</a></div>
    {error || (!items ? 'Loading headlines…' : !items.length ? 'No recent headlines.' : items.slice(0,3).map((item,i) =>
      <div className="headline" key={i}><small>{item.published?.slice(0,10)}</small>{/^https?:\/\//.test(item.url) ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}</div>))}
  </section>;
}

export function Dashboard({ stocks,state }: { stocks: Stock[];state:State }) {
  const { prefs, update, account } = useDesk();
  const profile=useProfile();
  const [permission, setPermission]=useState('Notification' in window ? Notification.permission : 'unsupported');
  const [mode, select] = useState('Active');
  const [editing,edit]=useState(false);
  const hidden=prefs.hidden??[];
  const visible=(name:string)=>!hidden.includes(name);
  const widgets=['Morning briefing','Benchmarks','Heatmap','Market movers','Alerts','Briefing','Headlines','Earnings'];
  const sorted = stocks.filter(s => s.day != null && s.price_source !== 'weekly_close').sort((a,b) => b.traded-a.traded);
  const up = sorted.filter(s => s.day! > 0).length, down = sorted.filter(s => s.day! < 0).length, flat = sorted.length-up-down;
  const movers = mode === 'Active' ? sorted : sorted.slice(0,500).filter(s => mode === 'Gainers' ? s.day! > 0 : s.day! < 0).sort((a,b) => (mode === 'Gainers' ? -1 : 1)*(a.day!-b.day!));
  const [newName,nameList]=useState('');
  const lists=prefs.otherLists ?? [];
  const switchList=(name:string)=>{
    const chosen=lists.find(x=>x.name===name);
    if(!chosen)return;
    update({active:name,watch:chosen.symbols,otherLists:[...lists.filter(x=>x.name!==name),{name:prefs.active || 'Favorites',symbols:prefs.watch}]});
  };
  const watch = prefs.watch.map(id => stocks.find(s => s.symbol === id));
  const [focus,focusOn]=useState('');
  const news = watch.find(s=>s?.symbol===focus) ?? watch.find(Boolean) ?? sorted[0] ?? stocks[0];
  const followed=watch.filter((s):s is Stock=>!!s && s.day!=null);
  const biggest=[...followed].sort((a,b)=>Math.abs(b.day!)-Math.abs(a.day!))[0];
  const row = (s: Stock) => {
    const watched = prefs.watch.includes(s.symbol);
    return <div key={s.symbol} className="ticker">
      <a href={'#stock-'+s.symbol}><Logo id={s.symbol} size={40}/><span><b>{s.symbol}</b><small>{s.name}</small></span></a>
      {s.line.length > 1 && <Spark line={s.line} up={s.line[s.line.length-1]>=s.line[0]}/>}
      <div><b>{usd(s.price)}</b>{s.price_source === 'weekly_close' ? <small>Weekly</small> : s.day != null && <Change v={s.day} text={pct(s.day)}/>}</div>
      <button aria-label={(watched ? 'Unwatch ' : 'Watch ')+s.symbol} aria-pressed={watched} onClick={() => update({ watch: toggle(prefs.watch,s.symbol) })}>{watched ? '★' : '☆'}</button>
    </div>;
  };
  return <div className="page dashboard">
    <div className="row spread wrap"><div className="row wrap"><div><small className="desk-date">{profile.display ? profile.display+' · ' : ''}{new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</small><h1>Dashboard</h1></div><a className="tune" href={document.documentElement.hasAttribute('data-pages')?'./#research-hybrid':'/#advanced'}>Hybrid search</a>{state.accounts && <a className="tune" href="#journal">Journal</a>}<button className="tune" aria-expanded={editing} onClick={()=>edit(!editing)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>{editing?'Done':'Customize'}</button></div><Picker id="" stocks={stocks} label="Find a stock" pick={id => { location.hash = 'stock-'+id; }}/></div>
    {editing && <div className="widget-edit"><div className="row spread wrap"><b>Show on dashboard</b><button className="textbtn" onClick={()=>update({hidden:[]})}>Restore all</button></div>
      <div className="chipset">{widgets.filter(name=>!state.sample || !['Benchmarks','Briefing'].includes(name)).map(name=><button key={name} aria-pressed={visible(name)} onClick={()=>update({hidden:toggle(hidden,name)})}>{visible(name)?'\u2713 ':''}{name}</button>)}</div>
    </div>}
    {visible('Benchmarks') && <Benchmarks state={state}/>}
    <div className="deskgrid overview">
      <section className="card"><div className="row spread"><h2>Market breadth</h2><a href="#home">Market map ↗</a></div>
        {sorted.length ? <><strong>{Math.round(up/sorted.length*100)}% advancing</strong><div className="votes"><i style={{flexGrow:up}}/><i style={{flexGrow:flat}}/><i style={{flexGrow:down}}/></div>
        <div className="row spread"><span>{up} up</span><span>{flat} flat</span><span>{down} down</span></div></> : 'Waiting for daily changes.'}
      </section>
      <section className="card balance"><div className="row spread"><h2>Practice portfolio</h2><a href="#money">Portfolio ↗</a></div>
        <div className="row spread wrap"><strong>{usd(account.total)}</strong>
        {account.history.length>1 && <span title="Daily profit and loss"><Spark line={account.history.map(p=>p.profit)} up={account.gain>=0}/></span>}</div>{account.partial ? 'Estimate includes older prices or cost' : usd(account.gain)+' profit / loss'}
      </section>
    </div>
    {visible('Morning briefing') && <Morning stocks={stocks} ids={[...new Set([...prefs.watch,...account.positions.slice(1).map(([id])=>id)])]} state={state} gain={account.gain}/>}
    {biggest && <div className="watch-note"><b>{prefs.active || 'Favorites'} &middot; </b>{followed.filter(s=>s.day!>0).length} of {followed.length} advancing. Largest move <a href={'#stock-'+biggest.symbol}>{biggest.symbol} {pct(biggest.day!,2)}</a>. <button className="textbtn" onClick={()=>{if(!visible('Briefing')) update({hidden:hidden.filter(h=>h!=='Briefing')});focusOn(biggest.symbol);requestAnimationFrame(()=>document.querySelector('.focus-brief')?.scrollIntoView({block:'center'}));}}>Read briefing</button></div>}
    <div className="deskgrid">
      <div>
        <section className="deskpanel"><div className="row spread"><h2>Watchlist</h2><a href="#stocks/compare">Compare stocks ↗</a></div>
          <div className="list-tools">
            <select aria-label="Current watchlist" value={prefs.active || 'Favorites'} onChange={e=>switchList(e.target.value)}>
              {[prefs.active || 'Favorites',...lists.map(x=>x.name)].map(x=><option key={x}>{x}</option>)}
            </select>
            <form onSubmit={e=>{
              e.preventDefault();
              const name=newName.trim();
              if(!name || [prefs.active || 'Favorites',...lists.map(x=>x.name)].some(x=>x.toLowerCase()===name.toLowerCase()))return;
              update({active:name,watch:[],otherLists:[...lists,{name:prefs.active || 'Favorites',symbols:prefs.watch}]});
              nameList('');
            }}>
              <input aria-label="New watchlist name" placeholder="New list name" maxLength={24} value={newName} onChange={e=>nameList(e.target.value)}/>
              <button className="btn" disabled={!newName.trim() || [prefs.active || 'Favorites',...lists.map(x=>x.name)].some(x=>x.toLowerCase()===newName.trim().toLowerCase())}>Create</button>
            </form>
          </div>
          {lists.length>0 && !prefs.watch.length && <button className="textbtn" onClick={()=>update({active:lists[0].name,watch:lists[0].symbols,otherLists:lists.slice(1)})}>Remove empty list</button>}
          <Picker stocks={stocks.filter(s => !prefs.watch.includes(s.symbol))} id="" label="Add to watchlist" pick={id => update({watch:[id,...prefs.watch]})}/>
          {!watch.length && <p className="dim">Star a stock below to follow its price and see news for your latest pick.</p>}
          {watch.map((s,i) => s ? row(s) : <button className="textbtn" key={i} onClick={() => update({ watch: toggle(prefs.watch,prefs.watch[i]) })}>Remove unavailable {prefs.watch[i]}</button>)}
        </section>
        {visible('Heatmap') && !!sorted.length && <Heatmap stocks={sorted}/>}
        {visible('Market movers') && <section className="deskpanel"><div className="row spread wrap"><h2>Market movers</h2><div className="seg" style={{gridTemplateColumns:'repeat(3,1fr)'}}>{['Active','Gainers','Losers'].map(x => <button key={x} aria-pressed={mode===x} onClick={() => select(x)}>{x}</button>)}</div></div>
          <small>Among the 500 most traded · Daily change and weekly trend</small>{movers.slice(0,5).map(row)}{!movers.length && <p>No matching moves.</p>}
        </section>}
      </div>
      <div>
        {visible('Alerts') && <section className="deskpanel"><div className="row spread"><h2>Alerts</h2><a href="#stocks">Find stocks ↗</a></div>
          {!prefs.rules.length && <p className="dim">Open a stock and choose Set alert for a price, daily move or earnings date.</p>}
          {!state.sample && <><label className="news-choice"><input type="checkbox" checked={!!prefs.newsAlerts} onChange={e=>update({newsAlerts:e.target.checked})}/>Watchlist news alerts</label>
            {prefs.newsAlerts && <div className="alert-options">
              <label className="news-choice"><input type="checkbox" checked={!!prefs.newsHoldings} onChange={e=>update({newsHoldings:e.target.checked})}/>Include stock holdings</label>
              <label>Headline keywords<input type="text" maxLength={120} defaultValue={prefs.newsKeywords||''} placeholder="earnings, merger, dividend" onBlur={e=>update({newsKeywords:e.target.value.trim()})}
                onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/></label>
              <small>Press Enter to save. Match any comma-separated phrase or leave blank for all headlines. Checks up to five stocks every five minutes, rotating through the list. The first check sets a baseline.</small>
            </div>}</>}
          {permission!=='unsupported' && <button className="textbtn" onClick={async()=>{
            if(prefs.notifications && permission==='granted'){update({notifications:false});return;}
            const next=await Notification.requestPermission();
            setPermission(next);update({notifications:next==='granted'});
          }}>{prefs.notifications && permission==='granted'?'Disable desktop notifications':'Enable desktop notifications'}</button>}
          <small>{permission==='denied'?'Notifications blocked by browser. ':''}Alerts run while the market app is open.</small>
          {prefs.rules.map(r => <div className="row spread" key={r.id}><span>{describe(r)}{r.fired && ' · Triggered'}</span><button className="textbtn" onClick={() => update({rules:prefs.rules.filter(x => x.id!==r.id)})}>Remove</button></div>)}
        </section>}
        {!state.sample && visible('Briefing') && <div className="focus-brief">
          {watch.length>1 && <label>Briefing company<select value={news.symbol} onChange={e=>focusOn(e.target.value)}>{watch.map(s=>s && <option key={s.symbol}>{s.symbol}</option>)}</select></label>}
          <Briefing key={news.symbol} stock={news} state={state}/>
        </div>}
        {visible('Headlines') && <Headlines key={'news-'+news.symbol} symbol={news.symbol}/>}
        {visible('Earnings') && <WatchEvents ids={prefs.watch}/>}
        <section className="deskpanel"><h2>Explore</h2><div className="row spread wrap"><a href="#crypto">Crypto</a><a href="#stocks/accuracy">Forecast accuracy</a><a href="#news">All news</a></div></section>
      </div>
    </div>
  </div>;
}

export function financials(f?: Partial<Facts>): [string,string][] {
  const values: [string,number|null|undefined][] = [['Revenue · 4 quarters',f?.revenue],['Net income · 4 quarters',f?.net_income],['Noncurrent long-term debt',f?.noncurrent_debt]];
  return values.filter(([,v]) => v != null).map(([k,v]) => [k,big(v!/1e9)]);
}

function Column({ stock: s, remove }: { stock: Stock; remove: () => void }) {
  const [detail, set] = useState<Detail>(), [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    getStock(s.symbol).then(d => active && set(d)).catch(() => active && fail(true));
    return () => { active = false; };
  }, [s.symbol]);
  const facts = detail?.facts;
  const amounts = Object.fromEntries(financials(facts));
  const range = s['6m'];
  return <section className="deskpanel">
    <div className="row spread"><a href={'#stock-'+s.symbol}><b>{s.symbol}</b></a><button className="textbtn" onClick={remove}>Remove</button></div>
    <h2>{usd(s.price)}</h2>{s.price_at && <small>Last trade {new Date(s.price_at).toLocaleString()}</small>}<p>{s.price_source === 'weekly_close' ? 'Weekly close' : s.day == null ? 'No daily change' : pct(s.day)+' vs prior close'}</p>
    {s.line.length>1 && <Spark line={s.line} up={s.line[s.line.length-1]>=s.line[0]}/>}
    <dl>{Object.entries({
      '1-year weekly low': detail ? usd(detail.low) : null,
      '1-year weekly high': detail ? usd(detail.high) : null,
      'Weekly volatility': detail ? detail.swing+'%' : null,
      '6-month forecast range': s.wild ? 'Unavailable' : usd(range[0],true)+' – '+usd(range[2],true),
      ...(facts?.source || facts?.value != null || facts?.margin != null || facts?.pe != null ? {
      'Market cap': facts?.value != null ? big(facts.value) : null,
      'P/E': facts?.pe ?? (facts?.loss ? 'No profit' : null),
      'Revenue · 4 quarters': amounts['Revenue · 4 quarters'],
      'Net income · 4 quarters': amounts['Net income · 4 quarters'],
      'Profit margin': facts?.margin != null ? facts.margin+'%' : null,
      'Noncurrent long-term debt': amounts['Noncurrent long-term debt'],
      } : {}),
    }).map(([key,v]) => <div className="headline" key={key}><dt>{key}</dt><dd>{v ?? (facts || error ? '—' : '…')}</dd></div>)}</dl>
    {facts?.source && <a href={facts.source.url}>Filing · {facts.source.period}</a>}
    {error && <p>Could not load company data.</p>}
    <p><a href={deskLink(s.symbol)}>Research {s.symbol} ↗</a></p>
  </section>;
}
export function Compare({ stocks, state }: { stocks: Stock[]; state: State }) {
  const { prefs,update } = useDesk(), ids = prefs.compare;
  const add = (id:string) => update({ compare:toggle(ids,id) });
  return <div className="page"><a href="#stocks">← Stocks</a><h1>Compare stocks</h1>
    <p className="lead">Select up to four companies. Lines show weekly prices on separate scales. A dash means no data.</p>
    {!state.sample && !state.filings && <p className="dim">SEC financials are unavailable.{!state.public && ' Set SEC_CONTACT in .env and restart to include them.'}</p>}
    {ids.length < 4 && <div className="row wrap"><Picker id="" label="Add company" stocks={stocks.filter(s => !ids.includes(s.symbol))} pick={add}/>
      {prefs.watch.filter(id => !ids.includes(id) && stocks.some(s => s.symbol === id)).slice(0,4).map(id => <button className="btn line-btn" key={id} onClick={() => add(id)}>+ {id}</button>)}</div>}
    {ids.length>1 && !state.sample && <ResearchComparison key={ids.join(',')} symbols={ids} state={state}/>}
    <div className="comparisons">{ids.map(id => {
      const s = stocks.find(x => x.symbol===id);
      return s ? <Column stock={s} key={id} remove={() => add(id)}/> : <button className="textbtn" key={id} onClick={() => add(id)}>Remove unavailable {id}</button>;
    })}</div>
  </div>;
}
