import { AccountPanel, Recovery } from './account';
import { dirty, refreshProfile, useProfile } from './sync';
import { useEffect, useRef, useState } from 'react';
import { pct, usd, type Card, type Stock, type State } from './data';
import { Change, Picker } from './ui';
import { Briefing } from './daily';
import './lab.css';

type Result={path:[string,number,number][];drawdown:number;trades:number;invested:number;costs:number;strategy:number;hold:number};

export function Lab({stock,sample}:{stock:Stock;sample:boolean}){
  const [rule,method]=useState('average'),[span,period]=useState('52'),[capital,balance]=useState('1000'),[fee,cost]=useState('10');
  const [result,set]=useState<Result>(),[error,fail]=useState(''),[busy,wait]=useState(false),[index,inspect]=useState(-1);
  const [query,submit]=useState('');
  useEffect(()=>{
    if(!query)return;
    const ctrl=new AbortController();
    wait(true);fail('');set(undefined);inspect(-1);
    fetch('/api/backtest/'+encodeURIComponent(stock.symbol)+'?'+query,{signal:ctrl.signal})
      .then(async r=>{const data=await r.json();if(!r.ok)throw Error(typeof data.detail==='string'?data.detail:'Check the inputs.');return data})
      .then(data=>{if(!ctrl.signal.aborted)set(data)})
      .catch(e=>{if(!ctrl.signal.aborted){fail(e.message);submit('')}})
      .finally(()=>{if(!ctrl.signal.aborted)wait(false)});
    return ()=>ctrl.abort();
  },[query,stock.symbol]);
  const path=result?.path??[], values=path.flatMap(p=>p.slice(1) as number[]);
  const lo=Math.min(...values),hi=Math.max(...values);
  const x=(i:number)=>8+584*i/(path.length-1);
  const y=(v:number)=>hi===lo?91:169-154*(v-lo)/(hi-lo);
  const at=index<0?path.length-1:index, point=path[at];
  const params=new URLSearchParams({rule,span,capital,fee_bps:fee}).toString();
  return <details className="research-tool lab">
    <summary>Strategy backtest <small>Compare with buy and hold</small></summary>
    <p>Test a hypothetical investment in {stock.symbol} using {sample?'sample':'historical'} weekly prices. The strategy holds cash whenever the signal is off.</p>
    <form className="lab-fields" onSubmit={e=>{e.preventDefault();submit(params)}}>
      <label>Buy signal<select value={rule} onChange={e=>method(e.target.value)}><option value="average">Above 20-week average</option><option value="momentum">Positive 13-week return</option></select></label>
      <label>Period<select value={span} onChange={e=>period(e.target.value)}>{[26,52,104,260].map(n=><option key={n} value={n}>{n} weeks</option>)}</select></label>
      <label>Starting cash ($)<input type="number" required min="1" max="10000000" step="0.01" value={capital} onChange={e=>balance(e.target.value)}/></label>
      <label>Fee per trade (bps)<input type="number" required min="0" max="200" value={fee} onChange={e=>cost(e.target.value)}/></label>
      <button className="btn" disabled={busy || (!!result && params===query)}>{busy?'Running…':'Run backtest'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && params===query && <div className="lab-results">
      <div className="lab-numbers">{[['Strategy',pct(result.strategy,2)],['Buy and hold',pct(result.hold,2)],['Max drawdown',pct(result.drawdown,2)],['Fees',usd(result.costs)]].map(([name,value])=><div key={name}><small>{name}</small><b>{value}</b></div>)}</div>
      <svg viewBox="0 0 600 185" role="img" aria-label="Strategy value and dashed buy-and-hold value by week">
        <path d={'M8 '+y(path[0][1])+' H592'} stroke="var(--line)"/>
        {([2,1] as const).map(k=><polyline key={k} points={path.map((p,i)=>x(i)+','+y(p[k])).join(' ')} stroke={k===1?'var(--up)':'var(--ink)'} strokeDasharray={k===2?'6 4':undefined} fill="none" strokeWidth="2.5" />)}
        <path d={'M'+x(at)+' 4v177'} stroke="var(--dim)"/>
        <circle cx={x(at)} cy={y(point[1])} r="4" fill="var(--up)"/>
      </svg>
      <input type="range" aria-label="Inspect backtest week" min="0" max={path.length-1} value={at} onChange={e=>inspect(+e.target.value)}/>
      <div className="row spread wrap"><b>{point[0]}</b><span>Strategy {usd(point[1])}</span><span>Hold {usd(point[2])}</span></div>
      <p>{path[0][0]} to {path.at(-1)![0]} · {result.trades} trades · Invested {result.invested} of {span} weeks</p>
    </div>}
    <small>Signals execute one weekly close later. Both paths include entry fees and mark open positions at the final close. 10 basis points equals 0.10%. Uses provider-adjusted prices. No separate dividend cash flows, taxes, interest or slippage. Today's listed stocks introduce survivorship bias. Past performance cannot predict future results.</small>
  </details>
}

