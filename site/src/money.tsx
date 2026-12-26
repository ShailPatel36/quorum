import { Briefing, ResearchComparison } from './daily';
import { exposures, activityCsv, activityRows, profitBreakdown } from './analytics';
import { useProfile } from './sync';
import { Stress } from './insights';
import { Backup, Income, Performance } from './workspace';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { amount, COINS, coinsReady, pct, usd, type State, type Horizon, type Stock } from './data';
import { PaperAccount } from './paper';
import { BankCard, Change, Dialog, Line, Logo, Seg } from './ui';
import { DEMO_BANK, DEMO_CARDS, link, move, moveCheck, reset, trade, tradeCheck, unlink, useWallet } from './wallet';

const TradeNotice = createContext<(message: string) => void>(() => {});

export function TradeNotifications({ children }: { children: ReactNode }) {
  const [receipt, setReceipt] = useState<{ message: string }>();
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(undefined), 5000);
    return () => clearTimeout(timer);
  }, [receipt]);
  return <TradeNotice.Provider value={message => setReceipt({ message })}>
    {children}
    <div role="status" aria-live="polite" aria-atomic="true">
      {receipt && <div className="trade-notice">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m7 12 3 3 7-7"/></svg>
        <span>{receipt.message}<small>Practice trade</small></span>
        <button type="button" aria-label="Dismiss confirmation" onClick={() => setReceipt(undefined)}>&times;</button>
      </div>}
    </div>
  </TradeNotice.Provider>;
}

export function Trade({ id, name, price, start = 'buy', qty: given, done }: { id: string; name: string; price: number; start?: 'buy' | 'sell'; qty?: number; done?: () => void }) {
  const w = useWallet(), have = w.owned[id]?.qty ?? 0, coin = COINS.some(c => c.id === id), unit = coin ? 'coins' : 'shares';
  const [side, setSide] = useState(start), [by, setBy] = useState<'money' | 'count'>(given ? 'count' : 'money');
  const [text, setText] = useState(given ? String(+given.toFixed(6)) : '25'), [review, setReview] = useState(false), [collapsed, setCollapsed] = useState(false), [bad, setBad] = useState('');
  const n = Number(text.replace(/[$,\s]/g, '')) || 0, qty = by === 'money' ? n / price : n, cost = qty * price;
  const problem = tradeCheck(side, id, qty, price), change = (v: string) => { setText(v); setBad(''); };
  const picks = side === 'sell' && have ? null : by === 'money' ? ['10', '25', '100', '500'] : coin ? ['0.01', '0.1', '1', '5'] : ['1', '5', '10', '20'];
  const words = `${amount(qty)} ${qty === 1 ? unit.slice(0, -1) : unit}`;
  const notify = useContext(TradeNotice);
  const place = () => {
    const error = trade(side, id, name, qty, price, `${words} at ${usd(price)}`);
    setReview(false);
    if (error) { setBad(error); return; }
    notify(`${side === 'buy' ? 'Bought' : 'Sold'} ${coin ? amount(qty) + ' ' + id : words + ' of ' + name} for ${usd(cost)}.`);
    if (done) done();
    else setCollapsed(true);
  };
  if (collapsed) return <button type="button" className="btn" onClick={() => {
    setText('25'); setBy('money'); setBad(''); setCollapsed(false);
  }}>Trade {id}</button>;
  return <form className="ticket" onSubmit={e => { e.preventDefault(); if (problem) setBad(problem); else setReview(true); }}>
    <Seg label="Buy or sell" value={side} set={v => { setSide(v); setBad(''); }} options={[['buy', 'Buy'], ['sell', 'Sell']]} />
    <div className="row spread"><label htmlFor={'amt-' + id}>{by === 'money' ? 'Amount in dollars' : `Number of ${unit}`}</label><button type="button" className="textbtn" onClick={() => { setBy(by === 'money' ? 'count' : 'money'); change(by === 'money' ? (coin ? '0.1' : '10') : '25'); }}>{by === 'money' ? `Use ${unit}` : 'Use dollars'}</button></div>
    <div className="amount">{by === 'money' && <span>$</span>}<input id={'amt-' + id} inputMode="decimal" autoComplete="off" value={text} onChange={e => change(e.target.value)} aria-describedby={'why-' + id} /></div>
    <div className="picks">{picks ? picks.map(p => <button type="button" key={p} aria-pressed={text === p} onClick={() => change(p)}>{by === 'money' ? '$' + p : p}</button>)
      : [.25, .5, 1].map(f => <button type="button" key={f} onClick={() => { setBy('count'); change(String(f === 1 ? have : +(have * f).toFixed(6))); }}>{f === 1 ? 'All' : f * 100 + '%'}</button>)}</div>
    <Line a={by === 'money' ? (coin ? 'You trade' : 'Shares') : 'Total'} b={by === 'money' ? amount(qty) : usd(cost)} /><Line a="Price" b={usd(price)} /><Line a={side === 'buy' ? 'Ready to use' : 'You own'} b={side === 'buy' ? usd(w.cash / 100) : amount(have)} />
    <p id={'why-' + id} role="status" className={bad ? 'problem' : 'note'}>{bad}{bad.includes('add money') && <> <a href="#funds">Add money</a></>}</p>
    <button className="btn">Review {side === 'buy' ? 'order' : 'sale'}</button><p className="small dim">Practice trade. No real order will be placed.</p>
    {review && <Dialog title={`${side === 'buy' ? 'Buy' : 'Sell'} ${name}?`} close={() => setReview(false)}><Line a={side === 'buy' ? 'You get' : 'You sell'} b={words} /><Line a="Price" b={usd(price)} /><Line a={side === 'buy' ? 'You pay' : 'You receive'} b={usd(cost)} /><Line a="Ready to use after" b={usd(w.cash / 100 + (side === 'buy' ? -cost : cost))} />{side === 'buy' && <Line a="Most you can lose" b={usd(cost)} />}<button type="button" className="btn" onClick={place}>{side === 'buy' ? 'Buy' : 'Sell'} with simulated cash</button></Dialog>}
  </form>;
}

