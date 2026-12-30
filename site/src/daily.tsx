import { deskLink, pages, preview } from './data';
import { useEffect, useRef, useState } from 'react';
import { COINS, big, coinsReady, pct, usd, type Facts, type State, type Stock } from './data';
import { Change, Picker } from './ui';

export function SearchShortcut({stocks}:{stocks:Pick<Stock,'symbol'|'name'>[]}) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const open = (e:KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      modal.current?.showModal();
    };
    window.addEventListener('keydown',open);
    return () => window.removeEventListener('keydown',open);
  },[]);
  return <><button className="quickfind" title="Find a stock (Ctrl or Cmd + K)" aria-label="Find a stock" onClick={()=>modal.current?.showModal()}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><kbd>Ctrl K</kbd></button>
    <dialog className="quickpanel" aria-label="Find a stock" ref={modal}>
      <Picker stocks={stocks} id="" pick={id=>{modal.current?.close();location.hash='stock-'+id;}} label="Jump to a stock"/>
      <button className="textbtn" onClick={()=>modal.current?.close()}>Close</button>
    </dialog></>;
}

export function Benchmarks({state}:{state:State}) {
  if(state.sample) return null;
  const btc=COINS.find(c=>c.id==='BTC');
  return <div className="benchmarks">{[['SPY','S&P 500 ETF'],['QQQ','Nasdaq-100 ETF'],['DIA','Dow 30 ETF'],['BTC','Bitcoin']].map(([id,name])=>{
    const item=id==='BTC' ? coinsReady(false) ? btc : undefined : state.benchmarks?.[id];
    return <div key={id} title={item && 'at' in item ? 'Last trade '+new Date(item.at).toLocaleString():name}>
      <small>{name} · {id}</small><div><b>{item ? usd(item.price) : '—'}</b>{item?.day != null && <Change v={item.day} text={pct(item.day,2)}/>}</div>
    </div>;
  })}</div>;
}

export function Heatmap({stocks}:{stocks:Stock[]}) {
  const [order,set]=useState('Active');
  const list=stocks.slice(0,100);
  if(order==='Biggest moves') list.sort((a,b)=>Math.abs(b.day!)-Math.abs(a.day!));
  return <section className="deskpanel"><div className="row spread"><h2>Market heatmap</h2>
    <select aria-label="Heatmap ranking" value={order} onChange={e=>set(e.target.value)}><option>Active</option><option>Biggest moves</option></select></div>
    <div className="heatmap">{list.slice(0,18).map(s=><a key={s.symbol} href={'#stock-'+s.symbol} title={s.name+' · '+usd(s.price)}
      style={{background:'color-mix(in srgb, var(--'+(s.day!>=0?'good':'bad')+') '+Math.min(40,8+Math.abs(s.day!)*700)+'%, var(--bg))'}}>
      <b>{s.symbol}</b><span>{pct(s.day!)}</span></a>)}</div>
    <small>Daily change among the 100 most traded. Select a company to inspect its chart.</small></section>;
}

