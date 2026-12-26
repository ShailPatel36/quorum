import type { Entry, Wallet } from './wallet';
import type { Facts, Stock, Horizon, Story } from './data';

export function metrics(line: number[]) {
  const price = line.at(-1);
  const valid = line.every(x => Number.isFinite(x) && x > 0);
  const ret = (weeks: number) => valid && price && line.length > weeks ? price / line.at(-1-weeks)! - 1 : null;
  const recent = line.slice(-14);
  const moves = recent.slice(1).map((p,i) => p/recent[i]-1);
  const mean = moves.reduce((a,b)=>a+b,0)/moves.length;
  const volatility = valid && moves.length === 13 ?
    Math.sqrt(moves.reduce((sum,x)=>sum+(x-mean)**2,0)/12) : null;
  const trend = valid && price && line.length >= 20 ? price / (line.slice(-20).reduce((a,b)=>a+b,0)/20)-1 : null;
  return { month:ret(4), quarter:ret(13), volatility, trend };
}

export const defaults = { min:'', max:'', month:'', swing:'', direction:'', trend:'', scope:'', turnover:'' };
export type Filters = typeof defaults;
export function qualifies(s:Stock, m:ReturnType<typeof metrics>, f:Filters, watched:boolean) {
  return (!f.min || s.price >= +f.min) && (!f.max || s.price <= +f.max) &&
    (!f.month || (m.month != null && m.month*100 >= +f.month)) &&
    (!f.swing || (m.volatility != null && m.volatility*100 <= +f.swing)) &&
    (!f.turnover || s.traded >= +f.turnover*1e6) &&
    (!f.direction || (s.day != null && (f.direction === 'up' ? s.day>0 : s.day<0))) &&
    (!f.trend || (m.trend != null && (f.trend === 'above' ? m.trend>0 : m.trend<0))) &&
    (!f.scope || watched);
}

export function health(line:number[], facts?:Partial<Facts>) {
  const { quarter, volatility }=metrics(line);
  const scale=(v:number | null | undefined, low:number, high:number) =>
    v == null || !Number.isFinite(v) ? null : Math.round(Math.max(0,Math.min(1,(v-low)/(high-low)))*100);
  const parts = [
    {name:'Profit margin',value:facts?.margin,points:scale(facts?.margin,0,25),range:'0 to 25%'},
    {name:'Sales growth',value:facts?.growth,points:scale(facts?.growth,-10,25),range:'−10 to 25%'},
    {name:'P/E ratio',value:facts?.pe,points:facts?.pe && facts.pe>0 ? scale(facts.pe,50,10) : null,range:'50× to 10×'},
    {name:'13-week return',value:quarter==null?null:quarter*100,points:scale(quarter,-.2,.2),range:'−20 to 20%'},
    {name:'Weekly volatility',value:volatility==null?null:volatility*100,points:scale(volatility,.1,.01),range:'10 to 1%'}
  ];
  const available=parts.filter(p=>p.points!=null);
  const score=available.length>=4 ? Math.round(available.reduce((n,p)=>n+p.points!,0)/available.length) : null;
  return {score,parts,count:available.length};
}

export function scenario(positions:{id:string; value:number|undefined; coin?:unknown}[],cash:number,stocks:number,crypto:number) {
  if(positions.some(p=>p.value==null))return null;
  const changes=positions.map(p=>({id:p.id,change:p.value!*(p.coin ? crypto : stocks)/100}));
  const base=positions.reduce((a,p)=>a+p.value!,cash);
  const change=changes.reduce((a,p)=>a+p.change,0);
  return {base,change,total:base+change,changes:changes.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change))};
}

type Snapshot = { date:string; equity?:number; spy?:number; profit:number };
export function compareHistory(history:Snapshot[]) {
  const points:{date:string;portfolio:number;spy:number}[]=[];
  let capital=0,units=0,start=0;
  for(const p of history){
    if(!p.spy || p.spy<=0 || p.equity==null) continue;
    if(!points.length){
      if(p.equity<=0)continue;
      start=p.profit;
    }
    // Net contributions are equity minus cumulative P/L. Apply changes at the observed price.
    const next=p.equity-(p.profit-start);
    units+=(next-capital)/p.spy;
    if(units < -1e-8)break;
    capital=next;
    points.push({date:p.date,portfolio:p.profit-start,spy:units*p.spy-capital});
  }
  return points;
}


// Remaining cost plus cash reconciles past sales even for older logs without trade metadata.
export function profitBreakdown(w:Wallet, marketValue:number) {
  const basis=Object.values(w.owned).reduce((sum,p)=>sum+p.cost,0);
  return { realized:(w.cash+basis-w.put)/100, open:marketValue-basis/100 };
}

export function activityRows(log:Entry[], transfers:boolean, query='', direction='', from='', to='') {
  const term=query.trim().toLowerCase();
  return log.filter(row=>{
    if(['Added money','Withdrew money'].includes(row.text)!==transfers)return false;
    if(direction && !row.text.startsWith(direction))return false;
    if(term && ![row.symbol,row.text,row.detail].join(' ').toLowerCase().includes(term))return false;
    if(!from && !to)return true;
    const date=new Date(row.at).toLocaleDateString('sv-SE');
    return (!from || date>=from) && (!to || date<=to);
  });
}

export function activityCsv(rows:Entry[]) {
  const quote=(s:string)=>'"'+(/^[\s]*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  const header='Time (UTC),Activity,Symbol,Quantity,Unit price (USD),Cash change (USD),Realized P/L (USD),Details';
  return [header,...rows.map(r=>[quote(r.at),quote(r.text),quote(r.symbol??''),r.qty??'',r.price??'',
    (r.amount/100).toFixed(2),r.realized==null?'':(r.realized/100).toFixed(2),quote(r.detail)].join(','))].join('\r\n');
}

export function exposures(stocks:Stock[],w:Wallet,horizon:Horizon){
  return stocks.flatMap(stock=>{
    const pos=w.owned[stock.symbol], forecast=stock[horizon];
    if(!pos || !forecast || !(stock.base>0))return [];
    const start=pos.qty*stock.base;
    return [{stock,start,low:(forecast[0]-stock.base)*pos.qty,
      middle:(forecast[1]-stock.base)*pos.qty,high:(forecast[2]-stock.base)*pos.qty}];
  }).sort((a,b)=>a.low-b.low);
}

export function headlineKey(s:Story){
  return s.url || s.title.trim().toLowerCase();
}
export function matchesHeadline(s:Story,keywords:string){
  const words=keywords.toLowerCase().split(',').map(t=>t.trim()).filter(Boolean);
  return !words.length || words.some(word=>s.title.toLowerCase().includes(word));
}

// Headlines may have only a publication date. Keep distinct same-day articles
// and ignore older items that return after temporarily dropping out of a feed.
export function headlineUpdate(items:Story[],keywords:string,previous?:{date:string;keys:Set<string>}){
  const date=items.reduce((d,item)=>item.published>d?item.published:d,previous?.date??'');
  const keys=new Set(previous?.date===date ? previous.keys : []);
  const latest=previous && items.find(item=>item.published>=previous.date &&
    !previous.keys.has(headlineKey(item)) && matchesHeadline(item,keywords));
  for(const item of items)if(item.published===date)keys.add(headlineKey(item));
  return {date,keys,latest};
}
