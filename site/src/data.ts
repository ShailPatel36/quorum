// Everything the pages read. The app asks its own server; the online preview reads a saved sample.
export type Horizon = "1w" | "1m" | "3m" | "6m";
export type Forecast = [low: number, mid: number, high: number, up: number, score: number];
export type Stock = {
  symbol: string; name: string; price: number; day: number | null; base: number; line: number[]; sector: string | null;
  price_at?: string | null; price_source?: string; price_stale?: boolean;
  '1w': Forecast; '1m': Forecast; '3m': Forecast; '6m': Forecast; traded: number; wild?: boolean;
};
export type Reason = [text: string, source: string];
export type Facts = {
  activity?: {form:string; date:string; url:string}[];
  financial_history?: {period:string; revenue:number; income:number|null; url:string}[];
  revenue?: number | null; net_income?: number | null; noncurrent_debt?: number;
  sector: string; value: number | null; pe: number | null; loss: boolean; growth: number | null; margin: number | null; report: string;
  quarters: [name: string, made: number, expected: number | null][];
  source: { form: string; filed: string; period: string; shares_at: string | null; url: string };
  analysts: { buy: number; hold: number; sell: number; low?: number; average?: number; high?: number; month?: string; before?: [number, number, number]; before_month?: string };
  earnings: [quarter: string, made: number, expected: number][];
  bull: Reason[]; bear: Reason[];
};
type ErrorRecord = { replay?: [string,number,number][]; tests: number; median_error: number; within_5_pct: number };
export type Detail = { diagnostics?: Partial<Record<Horizon, { middle: [number,number]; drivers?:[string,number][]; record: ErrorRecord | null }>>; symbol: string; name: string; history: [string, number][]; low: number; high: number; swing: number; facts: Partial<Facts>; note?: string };
export type Story = { title: string; kind: string; text: string; published: string; url: string; tone: 'good' | 'bad' | null };
export type Claim = { claim: string; quote: string; leaning: 'good' | 'bad' | 'neutral'; title: string; kind: string; published: string; url: string };
export type Side = { points: { text: string; sources: { quote: string; title: string; published: string; url: string }[] }[]; dropped: number };
export type Verdict = { before: Record<'1m' | '6m', number>; after: Record<'1m' | '6m', number>; reason: string; sources: { side: 'bull' | 'bear'; text: string }[]; note: string };
export type Research = { ready: boolean; run: { id: number; at: string; status: 'ok' | 'thin'; searches: { query: string; looking_for: string }[]; claims: Claim[]; dropped: number; read: number; cases: { bull: Side; bear: Side } | null; verdict: Verdict | null; risk: Risk | null } | null };
export type Risk = { size: 'full' | 'half' | 'quarter' | 'stop'; reason: string; note: string };
export type Plan = { id: number | null; order: { qty: number; limit_price: number; stop_price: number; target_price: number } | null; why: string[]; note: string; cost?: number; most_loss?: number };
export type Paper = { ready: false } | { ready: true; halted: boolean; open: boolean; account: { equity: number; cash: number; day_start: number }; used: number; most: number;
  positions: { symbol: string; qty: number; value: number; gain: number; paid: number }[]; orders: { id: string; symbol: string; side: string; qty: number; value: number | null; status: string }[] };