function Move() {
  const w = useWallet(), [kind, setKind] = useState<'in' | 'out'>('in'), [text, setText] = useState('500'), [src, setSrc] = useState('debit');
  const [review, setReview] = useState(false), [note, setNote] = useState(''), [bad, setBad] = useState('');
  const n = Number(text.replace(/[$,\s]/g, '')) || 0, list = w.sources.filter(s => kind === 'in' || s.kind !== 'credit'), source = list.find(s => s.id === src) ?? list[0];
  const change = (f: () => void) => { f(); setBad(''); setNote(''); };
  const go = () => { const p = move(kind, n, source); setReview(false); if (p) setBad(p); else setNote(kind === 'in' ? `${usd(n)} added from ${source!.name}.` : `${usd(n)} sent to ${source!.name}.`); };
  return <form className="ticket" id="move" onSubmit={e => { e.preventDefault(); setNote(''); const p = moveCheck(kind, n, source); if (p) setBad(p); else setReview(true); }}>
    <Seg label="Add or withdraw" value={kind} set={v => change(() => setKind(v))} options={[['in', 'Add money'], ['out', 'Withdraw']]} />
    <label htmlFor="move-amt">Amount in dollars</label><div className="amount"><span>$</span><input id="move-amt" inputMode="decimal" autoComplete="off" value={text} onChange={e => change(() => setText(e.target.value))} /></div>
    <div className="picks">{['100', '500', '1000', '5000'].map(p => <button type="button" key={p} aria-pressed={text === p} onClick={() => change(() => setText(p))}>${Number(p).toLocaleString('en-US')}</button>)}</div>
    <fieldset><legend>{kind === 'in' ? 'Take it from' : 'Send it to'}</legend>{list.map(s => <label key={s.id} className="choice"><input type="radio" name="src" checked={source?.id === s.id} onChange={() => change(() => setSrc(s.id))} /><span>{s.name}<small>{s.number}</small></span></label>)}{!list.length && <p>Add a card or bank first.</p>}</fieldset>
    <p role="status" className={bad ? 'problem' : 'note'}>{bad || note}</p><button className="btn">Review</button>
    {review && source && <Dialog title={kind === 'in' ? 'Add simulated cash?' : 'Withdraw simulated cash?'} close={() => setReview(false)}><Line a={kind === 'in' ? 'From' : 'To'} b={source.name} /><Line a="Amount" b={usd(n)} /><Line a="Fee" b="$0.00" /><Line a="Ready to use after" b={usd(w.cash / 100 + (kind === 'in' ? n : -n))} /><button type="button" className="btn" onClick={go}>{kind === 'in' ? 'Add' : 'Withdraw'} {usd(n)}</button></Dialog>}
  </form>;
}

