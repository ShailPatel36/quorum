import { useEffect, useState } from 'react';
import { big, longDay, match, pages, sourceName } from './data';
import { Logo, Picker } from './ui';
import { Live } from './Live';

type Listing = {
  symbol:string; name:string; chart:string; group:string; sales:number;
  growth:number|null; profit:number|null; margin:number|null;
  source:{filed:string; url:string; period:string; form:string};
  reports:[string,string,string][];
};
type Directory = {companies:Listing[]; read:string; error?:boolean};
const featured=['NVDA','AAPL','MSFT','TSLA','AMZN','META','GOOGL','AMD','NFLX','JPM','AVGO','COST'];
const watchKey='quorum-public-watch-v1';

export function useDirectory(){
  const [data,set]=useState<Directory>({companies:[],read:''});
  useEffect(()=>{
    if(!pages)return;
    const ctrl=new AbortController();
    fetch('./companies.json',{signal:ctrl.signal}).then(async r=>{
      if(!r.ok)throw Error();
      const json=await r.json();
      if(!json.companies?.length)throw Error();
      if(!ctrl.signal.aborted)set(json);
    }).catch(()=>{if(!ctrl.signal.aborted)set({companies:[],read:'',error:true})});
    return ()=>ctrl.abort();
  },[]);
  return data;
}

