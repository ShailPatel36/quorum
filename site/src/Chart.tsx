import { useEffect, useMemo, useRef, useState } from 'react';
import { usd, type Stock, type State } from './data';
import { indicators, levels, type Bar, type Series } from './indicators';
import './chart.css';

const tools = ['SMA 20', 'Bollinger', 'RSI 14', 'MACD', 'Support / resistance', 'EMA 9/21', 'VWMA 20', 'ATR 14'];
const show = (n: number | null) => n == null ? '—' : n.toFixed(2);
const valid = (n: number | null): n is number => n !== null;
function curve(values: Series, x: (i:number)=>number, y: (v:number)=>number, color: string, dashed = false) {
  const points = values.map((v,i) => v === null ? '' : x(i)+','+y(v)).join(' ');
  return <polyline points={points} fill="none" stroke={color} strokeWidth="1.8" strokeDasharray={dashed ? '6 4' : undefined} vectorEffect="non-scaling-stroke"/>;
}
type History = { bars: Bar[]; interval: string };
const recentBars = new Map<string,{at:number;history:History}>();
const ranges = ['1D', '5D', '1M', '6M', '1Y', '5Y'];
const date = (at: string, intraday: boolean) => new Date(at).toLocaleString('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric',
  ...(intraday ? { hour: 'numeric', minute: '2-digit' } : { year: 'numeric' })
});

