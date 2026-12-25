// The built-in helper. It answers only from data already in the app, so it cannot make things up.
// With a Gemini key the server's chatbot answers instead, and this one steps in when Gemini can't.
import { askAgent, day, getNews, getStock, pct, usd, type State, type Stock } from './data';

export type Reply = { text: string; checked: string[]; note?: string; stock?: Stock; order?: { stock: Stock; side: 'buy' | 'sell'; qty: number } };
const WORDS: [RegExp, string][] = [
  [/p\/?e|price to earnings/, 'Price to earnings compares the share price with a year of profit per share. At 30, you pay $30 for each $1 of yearly profit. Higher usually means people expect growth.'],
  [/margin/, 'Profit margin is how much of each dollar of sales the company keeps after costs.'],
  [/bull|bear/, 'A bull expects the price to rise. A bear expects it to fall. Each stock page shows the best case for both.'],
  [/analyst/, 'Analysts study companies for banks and research firms. They rate each stock buy, hold or sell. They rarely say sell, so treat their view as one opinion.'],
  [/range/, 'The range is where the price should land about 8 times out of 10. It is wide because prices are hard to predict.'],
  [/withdraw|deposit|add money|bank|card/, 'Open Money. You can add or withdraw simulated cash with a demo card or the demo bank. No real payment happens.'],
];

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '');
export function find(q: string, stocks: Stock[]): Stock | undefined {
  const t = plain(q), words = t.split(/[^a-z0-9]+/);
  return stocks.find(s => words.includes(s.symbol.toLowerCase())) ?? stocks.find(s => t.includes(plain(s.name)))
    ?? stocks.find(s => words.includes(plain(s.name).split(' ')[0]) && plain(s.name).split(' ')[0].length > 3);
}

export async function reply(q: string, stocks: Stock[], state: State, last?: Stock): Promise<Reply> {
  if (!state.chat) return answer(q, stocks, state, last);
  try {
    const r = await askAgent(q, last?.symbol), stock = stocks.find(s => s.symbol === r.symbol);
    return { text: r.text, checked: r.checked, stock, order: r.order && stock ? { stock, side: r.order.side, qty: r.order.unit === 'dollars' ? r.order.amount / stock.price : r.order.amount } : undefined };
  } catch (e) {
    const r = await answer(q, stocks, state, last);
    return { ...r, note: `${(e as Error).message.replace(/\.$/, '')}. The built-in helper answered instead.` };
  }
}

export async function answer(q: string, stocks: Stock[], state: State, last?: Stock): Promise<Reply> {
  const t = plain(q), stock = find(q, stocks) ?? last;
  const order = t.match(/\b(buy|sell)\b\D{0,12}(\$)?\s?(\d[\d,]*(?:\.\d+)?)/);
  if (order && stock) {
    const n = Number(order[3].replace(/,/g, '')), qty = order[2] ? n / stock.price : n;
    return { text: `I’ve filled in the order. Only you can place it.`, checked: ['Latest price'], stock, order: { stock, side: order[1] as 'buy' | 'sell', qty } };
  }
  if (/how often|right|accura|track/.test(t)) {
    const c = state.cards['6m'];
    return { text: `On past dates, ${c.inside_pct}% of six-month prices landed inside the forecast range. The goal is 80%.`, checked: ['Forecast Accuracy'] };
  }
  if (/what (is|are|does)|mean|explain|how do i|where do i/.test(t) || !stock) {
    const hit = WORDS.find(([r]) => r.test(t));
    if (hit) return { text: hit[1], checked: ['Word list'] };
  }
  if (!stock) return { text: 'Name a company and I’ll look it up, such as “Is Nimbus Cloud risky?” You can also ask what a word means.', checked: [] };
  if (/news|happen|new\b|latest/.test(t)) {
    const n = (await getNews(stock.symbol, true)).items.filter(i => i.kind === 'news').slice(0, 2);
    return { text: n.length ? n.map(i => `${day(i.published)}: ${i.title}.`).join(' ') : 'I found no recent news.', checked: ['News'], stock };
  }
  const d = (await getStock(stock.symbol)).facts;
  if (/analyst|expert/.test(t) && d.analysts) {
    const a = d.analysts;
    return { text: `${a.buy} analysts say buy, ${a.hold} say hold and ${a.sell} say sell. ${a.average != null ? `Their average price guess is ${usd(a.average, true)}, against ${usd(stock.price)} now.` : ''}`.trim(), checked: ['Analyst views'], stock };
  }
  if (/risk|bad|danger|wrong|bear|worr|against/.test(t) && d.bear) return { text: `The main worries: ${d.bear.map(b => b[0]).join(' ')} ${stock.wild ? 'Its price is also too unstable to forecast.' : `In a weak six months the price could fall to about ${usd(stock['6m'][0], true)}.`}`, checked: ['Company reports', 'News', 'Forecast'], stock };
  if (/good|bull|why buy|rise|for it/.test(t) && d.bull) return { text: `The best case: ${d.bull.map(b => b[0]).join(' ')}`, checked: ['Company reports', 'News'], stock };
  if (stock.wild) return { text: `${stock.name} is at ${usd(stock.price)}. Its price is too unstable to forecast, so I have no odds for it.`, checked: ['Latest price', 'Forecast'], stock };
  const f = stock['6m'];
  return { text: `${stock.name} is at ${usd(stock.price)}${stock.day == null ? '' : `, ${pct(stock.day)} today`}. The model gives it a ${Math.round(f[3] * 100)}% chance of being higher in six months, with a likely range of ${usd(f[0], true)} to ${usd(f[2], true)}. It’s a forecast, not advice.`, checked: ['Latest price', 'Forecast'], stock };
}