function LinkBank({ close }: { close: () => void }) {
  const [step, setStep] = useState(0), [on, setOn] = useState(['checking']);
  return <Dialog title={['Connect the demo bank', 'Choose accounts', 'Bank connected'][step]} close={close}>
    {step === 0 && <><p>This shows how linking a bank feels. The demo bank isn’t real, and the app never asks for a bank password.</p><Line a="We can see" b="Name and balance" /><Line a="We can’t see" b="Your password" /><button type="button" className="btn" onClick={() => setStep(1)}>Continue to Demo Bank</button></>}
    {step === 1 && <><fieldset>{DEMO_BANK.map(b => <label key={b.id} className="choice"><input type="checkbox" checked={on.includes(b.id)} onChange={() => setOn(on.includes(b.id) ? on.filter(x => x !== b.id) : [...on, b.id])} /><span>{b.name}<small>{usd(b.balance! / 100)}</small></span></label>)}</fieldset><button type="button" className="btn" disabled={!on.length} onClick={() => { link(DEMO_BANK.filter(b => on.includes(b.id))); setStep(2); }}>Connect</button></>}
    {step === 2 && <><p>You can now move simulated cash in and out of it.</p><button type="button" className="btn" onClick={close}>Done</button></>}
  </Dialog>;
}

function Activity({ transfers = false }: { transfers?: boolean }) {
  const w = useWallet(), [limit, setLimit] = useState(12);
  const [filters,setFilters]=useState({query:'',direction:'',from:'',to:''});
  const {query,direction,from,to}=filters;
  const change=(key:keyof typeof filters,value:string)=>{
    setFilters({...filters,[key]:value});
    setLimit(12);
  };
  const all=activityRows(w.log,transfers);
  if (!all.length) return null;
  const entries=activityRows(all,transfers,query,direction,from,to);
  const net=entries.reduce((sum,r)=>sum+r.amount,0);
  const invalid=!!(from && to && from>to);
  const download=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([activityCsv(entries)],{type:'text/csv;charset=utf-8'}));
    a.download=transfers?'quorum-transfers.csv':'quorum-trades.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  return <section className="activity">
    <div className="row spread wrap"><h2>{transfers?'Deposits and withdrawals':'Trade history'}</h2>
      <button className="textbtn" disabled={!entries.length} onClick={download}>Download CSV</button></div>
    <div className="activity-controls">
      <label>Search history<input type="search" placeholder={transfers?'Source or description':'Company or ticker'} value={query} onChange={e=>change('query',e.target.value)}/></label>
      <label>Activity<select value={direction} onChange={e=>change('direction',e.target.value)}>
        <option value="">All</option>
        {(transfers?['Added money','Withdrew money']:['Bought','Sold']).map(d=><option key={d}>{d}</option>)}
      </select></label>
      <label>From<input type="date" value={from} onChange={e=>change('from',e.target.value)}/></label>
      <label>Through<input type="date" value={to} onChange={e=>change('to',e.target.value)}/></label>
    </div>
    <div className="row spread wrap"><small role="status">{invalid?'Choose an end date on or after the start date.':entries.length?
      entries.length+' of '+all.length+' · Net cash change '+usd(net/100):'No matching activity.'}</small>
      {(query||direction||from||to) && <button className="textbtn" onClick={()=>{setFilters({query:'',direction:'',from:'',to:''});setLimit(12)}}>Clear filters</button>}</div>
    <ul className="list log">{entries.slice(0,limit).map((l,i)=><li key={l.at+i}>
      <span><b>{l.text}{l.symbol && ' · '+l.symbol}</b><small>{l.detail} · {new Date(l.at).toLocaleString()}</small>
        {l.realized!=null && <small>Realized P/L <Change v={l.realized} text={usd(l.realized/100)}/></small>}</span>
      <b className={'end '+(l.amount>0?'good':'')}>{l.amount>0?'+':'−'}{usd(Math.abs(l.amount)/100)}</b>
    </li>)}</ul>
    {entries.length>limit && <button className="textbtn" onClick={()=>setLimit(limit+12)}>Show more</button>}
  </section>;
}