export type Answered = { text: string; checked: string[]; symbol: string | null; order: { side: 'buy' | 'sell'; amount: number; unit: 'shares' | 'dollars' } | null };
export type Card = Partial<ErrorRecord> & { blend_test?:Record<string,{dates:number;selected:number;blend:number;wins:number}>; comparisons?:{flat:number;drift:number;model:number}; regimes?:Record<string,{dates:number;errors:number[]}>; wins?:number; calls?: number; direction_pct?: number | null; dates?: number; central_pct?: number; mean_error?: number; flat_error?: number; method: string; forecasts: number; inside_pct: number; used_gain_pct: number };
export type State = {
  filings?: boolean; data_source?: string; data_feed?: string; refresh_seconds?: number;
  sample: boolean; open?: boolean | null; quoted?: string | null; status: string; done: number; error: string; week: string | null; forecast: number; found: number;
  benchmarks?: Record<string,{price:number; day:number|null; at:string}>; cards: Record<Horizon, Card>;
  accounts?: boolean; chat?: boolean; paper?: boolean; public?: boolean;
  live?: Partial<Record<Horizon, { saved: number; due: number; median_error?: number | null; inside_pct: number | null }>>;
  judge?: Partial<Record<'1m' | '6m', { saved: number; due: number; gain_pct: number | null }>>;
};
export type Hit = { id: string; title: string; text: string; kind: string; published: string; keyword_rank: number | null; vector_rank: number | null };
type Preview = { state: State; stocks: Stock[]; stock: Record<string, Detail>; news: Record<string, { items: Story[]; note: string }>; search: Record<string, Hit[]> };

export const TRIES = ['competition', 'Item 1A', 'how much debt do they owe', 'is demand slowing'];
export const ASKS = ['What are the main risks?', 'Who are its competitors?', 'How much debt does it have?', 'Is demand slowing?'];
export const pages=typeof document!=='undefined' && document.documentElement.hasAttribute('data-pages');
export const deskLink=(id='')=>pages ? '#research'+(id?'-'+encodeURIComponent(id):'') : id?'/?symbol='+encodeURIComponent(id):'/';
export let preview: Preview | null = null;

async function ask<T>(path: string, method = 'GET', send?: unknown): Promise<T> {
  const r = await fetch('/api/' + path, send ? { method, body: JSON.stringify(send), headers: { 'Content-Type': 'application/json' } } : { method });
  const body = await r.json();
  if (!r.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'Something went wrong. Try again.');
  return body;
}

let connected = false;
export async function connect(): Promise<State> {
  if(pages){
    const response=await fetch('./preview.json');
    if(!response.ok)throw Error('Sample data unavailable. Please reload.');
    preview=await response.json() as Preview;
    return preview.state;
  }
  try {
    const s = await ask<State>('state');
    if (!s.cards) throw new Error();
    connected = true;
    return s;
  } catch {
    if (connected) throw new Error("Connection interrupted. Showing saved prices while Quorum reconnects.");
    const r = await fetch('./preview.json');
    if (!r.ok) throw new Error('Quorum is not answering. Check that it is still running, then reload.');
    preview = await r.json();
    return preview!.state;
  }
}
export const getStocks = async () => preview ? preview.stocks : ask<Stock[]>('stocks');
function recent<T>(load: (s: string, quick: boolean) => Promise<T>) {
  const cache = new Map<string, {until: number; result: Promise<T>}>();
  return (s: string, quick = false) => {
    const key = s + '/' + quick, entry = cache.get(key);
    if (entry && entry.until > Date.now()) return entry.result;
    const result = load(s, quick);
    cache.set(key, {until: Date.now() + 30000, result});
    if (cache.size > 80) cache.delete(cache.keys().next().value!);
    result.catch(() => { if (cache.get(key)?.result === result) cache.delete(key); });
    return result;
  };
}
export const getStock = recent(async (s, quick) => preview ? preview.stock[s] : ask<Detail>('stock/' + s + (quick ? '?history_only=true' : '')));
export const getNews = recent(async (s, quick) => preview ? preview.news[s] : ask<{ items: Story[]; note: string }>('news/' + s + (quick ? '?headlines=true' : '')));
export const getResearch = (s: string) => ask<Research>('research/' + s);
export const runResearch = (s: string) => ask<Research>('research/' + s, 'POST');
export const runJudge = (s: string) => ask<Research>('judge/' + s, 'POST');
export const runCases = (s: string) => ask<Research>('cases/' + s, 'POST');
export const runRisk = (s: string) => ask<Research>('risk/' + s, 'POST');
export const askAgent = (question: string, symbol = '') => ask<Answered>('ask', 'POST', { question, symbol });
export const makePlan = (s: string) => ask<Plan>('plan/' + s, 'POST');
export const getPaper = () => ask<Paper>('paper');
export const paperDo = (what: string) => ask<Paper>('paper/' + what, 'POST');
export const sendPlan = (id: number) => ask<{ status: string }>('paper/send/' + id, 'POST');
export async function search(symbol: string, q: string, mode: string): Promise<Hit[]> {
  if (preview) return preview.search[[symbol, q, mode].join('|')] ?? [];
  return (await ask<{ results: Hit[] }>('search?' + new URLSearchParams({ symbol, q, mode }))).results;
}

