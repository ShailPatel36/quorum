import { useState } from 'react';
import { amount, COINS, coinsReady, day, pct, usd, type Stock } from './data';
import { PaperAccount } from './paper';
import { BankCard, Change, Dialog, Line, Logo, Seg } from './ui';
import { DEMO_BANK, DEMO_CARDS, link, move, moveCheck, reset, trade, tradeCheck, unlink, useWallet } from './wallet';

export function Trade({ id, name, price, start = 'buy', qty: given, done }: { id: string; name: string; price: number; start?: 'buy' | 'sell'; qty?: number; done?: () => void }) {
  const w = useWallet(), have = w.owned[id]?.qty ?? 0, coin = COINS.some(c => c.id === id), unit = coin ? 'coins' : 'shares';
  const [side, setSide] = useState(start), [by, setBy] = useState<'money' | 'count'>(given ? 'count' : 'money');
  const [text, setText] = useState(given ? String(+given.toFixed(6)) : '25'), [review, setReview] = useState(false), [note, setNote] = useState(''), [bad, setBad] = useState('');
  const n = Number(text.replace(/[$,\s]/g, '')) || 0, qty = by === 'money' ? n / price : n, cost = qty * price;
  const problem = tradeCheck(side, id, qty, price), change = (v: string) => { setText(v); setBad(''); setNote(''); };
  const picks = side === 'sell' && have ? null : by === 'money' ? ['10', '25', '100', '500'] : coin ? ['0.01', '0.1', '1', '5'] : ['1', '5', '10', '20'];
  const words = `${amount(qty)} ${qty === 1 ? unit.slice(0, -1) : unit}`;
  const place = () => { const p = trade(side, id, name, qty, price, `${words} at ${usd(price)}`); setReview(false); if (p) setBad(p); else { setNote(`${side === 'buy' ? 'Bought' : 'Sold'} ${words} of ${name.replace(/\.$/, '')}.`); done?.(); } };
  return <form className="ticket" onSubmit={e => { e.preventDefault(); setNote(''); if (problem) setBad(problem); else setReview(true); }}>
    <Seg label="Buy or sell" value={side} set={v => { setSide(v); setBad(''); setNote(''); }} options={[['buy', 'Buy'], ['sell', 'Sell']]} />
    <div className="row spread"><label htmlFor={'amt-' + id}>{by === 'money' ? 'Amount in dollars' : `Number of ${unit}`}</label><button type="button" className="textbtn" onClick={() => { setBy(by === 'money' ? 'count' : 'money'); change(by === 'money' ? (coin ? '0.1' : '10') : '25'); }}>{by === 'money' ? `Use ${unit}` : 'Use dollars'}</button></div>
    <div className="amount">{by === 'money' && <span>$</span>}<input id={'amt-' + id} inputMode="decimal" autoComplete="off" value={text} onChange={e => change(e.target.value)} aria-describedby={'why-' + id} /></div>
    <div className="picks">{picks ? picks.map(p => <button type="button" key={p} aria-pressed={text === p} onClick={() => change(p)}>{by === 'money' ? '$' + p : p}</button>)
      : [.25, .5, 1].map(f => <button type="button" key={f} onClick={() => { setBy('count'); change(String(f === 1 ? have : +(have * f).toFixed(6))); }}>{f === 1 ? 'All' : f * 100 + '%'}</button>)}</div>
    <Line a={by === 'money' ? (coin ? 'You trade' : 'Shares') : 'Total'} b={by === 'money' ? amount(qty) : usd(cost)} /><Line a="Price" b={usd(price)} /><Line a={side === 'buy' ? 'Ready to use' : 'You own'} b={side === 'buy' ? usd(w.cash / 100) : amount(have)} />
    <p id={'why-' + id} role="status" className={bad ? 'problem' : 'note'}>{bad || note}{bad.includes('add money') && <> <a href="#money">Add money</a></>}</p>
    <button className="btn">Review {side === 'buy' ? 'order' : 'sale'}</button><p className="small dim">Pretend money. Nothing real is bought or sold.</p>
    {review && <Dialog title={`${side === 'buy' ? 'Buy' : 'Sell'} ${name}?`} close={() => setReview(false)}><Line a={side === 'buy' ? 'You get' : 'You sell'} b={words} /><Line a="Price" b={usd(price)} /><Line a={side === 'buy' ? 'You pay' : 'You receive'} b={usd(cost)} /><Line a="Ready to use after" b={usd(w.cash / 100 + (side === 'buy' ? -cost : cost))} />{side === 'buy' && <Line a="Most you can lose" b={usd(cost)} />}<button type="button" className="btn" onClick={place}>{side === 'buy' ? 'Buy' : 'Sell'} with pretend money</button></Dialog>}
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
    {review && source && <Dialog title={kind === 'in' ? 'Add pretend money?' : 'Withdraw pretend money?'} close={() => setReview(false)}><Line a={kind === 'in' ? 'From' : 'To'} b={source.name} /><Line a="Amount" b={usd(n)} /><Line a="Fee" b="$0.00" /><Line a="Ready to use after" b={usd(w.cash / 100 + (kind === 'in' ? n : -n))} /><button type="button" className="btn" onClick={go}>{kind === 'in' ? 'Add' : 'Withdraw'} {usd(n)}</button></Dialog>}
  </form>;
}

