import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indicators, levels } from '../src/indicators.ts';

const bars = fn => Array.from({length: 50}, (_, i) => {
  const p = fn(i);
  return [String(i), p, p + 1, p - 1, p, 100];
});
test('First available bar and linear series', () => {
  const result = indicators(bars(i => i + 1));
  for (const [key, first] of Object.entries({sma:19, upper:19, lower:19, rsi:14, macd:25, signal:33})) {
    assert.equal(result[key].findIndex(x => x !== null), first);
  }
  assert.equal(result.sma[19], 10.5);
  assert.equal(result.upper[19], 10.5 + 2 * Math.sqrt(33.25));
  assert.equal(result.lower[19], 10.5 - 2 * Math.sqrt(33.25));
  assert.equal(result.macd.at(-1), 7);
  assert.equal(result.signal.at(-1), 7);
  assert.ok(Math.abs(result.rsi.at(-1) - 100) < 1e-9);
});
test('Flat and falling series, range extrema and Wilder smoothing', () => {
  const flat = indicators(bars(() => 10));
  assert.equal(flat.rsi.at(-1), 50);
  assert.equal(flat.macd.at(-1), 0);
  assert.equal(flat.upper.at(-1), 10);
  const falling = bars(i => 100 - i);
  assert.equal(indicators(falling).rsi.at(-1), 0);
  assert.deepEqual(levels(falling.slice(5, 15)), {support:85, resistance:96});
  const move = indicators(bars(i => i <= 14 ? 10+i : 23));
  assert.ok(Math.abs(move.rsi[15] - 100 * 13 / 14) < 1e-9);
});

test('moving averages and true range use only observed bars',()=>{
  const series=bars(i=>100+i);
  const result=indicators(series);
  assert.equal(result.short[8],104);
  assert.equal(result.long[20],110);
  assert.equal(result.vwma[19],109.5);
  assert.ok(Math.abs(result.atr[13]-2)<1e-10);
  assert.equal(result.atr[12],null);
  series[20][5]=0;
  assert.equal(indicators(series).vwma[20],110);
  series.forEach(b=>b[5]=0);
  assert.equal(indicators(series).vwma[30],null);
});