export function Chart({ stock, state, status }: { stock: Stock; state: State; status: string }) {
  const chart=useRef<HTMLElement>(null);
  const [expanded,expand]=useState(false);
  useEffect(()=>{
    const sync=()=>expand(document.fullscreenElement===chart.current);
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')expand(false)};
    document.addEventListener('fullscreenchange',sync);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('fullscreenchange',sync);document.removeEventListener('keydown',escape)};
  },[]);
  const resize=async()=>{
    if(expanded){
      if(document.fullscreenElement===chart.current) await document.exitFullscreen();
      expand(false);
    }else{
      try {await chart.current!.requestFullscreen()} catch {expand(true)}
    }
  };
  const [span, setSpan] = useState('1D'), [history, setHistory] = useState<History>();
  const [zoom, setZoom] = useState(1), [offset, setOffset] = useState(0), [cursor, setCursor] = useState(-1);
  const [error, setError] = useState('');
  const [active,setActive] = useState<string[]>(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem('quorum-studies')||'[]');
      return Array.isArray(saved) ? tools.filter(t=>saved.includes(t)) : [];
    }catch{return []}
  }), [drawing,setDrawing] = useState(false);
  const [points,setPoints] = useState<string[]>([]);
  useEffect(()=>{try{localStorage.setItem('quorum-studies',JSON.stringify(active))}catch{}},[active]);
  const study = useMemo(() => indicators(history?.bars ?? []), [history]);
  const enabled = !state.sample && !state.public;
  useEffect(() => {
    if (!enabled) return;
    const key=stock.symbol+':'+span;
    const cached=recentBars.get(key);
    setHistory(cached && Date.now()-cached.at<60000 ? cached.history : undefined); setError(''); setCursor(-1); setOffset(0); setZoom(1);
    setDrawing(false); setPoints([]);
    const controller = new AbortController();
    let timer = 0;
    async function load() {
      try {
        const response = await fetch('/api/bars/' + encodeURIComponent(stock.symbol) + '?span=' + span, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const next: History = await response.json();
        if (!controller.signal.aborted) {
          recentBars.delete(key);
          recentBars.set(key,{at:Date.now(),history:next});
          if(recentBars.size>24)recentBars.delete(recentBars.keys().next().value!);
          setHistory(next); setError('');
        }
      } catch {
        if (!controller.signal.aborted) setError('Chart update unavailable. Retrying in a minute.');
      }
      if (!controller.signal.aborted) timer = window.setTimeout(load, 60000);
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, stock.symbol, span]);
  if (!enabled) return null;
  const bars = history?.bars ?? [], count = Math.min(bars.length, Math.max(8, Math.ceil(bars.length / zoom)));
  const first = Math.max(0, bars.length - count - offset), visible = bars.slice(first, first + count);
  const focus = cursor >= 0 && cursor < count ? cursor : count - 1, selected = visible[focus];
  const [average,bands,rsiOn,macdOn,levelsOn,emaOn,vwmaOn,atrOn] = tools.map(name => active.includes(name));
  const subset = (values: Series) => values.slice(first, first + count);
  const sma = subset(study.sma), upper = subset(study.upper), lower = subset(study.lower);
  const rsi = subset(study.rsi), macd = subset(study.macd), signal = subset(study.signal);
  const extrema = levels(visible);
  const short=subset(study.short), long=subset(study.long), vwma=subset(study.vwma);
  const overlay = [...(bands ? [...upper,...lower] : average ? sma : []),
    ...(emaOn ? [...short,...long] : []), ...(vwmaOn ? vwma : [])];
  const lo = Math.min(extrema.support, ...overlay.filter(valid)), hi = Math.max(extrema.resistance, ...overlay.filter(valid));
  const volume = Math.max(1, ...visible.map(b => b[5])), step = 900 / Math.max(1, count);
  const x = (i: number) => (i + .5) * step;
  const y = (v: number) => 260 - 240 * (v - lo) / (hi - lo || 1);
  const intraday = span === '1D' || span === '5D';
  const changeZoom = (factor: number) => { setZoom(zoom * factor); setOffset(0); setCursor(-1); };
  const anchors = points.map(t => bars.findIndex(bar => bar[0] === t));
  function selectBar(i:number) {
    setCursor(i);
    if (!drawing || !visible[i] || visible[i][0] === points[0]) return;
    setPoints([...points, visible[i][0]]);
    if (points.length) setDrawing(false);
  }
  const oscillator = (isRsi:boolean) => {
    const values = isRsi ? rsi : macd;
    const bound = Math.max(.0001, ...[...macd,...signal].filter(valid).map(Math.abs));
    const scale = isRsi ? (v:number) => 100-v : (v:number) => 50 - 45*v/bound;
    const label = isRsi ? 'RSI 14' : 'MACD 12/26';
    return <div className="study-chart">
      <span>{label} <b>{show(values[focus])}</b> {isRsi ? ' · Guides at 30 and 70' : ' · Signal 9 (dashed) '+show(signal[focus])}</span>
      {values.some(valid) ? <svg role="img" aria-label={label + ' on selected range'} viewBox="0 0 900 100" preserveAspectRatio="none">
        {(isRsi ? [30,70] : [0]).map(n => <path key={n} d={'M0 '+scale(n)+'h900'} stroke="var(--dim)" strokeDasharray="3 5"/>)}
        {curve(values,x,scale,'var(--study)')}
        {!isRsi && curve(signal,x,scale,'var(--ink)',true)}
        <path d={'M'+x(focus)+' 0V100'} stroke="var(--dim)" strokeDasharray="4 4"/>
      </svg> : <p>Choose a longer range for at least {isRsi ? 15 : 26} bars.</p>}
      {!isRsi && values.some(valid) && !signal.some(valid) && <p>The signal needs 34 bars.</p>}
    </div>;
  };
  return <section ref={chart} className={'candles card'+(expanded?' wide-chart':'')} aria-label={stock.symbol + ' price and volume'}>
    <div className="candle-tools"><div><h2>{expanded && stock.symbol+' ' }Price &amp; volume</h2><button type="button" className="expand-chart" onClick={resize}>{expanded?'Exit full screen':'Full screen'}</button></div>
      <div role="group" aria-label="Time range">{ranges.map(r => <button type="button" key={r} aria-pressed={r === span} onClick={() => setSpan(r)}>{r}</button>)}</div>
    </div>
    <p className="dim">{state.open === false ? 'Market closed · ' : ''}{status} · {state.data_feed?.toUpperCase()} {history && '· ' + history.interval + ' bars · ET'}</p>
    {error && <p role="status">{error}</p>}
    {!selected ? <p role="status" className={!history && !error?'chart-loading':''}>{history ? 'No trades for this range.' : !error && 'Loading price history…'}</p> : <>
      <div className="study-tools" role="group" aria-label="Technical indicators and drawing tools">
        {tools.map(name => <button key={name} aria-pressed={active.includes(name)} onClick={() => setActive(active.includes(name) ? active.filter(n => n !== name) : [...active,name])}>{name}</button>)}
        <button aria-pressed={drawing} onClick={() => { setDrawing(!drawing && !points.length); setPoints([]); }}>{drawing ? 'Cancel line' : points.length ? 'Clear line' : 'Draw line'}</button>
      </div>
      <div role="status" className="study-help">{drawing && (points.length ? 'Choose a second close.' : 'Choose two closes by tapping the chart or using the arrow keys and Enter.')}</div>
      <div className="candle-values"><b>{date(selected[0], intraday)}</b>
        {['Open','High','Low','Close'].map((label,i) => <span key={label}>{label} <b>{usd(Number(selected[i + 1]))}</b></span>)}
        <span>Volume <b>{selected[5].toLocaleString()}</b></span>
      </div>
      <div className="study-legend">
        {(average || bands) && <span>SMA 20 <b>{show(sma[focus])}</b></span>}
        {bands && <span>Bollinger ±2σ <b>{show(lower[focus])} – {show(upper[focus])}</b></span>}
        {(average || bands) && !sma.some(valid) && <span>Moving averages need 20 bars. Try another range.</span>}
        {emaOn && <span title="Exponential moving averages give more weight to recent closes.">EMA 9 / 21 <b>{show(short[focus])} / {show(long[focus])}</b> (dashed 21)</span>}
        {vwmaOn && <span title="Average close weighted by volume over 20 bars.">VWMA 20 <b>{show(vwma[focus])}</b></span>}
        {atrOn && <span title="Average true range includes gaps from the previous close.">ATR 14 · average range <b>{show(study.atr[first+focus])} USD</b></span>}
        {levelsOn && <span>Visible low / high · Support <b>{usd(extrema.support)}</b> · Resistance <b>{usd(extrema.resistance)}</b></span>}
      </div>
      <div className="candle-area">
        {cursor>=0 && <div className="price-tip" aria-hidden="true" style={{left:((focus+.5)/count*100)+'%',transform:focus<count/2?'translateX(6px)':'translateX(calc(-100% - 6px))'}}>
          {date(selected[0],intraday)}<br/><b>{usd(selected[4])}</b>
        </div>}
        <svg viewBox="0 0 900 340" preserveAspectRatio="none" tabIndex={0} role="slider" aria-label="Inspect price bars with arrow keys"
          aria-valuemin={1} aria-valuemax={count} aria-valuenow={focus+1} aria-valuetext={date(selected[0], intraday) + ', close ' + usd(selected[4])}
          onBlur={()=>setCursor(-1)} onPointerMove={e => { const rect = e.currentTarget.getBoundingClientRect(); setCursor(Math.floor((e.clientX - rect.left) / rect.width * count)); }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') setCursor(-1); }}
          onClick={e => { const rect = e.currentTarget.getBoundingClientRect(); selectBar(Math.max(0,Math.min(count-1,Math.floor((e.clientX-rect.left)/rect.width*count)))); }}
          onKeyDown={e => { if (e.key === 'Enter') selectBar(focus); if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setCursor(Math.max(0, Math.min(count - 1, focus + (e.key === 'ArrowLeft' ? -1 : 1)))); } }}>
          {[20,140,260,336].map(v => <path key={v} d={'M0 '+v+'h900'} stroke="var(--line)" vectorEffect="non-scaling-stroke"/>)}
          {visible.map(([t,o,h,l,c,v], i) => {
            const width = step * .68, left = x(i) - width / 2;
            return <g key={t} fill={c >= o ? 'var(--good)' : 'var(--bad)'}>
              <rect x={x(i)-.65} width={1.3} y={y(h)} height={Math.max(1,y(l)-y(h))}/>
              <rect x={left} width={width} y={y(Math.max(o,c))} height={Math.max(2, Math.abs(y(o)-y(c)))}/>
              <rect x={left} width={width} y={336-v/volume*60} height={v/volume*60} opacity=".48"/>
            </g>;
          })}
          {emaOn && <>{curve(short,x,y,'var(--good)')}{curve(long,x,y,'var(--good)',true)}</>}
          {vwmaOn && curve(vwma,x,y,'var(--bad)',true)}
          {(average || bands) && curve(sma,x,y,'var(--study)')}
          {bands && <>{curve(upper,x,y,'var(--study)',true)}{curve(lower,x,y,'var(--study)',true)}</>}
          {levelsOn && <path d={'M0 '+y(extrema.support)+'h900 M0 '+y(extrema.resistance)+'h900'} stroke="var(--ink)" strokeDasharray="7 4" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>}
          <path d={'M'+x(focus)+' 0V336 M0 '+y(selected[4])+'h900'} stroke="var(--dim)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>
          {anchors.length === 2 && anchors.every(i => i >= 0) && <line x1={x(anchors[0]-first)} x2={x(anchors[1]-first)} y1={y(bars[anchors[0]][4])} y2={y(bars[anchors[1]][4])} stroke="var(--ink)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}
          {anchors.filter(i => i >= first && i < first+count).map(i => <circle key={i} cx={x(i-first)} cy={y(bars[i][4])} r="6" fill="var(--ink)"/>)}
        </svg>
        <div>{[hi,(hi+lo)/2,lo].map((v,i) => <span key={i}>{usd(v)}</span>)}</div>
      </div>
      <div className="candle-dates"><span>{date(visible[0][0],intraday)}</span><span>{date(visible[count-1][0],intraday)}</span></div>
      {rsiOn && oscillator(true)}
      {macdOn && oscillator(false)}
      <div className="candle-tools"><div>
        <button disabled={zoom === 1} aria-label="Zoom out" onClick={() => changeZoom(.5)}>−</button>
        <button disabled={count <= 8} aria-label="Zoom in" onClick={() => changeZoom(2)}>+</button>
        <button disabled={!first} onClick={() => setOffset(Math.min(bars.length-count,offset+Math.ceil(count/2)))}>Earlier</button>
        <button disabled={!offset} onClick={() => setOffset(Math.max(0,offset-Math.ceil(count/2)))}>Later</button>
      </div><small>Split-adjusted · Bars refresh every minute</small></div>
    </>}
  </section>;
}
