import { useEffect, useRef, useState } from 'react';
import { health, scenario, defaults, type Filters } from './analytics';
import { getStock, pct, usd, type Facts, type Stock } from './data';
import { Change } from './ui';

const presets: [string,Partial<Filters>][] = [
  ['Advancing today',{direction:'up'}],['Uptrend',{trend:'above',month:'5'}],
  ['Lower volatility',{swing:'3'}],['$50 or less',{max:'50'}],['Watchlist',{scope:'watch'}]
];
export function Screen({filters,set,reset,rows,total,sample}:{filters:Filters;set:(f:Filters)=>void;reset:()=>void;rows:Stock[];total:number;sample:boolean}) {
  const key='quorum-screen-'+(sample?'demo':'market');
  const [saved,save]=useState<Filters | null>(()=>{try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}});
  const [notice,say]=useState('');
  const [open,toggle]=useState(false);
  const fields:[keyof Filters,string,string][]=[['min','Min price ($)','0'],['max','Max price ($)','Any'],['month','Min 4-week return (%)','Any'],['swing','Max weekly volatility (%)','Any'],['turnover','Min weekly volume ($M)','Any']];
  const count=Object.values(filters).filter(Boolean).length;
  const change=(f:Filters)=>{set(f);say('')};
  const invalid=filters.min && filters.max && +filters.min>+filters.max;
  const store=()=>{
    try {localStorage.setItem(key,JSON.stringify(filters));save(filters);say('Filters saved on this device.')}
    catch {say('Could not save filters in this browser.')}
  };
  return <div className="screen">
    <div className="row spread wrap"><h2>Stock screener</h2><b aria-live="polite">{rows.length.toLocaleString()} of {total.toLocaleString()} companies</b></div>
    <div className="chipset">{presets.map(([name,patch])=>{
      const active=Object.entries(patch).every(([k,v])=>filters[k as keyof Filters]===v);
      return <button key={name} aria-pressed={active} onClick={()=>change({...filters,...(active?Object.fromEntries(Object.keys(patch).map(k=>[k,''])):patch)})}>{name}</button>
    })}
    <button aria-expanded={open} onClick={()=>toggle(!open)}>Filters{count?' ('+count+')':''} {open?'−':'+'}</button>
    <button onClick={()=>{reset();say('')}}>Reset all</button></div>
    {open && <div className="screen-fields">{fields.map(([k,name,placeholder])=>
      <label key={k}>{name}<input type="number" step="any" min={k==='month'?undefined:0} placeholder={placeholder} value={filters[k]} onChange={e=>change({...filters,[k]:e.target.value})}/></label>)}
      <label>Daily move<select value={filters.direction} onChange={e=>change({...filters,direction:e.target.value})}><option value="">Any</option><option value="up">Advancing</option><option value="down">Declining</option></select></label>
      <label>20-week average<select value={filters.trend} onChange={e=>change({...filters,trend:e.target.value})}><option value="">Any</option><option value="above">Price above</option><option value="below">Price below</option></select></label>
    </div>}
    {!open && count>0 && <small className="active-filters">{[filters.min && 'From $'+filters.min,filters.max && 'Up to $'+filters.max,filters.month && '4-week return at least '+filters.month+'%',filters.swing && 'Weekly volatility up to '+filters.swing+'%',filters.turnover && 'Weekly volume from $'+filters.turnover+'M',filters.direction && 'Daily move '+filters.direction,filters.trend && 'Price '+filters.trend+' 20-week average',filters.scope && 'Watchlist only'].filter(Boolean).join(' \u00b7 ')}</small>}
    {invalid && <p role="alert">Maximum price must be at least the minimum.</p>}
    {(open || count>0 || saved) && <div className="screen-meta">{open && <small>Trend and returns use weekly closes. Volatility measures the last 13 weekly returns. Volume is median weekly dollar volume over 13 weeks.</small>}
    <button className="textbtn" disabled={!count || !!invalid} onClick={store}>Save filters</button>
    {saved && <button className="textbtn" onClick={()=>{change({...defaults,...saved});toggle(true)}}>Load saved</button>}</div>}
    {notice && <small role="status">{notice}</small>}
    {open && <Fundamentals rows={rows} />}
  </div>;
}

export function Health({stock,facts}:{stock:Stock;facts?:Partial<Facts>}) {
  const {parts,count,score}=health(stock.line,facts);
  return <section className="deskpanel health">
    <div className="row spread wrap"><h2>Stock health</h2><small>{count} of 5 measures</small></div>
    <div className="health-body">
      <div className="score" style={{background:'conic-gradient(var(--up) '+(score??0)+'%, var(--line) 0)'}}>
        <div><b>{score??'—'}</b><small>{score==null?'Limited data':'out of 100'}</small></div>
      </div>
      <div>{parts.map(p=><div className="measure" key={p.name}><span>{p.name}</span>
        <div aria-hidden="true">{p.points!=null && <i style={{width:p.points+'%'}}/>}</div>
        <b>{p.points==null?'—':p.value!.toFixed(1)+(p.name==='P/E ratio'?'×':'%')}</b></div>)}</div>
    </div>
    <details><summary>How the score works</summary>
      <p>Quorum averages at least four available measures equally. Each scale runs from 0 to 100 points between the limits below and stops at either end. Missing measures and nonpositive P/E ratios are excluded.</p>
      {parts.map(p=><p key={p.name}>{p.name} · {p.range} · {p.points==null?'Unavailable':p.points+' points'}</p>)}
      <p>Weekly volatility is the standard deviation of 13 weekly returns. These thresholds are illustrative. They do not adjust for industry or predict future returns.</p>
    </details>
  </section>
}

