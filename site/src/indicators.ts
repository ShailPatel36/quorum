export type Bar = [string, number, number, number, number, number];
export type Series = (number | null)[];

function ema(values: Series, period: number): Series {
  let total = 0, count = 0, average = 0;
  return values.map(value => {
    if (value === null) return null;
    if (++count <= period) {
      total += value;
      if (count < period) return null;
      average = total / period;
    } else average += 2 * (value - average) / (period + 1);
    return average;
  });
}

export function indicators(bars: Bar[]) {
  const closes = bars.map(b => b[4]);
  const sma: Series = [], upper: Series = [], lower: Series = [], rsi: Series = [];
  let gain = 0, loss = 0;
  closes.forEach((price, i) => {
    if (i < 19) {
      sma.push(null); upper.push(null); lower.push(null);
    } else {
      const window = closes.slice(i - 19, i + 1);
      const mean = window.reduce((sum, n) => sum + n, 0) / 20;
      const width = 2 * Math.sqrt(window.reduce((sum, n) => sum + (n - mean) ** 2, 0) / 20);
      sma.push(mean); upper.push(mean + width); lower.push(mean - width);
    }
    // Wilder smoothing starts with the first 14 changes.
    const delta = i ? price - closes[i - 1] : 0;
    gain = (i > 14 ? gain * 13 / 14 : gain) + Math.max(0, delta) / 14;
    loss = (i > 14 ? loss * 13 / 14 : loss) + Math.max(0, -delta) / 14;
    rsi.push(i < 14 ? null : gain + loss === 0 ? 50 : 100 * gain / (gain + loss));
  });
  let range = 0, weighted = 0, volume = 0;
  const atr:Series = [], vwma:Series = [];
  bars.forEach((bar,i)=>{
    const prior=i ? closes[i-1] : bar[4];
    const tr=Math.max(bar[2],prior)-Math.min(bar[3],prior);
    range=(i<14 ? range : range*13/14)+tr/14;
    atr.push(i<13 ? null : range);
    weighted+=bar[4]*bar[5];volume+=bar[5];
    if(i>=20){
      weighted-=bars[i-20][4]*bars[i-20][5];
      volume-=bars[i-20][5];
    }
    vwma.push(i>=19 && volume>0 ? weighted/volume : null);
  });
  const fast = ema(closes, 12), slow = ema(closes, 26);
  const macd = slow.map((v, i) => v === null ? null : fast[i]! - v);
  const signal = ema(macd, 9);
  return { sma, upper, lower, rsi, macd, signal, atr, vwma, short:ema(closes,9), long:ema(closes,21) };
}

export function levels(bars: Bar[]) {
  return { support: Math.min(...bars.map(b => b[3])), resistance: Math.max(...bars.map(b => b[2])) };
}