export function Scorecard({card}:{card:Card}){
  const c=card.comparisons;
  if(!c)return null;
  const rows:[string,number[]][]=[['All dates',[c.flat,c.drift,c.model]]];
  for(const [key,label] of [['rising','Rising'],['falling','Falling']]){
    const r=card.regimes?.[key];if(r)rows.push([label+' ('+r.dates+')',r.errors]);
  }
  return <details className="research-tool"><summary>Compare models</summary>
    <p>The model beat both alternatives on {card.wins} of {card.dates} completed test dates.</p>
    <div className="test-grid"><span>Market</span><span>Flat</span><span>Trend</span><span>Model</span></div>
    {rows.map(([name,errors])=><div className="test-grid" key={name}><span>{name}</span>{errors.map((v,i)=><b key={i} className={v===Math.min(...errors)?'good':''}>{usd(v)}</b>)}</div>)}
    <small>Mean absolute miss per $100, weighting dates equally. Flat keeps the close. Trend uses shared drift scaled by volatility. Rising and falling use the median 13-week price change known at the start of each test. Lower is better.</small>
    {card.blend_test && <>
      <h3>Would a smaller forecast move help?</h3>
      <p>We tested a price halfway between the model estimate and the starting close. Compare its average miss per $100 with the method Quorum selected at each date.</p>
      <div className="test-grid"><span>Dates</span><span>Selected</span><span>Blend</span><span>Blend wins</span></div>
      {Object.entries(card.blend_test).map(([key,r])=><div key={key} className="test-grid"><span>{key==='all'?'Full test':'Last '+r.dates}</span><b>{usd(r.selected)}</b><b>{usd(r.blend)}</b><span>{r.wins}/{r.dates}</span></div>)}
      <small>Experimental only. Longer forecast periods can overlap, so consecutive results may be related.</small>
    </>}
  </details>
}