function LinkBank({ close }: { close: () => void }) {
  const [step, setStep] = useState(0), [on, setOn] = useState(['checking']);
  return <Dialog title={['Connect the demo bank', 'Choose accounts', 'Bank connected'][step]} close={close}>
    {step === 0 && <><p>This shows how linking a bank feels. The demo bank isn’t real, and the app never asks for a bank password.</p><Line a="We can see" b="Name and balance" /><Line a="We can’t see" b="Your password" /><button type="button" className="btn" onClick={() => setStep(1)}>Continue to Demo Bank</button></>}
    {step === 1 && <><fieldset>{DEMO_BANK.map(b => <label key={b.id} className="choice"><input type="checkbox" checked={on.includes(b.id)} onChange={() => setOn(on.includes(b.id) ? on.filter(x => x !== b.id) : [...on, b.id])} /><span>{b.name}<small>{usd(b.balance! / 100)}</small></span></label>)}</fieldset><button type="button" className="btn" disabled={!on.length} onClick={() => { link(DEMO_BANK.filter(b => on.includes(b.id))); setStep(2); }}>Connect</button></>}
    {step === 2 && <><p>You can now move pretend money in and out of it.</p><button type="button" className="btn" onClick={close}>Done</button></>}
  </Dialog>;
}

export function Money({ stocks, paper, sample }: { stocks: Stock[]; paper?: boolean; sample: boolean }) {
  const w = useWallet(), [open, setOpen] = useState<'' | 'bank' | 'card'>(''), [sure, setSure] = useState(false);
  const rows = Object.entries(w.owned).map(([id, o]) => { const s = stocks.find(x => x.symbol === id), c = COINS.find(x => x.id === id), live = s?.price ?? (coinsReady(sample) ? c?.price : undefined), price = live ?? o.cost / 100 / o.qty; return { id, live: live != null, name: s?.name ?? c?.name ?? id, href: s ? '#stock-' + id : c ? '#crypto' : '#stocks', qty: o.qty, value: o.qty * price, gain: o.qty * price - o.cost / 100, cost: o.cost / 100 }; }).sort((a, b) => b.value - a.value);
  const held = rows.reduce((a, r) => a + r.value, 0), total = held + w.cash / 100, gain = total - w.put / 100, missing = DEMO_CARDS.filter(c => !w.sources.some(s => s.id === c.id));
  return <div className="page with-side"><div>
    <h1>My money</h1><p className="lead">Pretend money, kept in this browser.{paper && ' Your Alpaca paper account is separate and listed further down.'}</p>
    <div className="wallet"><p>Total</p><strong className="huge">{usd(total)}</strong><Change v={gain / Math.max(1, total)} text={Math.abs(gain) < .005 ? 'No gain or loss yet' : `${gain > 0 ? '+' : '−'}${usd(Math.abs(gain))} since you started`} />
      <div className="split" aria-hidden="true">{w.cash > 0 && <i style={{ flexGrow: w.cash / 100 }} />}{held > 0 && <i style={{ flexGrow: held, background: '#6e9bff' }} />}</div><div className="keys"><div><p>Ready to use</p><b>{usd(w.cash / 100)}</b></div><div><p>Invested</p><b>{usd(held)}</b></div></div></div>
    <button type="button" className="btn jump" onClick={() => document.getElementById('move')?.scrollIntoView()}>Add or withdraw</button>
    <section><h2>What you own</h2>{rows.length ? <ul className="list">{rows.map(r => <li key={r.id}><Logo id={r.id} name={r.name} /><a href={r.href}><b>{r.name}</b><small>{amount(r.qty)} {COINS.some(c => c.id === r.id) ? 'coins' : 'shares'}</small></a><span className="end"><b>{usd(r.value)}</b>{r.live ? <Change v={r.gain / r.cost} text={`${pct(r.gain / r.cost)}`} /> : <small>What you paid. No price now.</small>}</span></li>)}</ul> : <p className="empty">Nothing yet. <a href="#stocks">Find a stock</a> and buy a little with pretend money.</p>}</section>
    {paper && <PaperAccount stocks={stocks} />}
    <section><h2>Cards and bank</h2><div className="cards">{w.sources.map(s => <div key={s.id}><BankCard s={s} /><button type="button" className="textbtn" onClick={() => unlink(s.id)}>Remove<span className="sr"> {s.name}</span></button></div>)}</div>
      <div className="row wrap">{!w.sources.some(s => s.kind === 'bank') && <button type="button" className="btn line-btn" onClick={() => setOpen('bank')}>Connect demo bank</button>}{missing.length > 0 && <button type="button" className="btn line-btn" onClick={() => setOpen('card')}>Add a demo card</button>}</div>
      <p className="small dim">These are Stripe’s public test numbers. There is no box for a real card on purpose.</p></section>
    <section><h2>Money in and out</h2><ul className="list log">{w.log.slice(0, 12).map((l, i) => <li key={l.at + i}><span><b>{l.text}</b><small>{l.detail}, {day(l.at)}</small></span><b className={'end ' + (l.amount > 0 ? 'good' : '')}>{l.amount > 0 ? '+' : '−'}{usd(Math.abs(l.amount) / 100)}</b></li>)}</ul>
      {sure ? <p>Clear everything and go back to $1,000? <button type="button" className="textbtn" onClick={() => { reset(); setSure(false); }}>Yes, start over</button> <button type="button" className="textbtn" onClick={() => setSure(false)}>Keep it</button></p> : <button type="button" className="textbtn" onClick={() => setSure(true)}>Start over</button>}</section>
  </div><aside><Move /></aside>
    {open === 'bank' && <LinkBank close={() => setOpen('')} />}
    {open === 'card' && <Dialog title="Pick a demo card" close={() => setOpen('')}><div className="cards pick">{missing.map(c => <BankCard key={c.id} s={c} pick={() => { link([c]); setOpen(''); }} />)}</div></Dialog>}
  </div>;
}
