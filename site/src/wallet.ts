// Practice money, optionally synced to the account. No payment service is contacted and no card can be typed in.
import { useSyncExternalStore } from 'react';

export type Source = { id: string; kind: 'debit' | 'credit' | 'bank'; name: string; number: string; fails?: string; balance?: number };
export type Entry = { at: string; text: string; detail: string; amount: number; symbol?: string; qty?: number; price?: number; realized?: number };
export type Wallet = { cash: number; put: number; owned: Record<string, { qty: number; cost: number }>; sources: Source[]; log: Entry[] };

// Stripe's published test numbers. They belong to nobody.
export const DEMO_CARDS: Source[] = [
  { id: 'debit', kind: 'debit', name: 'Demo debit', number: '4000 0566 5566 5556' },
  { id: 'credit', kind: 'credit', name: 'Demo credit', number: '4242 4242 4242 4242' },
  { id: 'low', kind: 'debit', name: 'Debit with no money', number: '4000 0000 0000 9995', fails: 'This demo card has no money on it. Pick another one.' },
  { id: 'no', kind: 'credit', name: 'Card that is declined', number: '4000 0000 0000 0002', fails: 'The demo bank declined this card. Pick another one.' },
];
export const DEMO_BANK: Source[] = [
  { id: 'checking', kind: 'bank', name: 'Demo Bank checking', number: '0000 1001', balance: 1_000_000 },
  { id: 'savings', kind: 'bank', name: 'Demo Bank savings', number: '0000 2002', balance: 2_500_000 },
];
export const MOST_PER_ORDER = 5000, MOST_PER_MOVE = 10000;

const KEY = 'quorum-wallet-2';
export const fresh = (): Wallet => ({ cash: 100_000, put: 100_000, owned: {}, sources: DEMO_CARDS.slice(0, 2),
  log: [{ at: new Date().toISOString(), text: 'Added money', detail: 'Welcome money', amount: 100_000 }] });
let state = load();
let accountMode=false;
export type PortableWallet=Omit<Wallet,'sources'>;
export function portable(w:Wallet):PortableWallet {
  return {cash:w.cash,put:w.put,owned:w.owned,log:w.log};
}
export function switchWallet(data?:PortableWallet) {
  accountMode=!!data;
  state=data?{...data,sources:DEMO_CARDS.slice(0,2)}:load();
  listeners.forEach(f=>f());
}
const listeners = new Set<() => void>();

function load(): Wallet {
  try { const w = JSON.parse(localStorage.getItem(KEY) || ''); if (Number.isInteger(w.cash) && w.owned && w.log && w.sources) return w; } catch { /* first visit, or storage is off */ }
  return fresh();
}
// A practice trade in another tab should also update this tab's holdings.
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (accountMode) return;
  if (event.key !== KEY && event.key !== null) return;
  state = load();
  listeners.forEach(f => f());
});
function save(next: Wallet) {
  state = next;
  if(!accountMode) try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* still works until the page closes */ }
  listeners.forEach(f => f());
}
export const useWallet = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => state);
export const wallet = () => state;
export const reset = () => save(fresh());

const cents = (dollars: number) => Math.round(dollars * 100);
const entry = (text: string, detail: string, amount: number): Entry => ({ at: new Date().toISOString(), text, detail, amount });

/** Each of these returns a problem to show, or an empty string when it worked. */
export function link(items: Source[]) {
  save({ ...state, sources: [...state.sources, ...items.filter(i => !state.sources.some(s => s.id === i.id))] });
}
export const unlink = (id: string) => save({ ...state, sources: state.sources.filter(s => s.id !== id) });

export function moveCheck(kind: 'in' | 'out', dollars: number, source?: Source): string {
  const c = cents(dollars);
  if (!source) return 'Pick a card or bank account first.';
  if (!(c >= 100)) return 'Enter at least $1.';
  if (c > cents(MOST_PER_MOVE)) return `The most you can move at once is $${MOST_PER_MOVE.toLocaleString('en-US')}.`;
  if (kind === 'out' && c > state.cash) return 'That is more than you have ready to use.';
  if (kind === 'out' && source.kind === 'credit') return 'Money can only go out to a debit card or bank account.';
  if (kind === 'in' && source.balance != null && c > source.balance) return 'The demo bank account does not have that much.';
  return '';
}
export function move(kind: 'in' | 'out', dollars: number, source?: Source): string {
  const problem = moveCheck(kind, dollars, source) || source!.fails || '';
  if (problem) return problem;
  const c = cents(dollars) * (kind === 'in' ? 1 : -1);
  save({ ...state, cash: state.cash + c, put: state.put + c,
    sources: state.sources.map(s => s.id === source!.id && s.balance != null ? { ...s, balance: s.balance - c } : s),
    log: [entry(kind === 'in' ? 'Added money' : 'Withdrew money', source!.name, c), ...state.log] });
  return '';
}
export function tradeCheck(side: 'buy' | 'sell', id: string, qty: number, price: number): string {
  const c = cents(qty * price), have = state.owned[id]?.qty ?? 0;
  if (!(qty > 0) || c < 100) return 'Enter at least $1.';
  if (side === 'sell') return qty > have + 1e-9 ? (have ? 'That is more than you own.' : 'You don’t own any yet.') : '';
  if (c > cents(MOST_PER_ORDER)) return `The limit for one order is $${MOST_PER_ORDER.toLocaleString('en-US')}.`;
  return c > state.cash ? 'You need to add money first.' : '';
}
export function trade(side: 'buy' | 'sell', id: string, name: string, qty: number, price: number, words: string): string {
  const problem = tradeCheck(side, id, qty, price);
  if (problem) return problem;
  const c = cents(qty * price), old = state.owned[id] ?? { qty: 0, cost: 0 }, owned = { ...state.owned };
  if (side === 'buy') owned[id] = { qty: old.qty + qty, cost: old.cost + c };
  else {
    const left = old.qty - qty;
    if (left * price < .01) delete owned[id];
    else owned[id] = { qty: left, cost: Math.round(old.cost * left / old.qty) };
  }
  const amount = side === 'buy' ? -c : c;
  const realized = side === 'sell' ? c - (old.cost - (owned[id]?.cost ?? 0)) : undefined;
  const record = entry(`${side === 'buy' ? 'Bought' : 'Sold'} ${name}`, words, amount);
  save({ ...state, owned, cash: state.cash + amount,
    log: [{ ...record, symbol: id, qty, price, realized }, ...state.log] });
  return '';
}