type Note={id:string;symbol:string;price:number;note:string;created:number};
type Notebook={username:string;entries:Note[]};
async function account(path:string,method='GET',body?:object,user=''){
  const response=await fetch('/api/account/'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Quorum':'journal','X-Quorum-User':user},body:body?JSON.stringify(body):undefined});
  if(response.status===401 && method==='GET')return null;
  const data=await response.json();
  if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'Check the fields and try again.');
  return data;
}
export function Journal({stocks,symbol}:{stocks:Stock[];symbol:string}){
  const profile=useProfile();
  const owner=useRef<string|undefined>(undefined);
  const [book,set]=useState<Notebook|null>(),[register,mode]=useState(false),[busy,wait]=useState(false),[error,fail]=useState('');
  const [id,pick]=useState(symbol),[note,write]=useState(''),[remove,confirm]=useState('');
  const stock=stocks.find(s=>s.symbol===id);
  async function run(action?:()=>Promise<void>){
    wait(true);fail('');
    try {await action?.();const next=await account('journal');if(next?.username!==owner.current)write('');owner.current=next?.username;set(document.hidden?undefined:next)}
    catch(e){fail((e as Error).message)}
    finally{wait(false)}
  }
  useEffect(()=>{run();const hide=()=>{if(document.hidden){set(undefined);confirm('')}else run()};document.addEventListener('visibilitychange',hide);return()=>document.removeEventListener('visibilitychange',hide)},[]);
  return <div className="page notebook"><h1>Research journal</h1>
    <p className="dim">Your account saves journal entries on this server. Sign in to choose whether to sync your practice portfolio and watchlists.</p>
    {error && <p role="alert">{error} <button className="textbtn" onClick={()=>run()}>Reload</button></p>}
    {book===undefined ? <p role="status">{busy?'Opening journal…':'Journal unavailable.'}</p> : !book ?
      <><form className="card login" onSubmit={e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget));run(async()=>{await account(register?'register':'login','POST',data);mode(false);await refreshProfile(true,true)})}}>
        <h2>{register?'Create a journal account':'Sign in'}</h2>
        <label>Username<input name="username" required autoComplete="username" pattern="[A-Za-z0-9_\-]{3,32}" minLength={3} maxLength={32}/></label>
        <small>3–32 letters, numbers, underscores or hyphens.</small>
        <label>Password<input name="password" type="password" required autoComplete={register?'new-password':'current-password'} minLength={12} maxLength={128}/></label>
        <small>12–128 characters. Sessions expire after 12 hours.</small>
        <button disabled={busy} className="btn">{register?'Create account':'Sign in'}</button>
        <button className="textbtn" type="button" onClick={()=>{mode(!register);fail('')}}>{register?'Back to sign in':'Create account'}</button>
      </form><Recovery/></> :
      <><div className="row spread"><b>{book.username}</b><button className="textbtn" disabled={busy||dirty()} onClick={()=>run(async()=>{await account('session','DELETE');set(null);write('');await refreshProfile(true,true)})}>Sign out</button></div>
      {profile.username===book.username && <AccountPanel/>}
      <div className="card entry"><Picker id={id} stocks={stocks} label="Company" pick={pick}/>
        {stock && <p>{stock.symbol} · {usd(stock.price)} {stock.price_source==='weekly_close'?'weekly close':'snapshot'}</p>}
        <label>Investment thesis<textarea rows={4} maxLength={1500} value={note} placeholder="What do you expect, and what would change your mind?" onChange={e=>write(e.target.value)}/></label>
        <button disabled={!stock || !note.trim() || busy} className="btn" onClick={()=>run(async()=>{await account('journal','PUT',{symbol:id,price:stock!.price,note},book.username);write('')})}>Save entry</button>
      </div><h2>Latest entries</h2>
      {!book.entries.length && <p>No entries yet. Save a thesis to follow the price change.</p>}
      {book.entries.map(n=>{
        const s=stocks.find(x=>x.symbol===n.symbol),move=s?s.price/n.price-1:null;
        return <article className="deskpanel" key={n.id}><div className="row spread wrap"><a href={'#stock-'+n.symbol}>{n.symbol}</a><small>{new Date(n.created).toLocaleString()}</small></div>
          <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{n.note}</p>
          <p>At entry {usd(n.price)} · {move==null?'Price unavailable':<Change v={move} text={pct(move,2)+' price change'}/>}</p>
          {remove===n.id?<div className="row"><button className="textbtn" disabled={busy} onClick={()=>run(async()=>{await account('journal/'+n.id,'DELETE');confirm('')})}>Delete permanently</button><button className="textbtn" onClick={()=>confirm('')}>Cancel</button></div>:<button className="textbtn" onClick={()=>confirm(n.id)}>Delete</button>}
        </article>})}<small>Latest 200 entries. Price changes exclude dividends and may reflect stock splits.</small></>}
  </div>
}

export function Morning({stocks,ids,state,gain}:{stocks:Stock[];ids:string[];state:State;gain:number}){
  const [open,show]=useState(false),[focus,pick]=useState('');
  const list=ids.map(id=>stocks.find(s=>s.symbol===id)).filter((s):s is Stock=>!!s)
    .sort((a,b)=>Math.abs(b.day??0)-Math.abs(a.day??0));
  const current=list.find(s=>s.symbol===focus)??list[0];
  const moving=list.filter(s=>s.day!=null);
  return <section className="morning"><div className="row spread wrap"><div><small>{new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})}</small><h2>Morning briefing</h2></div>
    <button className="btn line-btn" aria-expanded={open} onClick={()=>show(!open)}>{open?'Close briefing':'Read briefing'}</button></div>
    <p>{moving.length?moving.filter(s=>s.day!>0).length+' of '+moving.length+' followed stocks advanced vs. prior close. ':''}Practice profit / loss since inception {usd(gain)}.</p>
    {open && (current ? <><p>Holdings and watchlist ranked by absolute daily change. Select a company for sources.</p>
      <div className="chipset">{list.map(s=><button key={s.symbol} aria-pressed={s.symbol===current.symbol} onClick={()=>pick(s.symbol)}>{s.symbol} {s.day==null?'—':pct(s.day)}</button>)}</div>
      <Briefing key={current.symbol} stock={current} state={state}/></> : <p>Star a company on the dashboard or add a stock to your practice portfolio to personalize your briefing.</p>)}
  </section>
}