type Brief = { generated:boolean; warning?:string; points:{source:number;claim:string;quote:string}[];hits:{title:string;url?:string;published:string}[] };
function sampleBrief(symbol:string,query:string):Brief{
  const terms=[...new Set(query.toLowerCase().match(/[a-z0-9]{4,}/g)??[])];
  const docs=preview?.news[symbol]?.items??[];
  const ranked=docs.map(doc=>{
    const text=(doc.title+' '+doc.text).toLowerCase();
    return {doc,score:terms.filter(word=>text.includes(word)).length};
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score);
  const hits=ranked.slice(0,5).map(row=>row.doc);
  return {generated:false,hits,points:hits.map((doc,i)=>({source:i+1,claim:doc.title,quote:doc.text}))};
}

export function DemoResearch({stocks,state,symbol}:{stocks:Stock[];state:State;symbol:string}){
  const stock=stocks.find(s=>s.symbol===symbol)??stocks[0];
  const [question,edit]=useState(''),[query,run]=useState('');
  const result=sampleBrief(stock.symbol,query);
  const docs=preview?.news[stock.symbol]?.items||[];
  const hits=query?result.hits:docs;
  return <div className="page narrow">
    <div className="row spread wrap"><h1>Research desk</h1><a href={'#stock-'+stock.symbol}>View {stock.symbol} ↗</a></div>
    <form className="card demo-search" onSubmit={e=>{e.preventDefault();run(question.trim())}}>
      <Picker stocks={stocks} id={stock.symbol} pick={id=>location.hash='research-'+id}/>
      <label>Search sample news and filings<input type="search" value={question} placeholder="Revenue, competition, demand" onChange={e=>{edit(e.target.value);if(!e.target.value)run('')}}/></label>
      <button className="btn">Search</button>
    </form>
    <p className="dim">This demo searches saved sample documents. Live sources and Gemini require the Python server.</p>
    <h2>{stock.name}</h2>
    {!hits.length && <p>No matching excerpts. Try another keyword.</p>}
    {hits.map((hit,i)=><article className="headline" key={i}><small>{hit.published?.slice(0,10)}</small><h3>{hit.title}</h3><p>{docs.find(d=>d===hit)?.text}</p></article>)}
  </div>
}

const questions = {
  'Market move':'What recent events are reported alongside share price changes? State whether a reason is directly reported. Separate facts from speculation.',
  'Earnings':'Summarize the latest earnings, revenue, profit and outlook with reporting periods.',
  'Risks':'What material business risks and growth opportunities are documented? Give both sides where supported.'
};
type Topic = keyof typeof questions;
export function Briefing({stock,state}:{stock:Stock;state:State}) {
  const [topic,choose]=useState<Topic>('Market move'), [report,set]=useState<Brief>(), [error,fail]=useState(''), [busy,wait]=useState(false);
  const pending=useRef<AbortController | null>(null);
  const id=stock.symbol;
  async function run(generate:boolean, question:Topic){
    pending.current?.abort();
    const ctrl=new AbortController();pending.current=ctrl;
    fail('');wait(true);
    if(!generate) set(undefined);
    const params={symbol:id,q:questions[question],kind:question==='Market move'||!state.filings?'news':'all'};
    try {
      if(pages){set(sampleBrief(id,params.q));return}
      const res=await fetch('/api/brief'+(generate?'':'?'+new URLSearchParams(params)),{signal:ctrl.signal,...(generate?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params)}:{})});
      if(!res.ok) throw Error();
      const data:Brief=await res.json();
      if(!ctrl.signal.aborted) set(data);
    }catch{if(!ctrl.signal.aborted)fail('Could not load sources. Try again.');}
    finally{if(!ctrl.signal.aborted)wait(false);}
  }
  useEffect(()=>{run(false,topic);return()=>pending.current?.abort();},[id,topic]);
  return <section className="deskpanel briefing">
    <div className="row spread"><h2>{id} briefing</h2><a href={deskLink(id)}>Research ↗</a></div>
    <div className="seg" style={{gridTemplateColumns:'repeat(3,1fr)'}}>{(Object.keys(questions) as Topic[]).map(q=><button key={q} aria-pressed={q===topic} onClick={()=>choose(q)}>{q}</button>)}</div>
    <p><b>{usd(stock.price)}</b> {stock.day != null && <Change v={stock.day} text={pct(stock.day,2)+' vs prior close'} />}</p>
    {busy && <p role="status">Checking sources…</p>}
    {error && <p>{error} <button className="textbtn" onClick={()=>run(false,topic)}>Retry</button></p>}
    {report && <>
      <small>{report.generated?'Gemini summary':'Source excerpts'} · Headlines alone cannot establish cause.</small>
      {report.points.slice(0,3).map((point,i)=>{
        const hit=report.hits[point.source-1];
        if(!hit)return null;
        return <div className="headline" key={i}><p>{point.claim}</p><details><summary>{hit.published?.slice(0,10)} · {hit.title}</summary>
        <p>{point.quote}</p>{hit.url && /^https?:\/\//.test(hit.url) && <a href={hit.url} target="_blank" rel="noopener noreferrer">Original source ↗</a>}</details></div>;
      })}
      {!report.points.length && <p>No matching evidence in these sources.</p>}
      {report.warning && <small>{report.warning}</small>}
      {!report.generated && !!report.hits.length && state.chat && !state.public && <><button disabled={busy} className="btn line-btn" onClick={()=>run(true,topic)}>Summarize with Gemini</button><small>Sends the question and public passages to Gemini. Uses your API quota.</small></>}
    </>}
  </section>;
}

export function Replay({rows}:{rows:[string,number,number][]}) {
  const [idx,set]=useState(rows.length-1);
  const all=rows.flatMap(r=>r.slice(1) as number[]), lo=Math.min(...all), hi=Math.max(...all);
  const x=(i:number)=>6+288*i/Math.max(1,rows.length-1);
  const points=(k:1|2)=>rows.map((r,i)=>x(i)+','+(94-88*(r[k]-lo)/(hi-lo||1))).join(' ');
  const row=rows[idx]??rows[rows.length-1];
  return <details className="replay"><summary>Predicted vs. actual</summary>
    <small>Historical simulation · Week of {row[0]}</small>
    <svg viewBox="0 0 300 100" role="img" aria-label="Past estimates dashed and actual prices solid">
      <polyline points={points(1)} fill="none" stroke="var(--dim)" strokeWidth="2" strokeDasharray="4 3"/>
      <polyline points={points(2)} fill="none" stroke="var(--up)" strokeWidth="2.5"/>
      <path d={'M'+x(idx)+' 0v100'} stroke="currentColor" opacity=".5"/>
    </svg>
    <input aria-label="Inspect historical forecast" type="range" min="0" max={rows.length-1} value={idx} onChange={e=>set(+e.target.value)}/>
    <small>Estimate {usd(row[1])} · Actual {usd(row[2])}</small>
  </details>;
}