function PortfolioInsights({stocks,state}:{stocks:Stock[];state:State}){
  const wallet=useWallet();
  const [period,choose]=useState<Horizon>('1m'),[target,setTarget]=useState('');
  const rows=exposures(stocks,wallet,period);
  if(!rows.length)return null;
  const focus=rows.find(r=>r.stock.symbol===target);
  const biggest=rows[0];
  const leaders=rows.slice(0,4).map(r=>r.stock.symbol);
  const base=rows.reduce((sum,r)=>sum+r.start,0);
  const middle=rows.reduce((sum,r)=>sum+r.middle,0);
  const model=state.cards[period]?.method==='model';
  return <section className="deskpanel exposure">
    <div className="row spread wrap"><h2>Portfolio insights</h2>
      <Seg label="Forecast period" value={period} set={choose} options={[['1w','1W'],['1m','1M'],['3m','3M'],['6m','6M']]}/></div>
    <p>{biggest.low<0 && <><b>{biggest.stock.symbol}</b> has the largest potential dollar decline at its lower estimate ({usd(biggest.low)}). </>}
      The combined midpoint change is <b>{usd(middle)}</b> on {usd(base)} of covered stocks.</p>
    <small>{rows.length} of {Object.keys(wallet.owned).length} holdings covered · {model?'Model estimates':'Unchanged price baseline'} · Current quantities at weekly closes {state.week}. Cash and crypto excluded.</small>
    <div className="exposure-grid"><b>Stock</b><b>Low</b><b>Midpoint</b><b>High</b></div>
    {rows.map(r=><div className="exposure-grid" key={r.stock.symbol}>
      <button className="textbtn" aria-pressed={focus===r} onClick={()=>setTarget(focus===r?'':r.stock.symbol)}>{r.stock.symbol}</button>
      {[r.low,r.middle,r.high].map((v,i)=><Change key={i} v={v} text={usd(v)}/>)}
    </div>)}
    <small>Each row shows the change in one holding at its own forecast prices. These ranges do not measure joint portfolio risk. <a href="#stocks/accuracy">Check forecast accuracy</a></small>
    <p>Select a stock above for sources and an optional AI briefing. Holdings and balances stay out of Gemini requests.</p>
    {focus && <Briefing key={focus.stock.symbol} stock={focus.stock} state={state}/>}
    {leaders.length>1 && <details className="security">
      <summary>Compare company research · {leaders.join(', ')}</summary>
      <p>Companies are ranked by the lower forecast change in dollars. Keep personal information out of the question.</p>
      <ResearchComparison key={leaders.join()} symbols={leaders} state={state}/>
    </details>}
  </section>
}

export function Portfolio({ stocks, state }: { stocks: Stock[]; state:State }) {
  const {paper,sample}=state;
  const w = useWallet();
  const rows = Object.entries(w.owned).map(([id, o]) => {
    const coin = COINS.find(x => x.id === id);
    const stock = coin ? undefined : stocks.find(s => s.symbol === id);
    const price = coin && coinsReady(sample) ? coin.price : stock?.price;
    const cost = o.cost / 100;
    const value = price == null ? undefined : price * o.qty;
    const gain = value == null ? undefined : value - cost;
    const label = stock?.price_source === 'weekly_close' ? 'Weekly close' : stock?.price_stale ? 'Last trade' : 'Current price';
    return { id, name: coin?.name ?? stock?.name ?? id, qty: o.qty, coin, price, cost, value, gain, label,
      href: coin ? '#crypto' : stock ? '#stock-' + id : '#stocks', time: stock?.price_at };
  }).sort((a,b) => (b.value ?? b.cost) - (a.value ?? a.cost));
  const held = rows.reduce((sum,r) => sum + (r.value ?? r.cost), 0);
  const total = held + w.cash / 100, gain = total - w.put / 100;
  const profile=useProfile();
  const {realized,open}=profitBreakdown(w,held);
  const estimated = rows.some(r => r.value == null);
  const delayed = rows.some(r=>r.label!=='Current price');
  return <div className="page">
    <div className="row spread wrap"><h1>Portfolio</h1><a className="btn" href="#funds">Money &middot; Add or withdraw</a></div>
    <p className="dim">Practice account &middot; {profile.data?profile.username+' · '+profile.status:'Saved in this browser'}{paper && ' · Alpaca paper account shown separately below'}</p>
    <div className="totals card"><div><p>{estimated ? 'Estimated total' : 'Portfolio value'}</p><strong className="huge">{usd(total)}</strong>
      <Change v={gain / Math.max(1, total)} text={(gain > 0 ? '+' : '') + usd(gain) + ' since you started'} /></div>
      <div><p>Available cash</p><b>{usd(w.cash / 100)}</b></div><div><p>Invested value</p><b>{usd(held)}</b></div>
    </div>
    {estimated && <p className="dim">Totals use purchase cost where prices are unavailable.</p>}
    {delayed && <p className="dim">Some holdings use older trades or weekly closes. See each holding for details.</p>}
    <section className="profit-breakdown" aria-label="Profit and loss">
      <div><small>Realized P/L</small><Change v={realized} text={usd(realized)}/><small>From completed sales</small></div>
      <div><small>{estimated||delayed?'Estimated open P/L':'Open P/L'}</small><Change v={open} text={usd(open)}/><small>On remaining holdings</small></div>
      <div><small>Net deposits</small><b>{usd(w.put/100)}</b><small>Includes starting cash</small></div>
    </section>
    <PortfolioInsights stocks={stocks} state={state}/>
    <Stress rows={rows} cash={w.cash/100}/>
    <div className="with-side holdings-layout"><div>
      <section><h2>Holdings</h2>
        {!rows.length && <p className="empty">No holdings yet. Explore <a href="#stocks">stocks</a> or <a href="#crypto">crypto</a> to practice trading.</p>}
        {rows.map(r => <article key={r.id} className="holding">
          <a className="row" href={r.href}><Logo id={r.id} size={42}/><span><b>{r.name}</b><small>{r.id} &middot; {r.coin ? 'Crypto' : 'Stock'}</small></span></a>
          <dl>
            <div><dt>Quantity</dt><dd>{amount(r.qty)} {r.coin ? r.id : r.qty === 1 ? 'share' : 'shares'}</dd></div>
            <div><dt>Avg. buy price</dt><dd>{usd(r.cost / r.qty)}</dd></div>
            <div><dt>{r.label}</dt><dd>{r.price == null ? 'Unavailable' : usd(r.price)}</dd></div>
            <div><dt>Total cost</dt><dd>{usd(r.cost)}</dd></div>
            <div><dt>Market value</dt><dd>{r.value == null ? 'Unavailable' : usd(r.value)}</dd></div>
            <div><dt>Open profit / loss</dt><dd>{r.gain == null ? 'Unavailable' : <span className={r.gain >= .005 ? 'good' : r.gain <= -.005 ? 'bad' : ''}>
              {(r.gain >= .005 ? '+' : '') + usd(Math.abs(r.gain) < .005 ? 0 : r.gain)} {r.cost > 0 && '(' + pct(r.gain / r.cost, 2) + ')'}
            </span>}</dd></div>
          </dl>
          {r.time && <small>Trade price as of {new Date(r.time).toLocaleString()}</small>}
        </article>)}
      </section>
      <Income/>
      <Activity />
      <Backup/>
    </div><aside><Performance /></aside></div>
    {paper && <PaperAccount stocks={stocks} />}
  </div>;
}