export function Stress({rows,cash}:{rows:{id:string;value:number|undefined;coin?:unknown;label:string}[];cash:number}) {
  const [stocks,setStocks]=useState(-10),[crypto,setCrypto]=useState(-20);
  const result=scenario(rows,cash,stocks,crypto);
  if(!rows.length)return null;
  const slider=(name:string,n:number,set:(v:number)=>void)=><label><span>{name} <b>{pct(n/100,0)}</b></span>
    <input aria-label={name+' price change'} type="range" min="-50" max="50" value={n} onChange={e=>set(+e.target.value)}/></label>;
  return <section className="deskpanel stress"><div className="row spread wrap"><h2>Portfolio stress test</h2><button className="textbtn" onClick={()=>{setStocks(0);setCrypto(0)}}>Reset to current prices</button></div>
    {result ? <div className="stress-grid"><div>
      {rows.some(r=>!r.coin) && slider('Stocks',stocks,setStocks)}
      {rows.some(r=>r.coin) && slider('Crypto',crypto,setCrypto)}
      <small>Apply a hypothetical move to each asset class. Cash stays fixed. Your holdings stay unchanged.</small>
      {rows.some(r=>r.label==='Weekly close') && <small>Includes weekly closing prices.</small>}
    </div><div className="stress-value" aria-live="polite">
      <small>Simulated value</small><strong>{usd(result.total)}</strong>
      <Change v={result.change/(result.base||1)} text={(result.change>0?'+':'')+usd(result.change)+' · '+pct(result.change/(result.base||1),2)}/>
      <small>Current value {usd(result.base)}</small>
      {result.changes[0]?.change!==0 && <small>Largest impact · {result.changes[0].id} {usd(result.changes[0].change)}</small>}
    </div></div> : <p>Waiting for prices on all holdings to run a simulation.</p>}
  </section>
}

function Fundamentals({rows}:{rows:Stock[]}) {
  const [items,show]=useState<{stock:Stock;facts?:Partial<Facts>}[]>([]);
  const [pending,wait]=useState(false);
  const [pe,limit]=useState(''), [growth,target]=useState(''),[margin,profit]=useState('');
  const shortlist=rows.slice(0,10);
  const key=shortlist.map(s=>s.symbol).join(',');
  const run=useRef(0);
  useEffect(()=>{
    show([]);wait(false);
    return ()=>{run.current++};
  },[key]);
  async function load(){
    const id=++run.current;
    wait(true);show([]);
    for(const stock of shortlist){
      let facts:Partial<Facts>|undefined;
      try {facts=(await getStock(stock.symbol)).facts} catch { /* mark unavailable */ }
      if(run.current!==id)return;
      show(old=>[...old,{stock,facts}]);
    }
    wait(false);
  }
  const matches=items.filter(({facts:f})=>
    (!pe || (f?.pe!=null && f.pe>0 && f.pe<=+pe)) &&
    (!growth || (f?.growth!=null && f.growth>=+growth)) &&
    (!margin || (f?.margin!=null && f.margin>=+margin)));
  const number=(n?:number|null,suffix='%')=>n==null?'\u2014':n.toFixed(1)+suffix;
  return <div className="fund-check">
    <div className="row spread wrap"><h3>Financial filters</h3>
      <button className="btn" disabled={!rows.length || pending} onClick={load}>{pending?'Checking '+items.length+' of '+shortlist.length:items.length?'Refresh financials':'Check top '+shortlist.length}</button></div>
    <small>Checks only the first {shortlist.length} matches in the current sort order. Narrow the list above to change the companies. Missing values are excluded when a filter needs them.</small>
    <div className="screen-fields">
      <label>Max positive P/E<input type="number" min="0" placeholder="Any" value={pe} onChange={e=>limit(e.target.value)}/></label>
      <label>Min sales growth (%)<input type="number" placeholder="Any" value={growth} onChange={e=>target(e.target.value)}/></label>
      <label>Min profit margin (%)<input type="number" placeholder="Any" value={margin} onChange={e=>profit(e.target.value)}/></label>
    </div>
    {items.length>0 && <><small aria-live="polite">{matches.length} of {items.length} checked meet the filters</small>
      <div className="fund-row"><span>Stock</span><span>P/E</span><span>Growth</span><span>Margin</span><span>Health</span></div>
      {matches.map(({stock,facts})=><a key={stock.symbol} className="fund-row" href={'#stock-'+stock.symbol}>
        <b>{stock.symbol}</b><span>{number(facts?.pe,'')}</span><span>{number(facts?.growth)}</span><span>{number(facts?.margin)}</span><b>{health(stock.line,facts).score??'\u2014'}</b>
      </a>)}</>}
  </div>
}