export function PublicMarket({directory,at,dark}:{directory:Directory;at:string;dark:boolean}){
  const {companies,read,error}=directory;
  const [query,search]=useState(''),[group,filter]=useState(''),[limit,more]=useState(24);
  const [watch,save]=useState<string[]>(()=>{
    try{const ids=JSON.parse(localStorage.getItem(watchKey)||'[]');return Array.isArray(ids)?ids:[]}catch{return []}
  });
  const [failed,warn]=useState(false);
  function star(id:string){
    const ids=watch.includes(id)?watch.filter(x=>x!==id):[id,...watch];
    save(ids);
    try{localStorage.setItem(watchKey,JSON.stringify(ids))}catch{warn(true)}
  }
  const byId=(id:string)=>companies.find(c=>c.symbol===id);
  const resolve=(ids:string[])=>ids.map(byId).filter((c):c is Listing=>!!c);
  const popular=resolve(featured), saved=resolve(watch);
  const research=at.startsWith('research');
  const pick=(id:string)=>{location.hash=(research?'research-':'stock-')+id};
  const picker=<Picker id="" stocks={companies} pick={pick} label="Find a stock"/>;
  const toggle=(c:Listing)=><button className="textbtn star-real" aria-pressed={watch.includes(c.symbol)}
    aria-label={'Watch '+c.symbol} onClick={()=>star(c.symbol)}>{watch.includes(c.symbol)?'★':'☆'}</button>;
  const list=(items:Listing[])=><ul className="real-list">{items.map(c=><li key={c.symbol}>
    <a href={'#stock-'+c.symbol}><Logo id={c.symbol} size={40}/><span><b>{c.symbol}</b><small>{c.name}</small></span></a>
    <span className="end"><b>{big(c.sales)}</b><small>Sales · 4 quarters</small></span>{toggle(c)}
  </li>)}</ul>;
  if(error)return <div className="page"><p>Company data unavailable. <a href="./">Reload</a></p></div>;
  if(!companies.length)return <div className="page" role="status">Loading US companies…</div>;
  const c=byId(at.slice(research?9:6).toUpperCase())??(at==='research'?popular[0]:undefined);
  const summary=<small className="dim">SEC snapshot from {longDay(read)} · {companies.length} companies</small>;
  const chartLink=(item:Listing)=>'https://www.tradingview.com/symbols/'+item.chart.replace(':','-')+'/';
  let body;
  if(at==='research-hybrid'||at.startsWith('research-hybrid-')){
    body=<ReportSearch companies={companies} initial={at.slice('research-hybrid-'.length)}/>;
  }else if(at==='stocks'){
    const ordered=[...popular,...companies.filter(x=>!featured.includes(x.symbol))];
    const results=match(ordered.filter(x=>!group||x.group===group),query);
    body=<><h1>Stocks</h1><div className="real-search">
      <label>Company or ticker<input type="search" placeholder="Search NVIDIA, AAPL, Tesla…" value={query} onChange={e=>{search(e.target.value);more(24)}}/></label>
      <label>Industry<select value={group} onChange={e=>{filter(e.target.value);more(24)}}><option value="">All industries</option>
        {[...new Set(companies.map(x=>x.group))].sort().map(g=><option key={g}>{g}</option>)}</select></label>
    </div><p role="status">{results.length} matches · Open a company for prices and charts.</p>
    {list(results.slice(0,limit))}{results.length>limit && <button className="btn" onClick={()=>more(limit+24)}>Show more</button>}</>;
  }else if(at==='news'||at==='crypto'){
    body=at==='news'?<><h1>Market news</h1>{picker}<Live dark={dark} kind="timeline" tall={680} label="Stock market news" set={{feedMode:'market',market:'stock',displayMode:'regular'}}/></>:
      <><h1>Crypto</h1><Live dark={dark} kind="advanced-chart" tall={560} label="Crypto chart" set={{symbol:'COINBASE:BTCUSD',allow_symbol_change:true,interval:'D',range:'12M'}}/></>;
  }else if(research||at.startsWith('stock-')){
    if(!c)return <div className="page"><h1>Company unavailable</h1>{picker}<a href="#stocks">All stocks</a></div>;
    body=<><div className="row spread wrap"><div>{research && <h2>Research desk</h2>}<h1>{c.name}</h1><b>{c.symbol} · {c.group}</b> {toggle(c)}</div>{picker}</div>
      <div className="row wrap"><a className="btn" href={(research?'#stock-':'#research-')+c.symbol}>{research?'Stock chart':'Research filings'}</a>
        <a className="btn line-btn" href={'#research-hybrid-'+c.symbol}>Hybrid search</a>
        <a href={chartLink(c)} target="_blank" rel="noreferrer">Open {c.symbol} on TradingView ↗</a></div>
      {!research && <Live kind="advanced-chart" tall={innerWidth<760?420:500} dark={dark} label={c.symbol+' chart'} href={chartLink(c)}
        set={{symbol:c.chart,interval:'D',range:'12M',style:'3',hide_side_toolbar:true,allow_symbol_change:false,save_image:false,timezone:'America/New_York'}}/>}
      <div className="profit-breakdown">{[['Sales · 4 quarters',big(c.sales)],['Profit · 4 quarters',c.profit==null?'—':big(c.profit)],['Quarterly sales growth · YoY',c.growth==null?'—':c.growth.toFixed(1)+'%']].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
      <p>Through {longDay(c.source.period)} · <a href={c.source.url} target="_blank" rel="noreferrer">{c.source.form} filed {longDay(c.source.filed)} ↗</a></p>
      <h2>SEC filings</h2><div className="row wrap">{c.reports.map(([form,when,url])=><a className="tune" key={url} href={url} target="_blank" rel="noreferrer">{form} · {when} ↗</a>)}</div>
      <h2>Company news</h2><Live kind="timeline" dark={dark} tall={460} label={c.symbol+' news'} href={chartLink(c)} set={{feedMode:'symbol',symbol:c.chart,displayMode:'regular'}}/></>;
  }else{
    const selected=saved.length?saved:popular;
    body=<><div className="row spread wrap"><div>{summary}<h1>Dashboard</h1></div><a className="btn" href="#research-hybrid">Hybrid search</a>{picker}</div>
      <div className="row wrap">{popular.slice(0,7).map(x=><a key={x.symbol} className="tune" href={'#stock-'+x.symbol}>{x.symbol}</a>)}</div>
      <div className="deskgrid">
        <section><h2>Market overview</h2><Live kind="market-overview" dark={dark} tall={525} label="Market prices" set={{dateRange:'1M',showChart:true,showSymbolLogo:true,tabs:[{title:saved.length?'Watchlist':'Stocks',symbols:selected.slice(0,10).map(x=>({s:x.chart,d:x.symbol}))},{title:'Funds',symbols:[{s:'AMEX:SPY'},{s:'NASDAQ:QQQ'},{s:'AMEX:DIA'}]}]}}/></section>
        <section className="deskpanel"><div className="row spread wrap"><h2>Watchlist</h2><a href="#stocks">All stocks ↗</a></div>
          {!saved.length && <p>Star a company to follow it on this device.</p>}{list(selected.slice(0,7))}</section>
      </div>
      {saved.length>7 && <section><h2>More on your watchlist</h2>{list(saved.slice(7))}</section>}
      <p><a href="./markets.html">Explore the company map ↗</a></p></>;
  }
  return <div className="page dashboard real">{failed && <p role="alert">Watchlist changes will last until reload.</p>}{body}
    {at!=='dashboard' && summary}</div>;
}

type Catalog = {asks:string[];companies:string[]};
type Ranking = [number,number|null,number|null][];
type Reports = {hits:{title:string;text:string;url:string;published:string}[];
  asked:Record<'keyword'|'vector'|'hybrid',Ranking>[]};

function ReportSearch({companies,initial}:{companies:Listing[];initial:string}){
  const [index,setIndex]=useState<Catalog>(), [reports,setReports]=useState<Reports>();
  const [id,select]=useState(initial), [question,ask]=useState(0);
  const [mode,choose]=useState<'hybrid'|'keyword'|'vector'>('hybrid');
  const [failed,fail]=useState(false);
  useEffect(()=>{
    const ctrl=new AbortController();
    async function load(){
      fail(false);setReports(undefined);
      const get=async (file:string)=>{
        const response=await fetch('./search/'+file+'.json',{signal:ctrl.signal});
        if(!response.ok)throw Error();
        return response.json();
      };
      const catalog:Catalog=index??await get('index');
      if(ctrl.signal.aborted)return;
      if(!index){setIndex(catalog);return}
      if(!id){select(catalog.companies[0]);return}
      if(!catalog.companies.includes(id))return;
      const result=await get(id);
      if(!ctrl.signal.aborted)setReports(result);
    }
    load().catch(()=>{if(!ctrl.signal.aborted)fail(true)});
    return ()=>ctrl.abort();
  },[id,index]);
  const rows=reports?.asked[question]?.[mode];
  return <>
    <h1>Hybrid search</h1>
    <p>Explore ranked passages from SEC filings. Hybrid search combines keyword and semantic matches.</p>
    <p className="dim">Saved results for {index?.companies.length??'…'} companies and {index?.asks.length??'…'} questions. Custom questions require the local server.</p>
    {index && <div className="real-search">
      <label>Company<select value={id} onChange={e=>{setReports(undefined);select(e.target.value)}}>
        {!index.companies.includes(id) && <option value={id} disabled>Choose a company</option>}
        {index.companies.map(symbol=><option key={symbol} value={symbol}>{symbol} · {companies.find(c=>c.symbol===symbol)?.name}</option>)}
      </select></label>
      <label>Question<select value={question} onChange={e=>ask(Number(e.target.value))}>
        {index.asks.map((q,i)=><option key={q} value={i}>{q}</option>)}
      </select></label>
    </div>}
    <div className="row wrap">{(['hybrid','keyword','vector'] as const).map(m=><button key={m} className={mode===m?'btn':'btn line-btn'} aria-pressed={mode===m} onClick={()=>choose(m)}>{{hybrid:'Hybrid',keyword:'Keyword',vector:'Semantic'}[m]}</button>)}</div>
    {failed?<p role="alert">Reports could not load. <button className="textbtn" onClick={()=>location.reload()}>Reload</button></p>:
      index && id && !index.companies.includes(id)?<p>No saved search for {id}. Choose another company above.</p>:
      !rows?<p role="status">Loading reports…</p>:!rows.length?<p>No matches for this question.</p>:
      rows.slice(0,5).map(([n,words,meaning],i)=>{
        const hit=reports!.hits[n];
        return <section className="deskpanel" key={n}>
          <small>{id} · Result {i+1} · {hit.published} {mode==='hybrid' && ' · Keyword rank '+(words??'—')+' · Semantic rank '+(meaning??'—')}</small>
          <h2><a href={hit.url} target="_blank" rel="noreferrer">{sourceName(hit.title)} ↗</a></h2>
          <p>{hit.text}</p>
        </section>
      })}
  </>;
}