export type Coin = { id: string; name: string; short: string; price: number; color: string; day?: number | null };
// Round, made-up prices for the sample market. With real stocks they are replaced by live ones, or not shown at all.
export const COINS: Coin[] = [
  { id: 'BTC', name: 'Bitcoin', short: 'BTC', price: 50000, color: '#b86a10' },
  { id: 'ETH', name: 'Ethereum', short: 'ETH', price: 2500, color: '#5160c4' },
  { id: 'SOL', name: 'Solana', short: 'SOL', price: 100, color: '#7b3fa6' },
];

export let coinsLive = false;
export async function getCoins(sample: boolean) {
  if (sample) return;
  try {
    const got = await ask<Record<string, { price: number; day: number | null }>>('coins');
    COINS.forEach(c => { if (got[c.id]) { c.price = got[c.id].price; c.day = got[c.id].day; } });
    coinsLive = COINS.every(c => got[c.id]);
  } catch { coinsLive = false; }
}

/** False when only a made-up price is known, so real mode never trades on it. */
export const coinsReady = (sample: boolean) => sample || coinsLive;

/** Companies that fit what was typed: the exact ticker first, then tickers, then names. */
export function match<T extends Pick<Stock,"symbol"|"name">>(stocks: T[], text: string): T[] {
  const t = text.trim().toLowerCase();
  if (!t) return stocks;
  const place = (s: T) => { const id = s.symbol.toLowerCase(), n = s.name.toLowerCase(); return id === t ? 0 : n.startsWith(t) ? 1 : id.startsWith(t) ? 2 : n.includes(' ' + t) ? 3 : n.includes(t) ? 4 : 9; };
  return stocks.map(s => [place(s), s] as const).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

/** "10-K 2026-02-25, Item 1A Risk Factors" in plain words. */
export function sourceName(title: string) {
  const m = title.match(/^(10-K|10-Q|8-K) (\d{4}-\d\d-\d\d)(?:,\s*(?:Item\s*[\d.]+[A-C]?\s*)?([\s\S]*))?$/i);
  if (!m) return title;
  const part = m[3]?.replace(/\s+/g, ' ').trim(), name = part && part === part.toUpperCase() ? part[0] + part.slice(1).toLowerCase() : part;
  return `${{ '10-K': 'Yearly report', '10-Q': 'Quarterly report', '8-K': 'Announcement' }[m[1].toUpperCase()]}, ${longDay(m[2])}${name ? ': ' + name : ''}`;
}

/** `whole` drops the cents, except on cheap stocks where the cents are the price. */
export const usd = (n: number, round = false, whole = round && Math.abs(n) >= 10) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: whole ? 0 : 2, minimumFractionDigits: whole ? 0 : 2 });
/** Takes billions, and picks the unit that reads best. */
export const big = (b: number) => { const [n, u, d] = Math.abs(b) >= 1000 ? [b / 1000, 'T', 2] as const : Math.abs(b) >= 1 ? [b, 'B', 1] as const : [b * 1000, 'M', 0] as const; return '$' + n.toFixed(d) + u; };
export const longDay = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const month = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString('en-US', { month: 'long' });
export const pct = (n: number, d = 1) => { const v = Math.abs(n * 100).toFixed(d); return (Number(v) === 0 ? '' : n > 0 ? '+' : '−') + v + '%'; };
export const day = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const amount = (q: number) => q >= 1 && Number.isInteger(+q.toFixed(4)) ? q.toFixed(0) : q.toFixed(q < .01 ? 6 : 2);
