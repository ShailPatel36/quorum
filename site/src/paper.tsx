// Practice trades in Alpaca's paper account. The server checks every limit, so nothing here has to be trusted.
import { useEffect, useState } from 'react';
import { getPaper, makePlan, paperDo, pct, sendPlan, usd, type Paper, type Plan, type Stock } from './data';
import { Change, Dialog, Line, Logo } from './ui';

export function Practice({ id }: { id: string }) {
  const [p, setP] = useState<Plan>(), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [bad, setBad] = useState('');
  const run = async (job: () => Promise<void>) => { setBusy(true); setBad(''); setNote(''); try { await job(); } catch (e) { setBad((e as Error).message); } setBusy(false); };
  const o = p?.order;
  return <div><div className="row wrap"><button type="button" className="btn line-btn" disabled={busy} onClick={() => run(async () => setP(await makePlan(id)))}>{p ? 'Make a new plan' : 'Plan a practice trade'}</button></div>
    {p && <>{o && <><Line a="Buy" b={`${o.qty} ${o.qty === 1 ? 'share' : 'shares'}`} /><Line a="Pay at most" b={`${usd(o.limit_price)} each, ${usd(p.cost!)} in total`} /><Line a="Sell to limit a loss at" b={usd(o.stop_price)} /><Line a="Sell for a gain at" b={usd(o.target_price)} /><Line a="Planned loss if it falls" b={usd(p.most_loss!)} /></>}
      {p.why.length > 0 && <><p>This trade can’t go ahead:</p><ul>{p.why.map(w => <li key={w}>{w}.</li>)}</ul></>}
      {p.note && <p className="small dim">{p.note}</p>}{o && <p className="small dim">A sudden drop can sell below the set price, so the real loss can be larger.</p>}
      {p.id != null && <button type="button" className="btn" disabled={busy} onClick={() => run(async () => { await sendPlan(p.id!); setP(undefined); setNote('Sent to your Alpaca paper account. See it in Portfolio.'); })}>Buy with paper money</button>}</>}
    <p role="status" className={bad ? 'problem' : 'note'}>{bad || note}</p></div>;
}

export function PaperAccount({ stocks }: { stocks: Stock[] }) {
  const [a, setA] = useState<Paper>(), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), [sell, setSell] = useState('');
  const run = async (job: () => Promise<Paper>) => { setBusy(true); setBad(''); try { setA(await job()); } catch (e) { setBad((e as Error).message); } setBusy(false); };
  useEffect(() => { run(getPaper); }, []);
  const name = (s: string) => stocks.find(x => x.symbol === s)?.name ?? s;
  return <section><h2>Alpaca paper account</h2>
    {a?.ready && <><Line a="Total" b={usd(a.account.equity)} /><Line a="Cash" b={usd(a.account.cash)} /><Line a="Today" b={<Change v={a.account.equity - a.account.day_start} text={pct((a.account.equity - a.account.day_start) / Math.max(1, a.account.day_start), 2)} />} /><Line a="Trades used today" b={`${a.used} of ${a.most}`} /><Line a="Market" b={a.open ? 'Open' : 'Closed'} />
      {a.positions.length > 0 && <ul className="list">{a.positions.map(p => <li key={p.symbol}><Logo id={p.symbol} name={name(p.symbol)} /><span><b>{name(p.symbol)}</b><small>{p.qty} shares, bought at {usd(p.paid)}</small></span><span className="end"><b>{usd(p.value)}</b><Change v={p.gain} text={`${p.gain < 0 ? '−' : '+'}${usd(Math.abs(p.gain))}`} /></span><button type="button" className="btn line-btn" disabled={busy} onClick={() => setSell(p.symbol)}>Sell<span className="sr"> {name(p.symbol)}</span></button></li>)}</ul>}
      {a.orders.length > 0 && <><h3 style={{ margin: '20px 0 10px' }}>Waiting orders</h3>{a.orders.map(o => <Line key={o.id} a={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty} of ${name(o.symbol)}`} b={o.value == null ? 'At a set price' : usd(o.value)} />)}</>}
      <div className="row wrap">{a.halted ? <><p>New buys are stopped. Orders that limit losses stay in place.</p><button type="button" className="btn" disabled={busy} onClick={() => run(() => paperDo('resume'))}>Allow buys again</button></> : <button type="button" className="btn line-btn" disabled={busy} onClick={() => run(() => paperDo('stop'))}>Stop all buying</button>}<button type="button" className="textbtn" disabled={busy} onClick={() => run(getPaper)}>Refresh</button></div></>}
    {!a && !bad && <p className="dim">Loading your paper account</p>}<p role="status" className={bad ? 'problem' : 'note'}>{bad}</p>
    <p className="small dim">Fake money at market prices. This is separate from the practice wallet above.</p>
    {sell && <Dialog title={`Sell all of ${name(sell)}?`} close={() => setSell('')}><p>This cancels its waiting orders, including its stop-loss, then sells every share at the market price.</p><button type="button" className="btn" onClick={() => { const s = sell; setSell(''); run(() => paperDo('sell/' + s)); }}>Sell with paper money</button></Dialog>}
  </section>;
}