export function Funds() {
  const w = useWallet(), [open, setOpen] = useState<'' | 'bank' | 'card'>(''), [sure, setSure] = useState(false);
  const missing = DEMO_CARDS.filter(c => !w.sources.some(s => s.id === c.id));
  return <div className="page">
    <div className="row spread wrap"><h1>Money</h1><a href="#money">View portfolio &rarr;</a></div>
    <p className="lead">Add or withdraw simulated cash. Demo cards and bank accounts never move real money.</p>
    <div className="funds-layout"><div><Move /></div><div>
    <div className="card"><p>Available cash</p><strong className="huge">{usd(w.cash / 100)}</strong></div>
    <section><h2>Cards and bank</h2><div className="cards">{w.sources.map(s => <div key={s.id}><BankCard s={s} /><button type="button" className="textbtn" onClick={() => unlink(s.id)}>Remove<span className="sr"> {s.name}</span></button></div>)}</div>
      <div className="row wrap">{!w.sources.some(s => s.kind === 'bank') && <button type="button" className="btn line-btn" onClick={() => setOpen('bank')}>Connect demo bank</button>}{missing.length > 0 && <button type="button" className="btn line-btn" onClick={() => setOpen('card')}>Add a demo card</button>}</div>
      <p className="small dim">These are Stripe’s public test numbers. There is no box for a real card on purpose.</p></section>
    <Activity transfers />
    <section><h2>Reset practice account</h2>
      {sure ? <p>Clear everything and go back to $1,000? <button type="button" className="textbtn" onClick={() => { reset(); setSure(false); }}>Yes, start over</button> <button type="button" className="textbtn" onClick={() => setSure(false)}>Keep it</button></p> : <button type="button" className="textbtn" onClick={() => setSure(true)}>Start over</button>}</section>
  </div></div>
    {open === 'bank' && <LinkBank close={() => setOpen('')} />}
    {open === 'card' && <Dialog title="Pick a demo card" close={() => setOpen('')}><div className="cards pick">{missing.map(c => <BankCard key={c.id} s={c} pick={() => { link([c]); setOpen(''); }} />)}</div></Dialog>}
  </div>;
}