export function FilingHistory({facts}:{facts:Partial<Facts>}) {
  const periods=facts.financial_history || [], activity=facts.activity || [];
  if(!periods.length && !activity.length)return null;
  return <section className="deskpanel filings">
    <h2>Company filings</h2>
    {!!periods.length && <details open>
      <summary>Quarterly results</summary>
      <div className="period"><b>Period end</b><b>Revenue</b><b>Net income</b></div>
      {periods.slice().reverse().map(q=><div className="period" key={q.period}>
        <a href={q.url} target="_blank" rel="noopener noreferrer">{q.period}</a>
        <span>{big(q.revenue/1e9)}</span><span className={q.income!=null && q.income<0?'bad':''}>{q.income==null?'—':big(q.income/1e9)}</span>
      </div>)}
      <small>Open a reporting period to inspect the SEC filing. Missing quarters are omitted.</small>
    </details>}
    {!!activity.length && <details><summary>Recent SEC reports and ownership filings</summary>
      {activity.map((item,i)=><a key={i} href={item.url} target="_blank" rel="noopener noreferrer" className="row spread">
        <span>{item.form==='4' || item.form==='4/A'?'Insider filing · ':''}{item.form}</span><span>{item.date} ↗</span>
      </a>)}
    </details>}
  </section>;
}

export function ResearchComparison({symbols,state}:{symbols:string[];state:State}) {
  const [q,edit]=useState('How did revenue, profit and demand change in the most recent reported quarter?');
  const [reports,set]=useState<Record<string,Brief|null>>({});
  const [busy,wait]=useState(false);
  const ctrl=useRef<AbortController|null>(null);
  useEffect(()=>()=>ctrl.current?.abort(),[]);
  async function compare(generate:boolean) {
    if(!q.trim()||busy)return;
    const controller=new AbortController();
    ctrl.current=controller;
    wait(true);set({});
    for(const symbol of symbols){
      if(controller.signal.aborted)break;
      const body={q:q.trim(),symbol,kind:state.filings?'all':'news'};
      try{
        if(pages){set(old=>({...old,[symbol]:sampleBrief(symbol,body.q)}));continue}
        const r=await fetch('/api/brief'+(generate?'':'?'+new URLSearchParams(body)),{
          signal:controller.signal,...(generate?{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{})
        });
        if(!r.ok)throw Error();
        const data:Brief=await r.json();
        set(old=>({...old,[symbol]:data}));
      }catch{if(!controller.signal.aborted)set(old=>({...old,[symbol]:null}));}
    }
    wait(false);
  }
  return <section className="card compare-research">
    <h2>Ask the same question about each company</h2>
    <textarea value={q} aria-label="Comparison question" maxLength={300} disabled={busy} onChange={e=>{edit(e.target.value);set({});}}/>
    <div className="row wrap">
      <button className="btn" disabled={busy||!q.trim()} onClick={()=>compare(false)}>Compare sources</button>
      {state.chat && !state.public && <button className="btn line-btn" disabled={busy||!q.trim()} onClick={()=>compare(true)}>Compare with Gemini</button>}
      {busy && <button className="textbtn" onClick={()=>ctrl.current?.abort()}>Stop</button>}
    </div>
    {state.chat && !state.public && <small>Gemini receives the question and public passages for each ticker. Uses up to {symbols.length} requests.</small>}
    {!!Object.keys(reports).length || busy ? <div className="comparisons" aria-live="polite">{symbols.map(id=>{
      const data=reports[id];
      return <div key={id}><h3>{id}</h3>
        {!data ? data===null?'Sources unavailable.':busy?'Checking sources…':'Stopped' : <>
          <small>{data.generated?'Gemini summary':'Local excerpts'}</small>
          {data.warning && <p>{data.warning}</p>}
          {!data.points.length && <p>No supporting passage found.</p>}
          {data.points.map((point,i)=>{
            const hit=data.hits[point.source-1];
            return hit && <details key={i}><summary>{point.claim}</summary><p>{point.quote}</p><small>{hit.published?.slice(0,10)} · {hit.title}</small>
              {hit.url && /^https?:\/\//.test(hit.url) && <a target="_blank" rel="noopener noreferrer" href={hit.url}>Original source ↗</a>}
            </details>;
          })}
        </>}
      </div>;
    })}</div> : null}
  </section>;
}
