import assert from 'node:assert/strict';
import test from 'node:test';
import { headlineUpdate, exposures, headlineKey, matchesHeadline, activityCsv, activityRows, profitBreakdown, compareHistory, defaults, health, metrics, qualifies, scenario } from '../src/analytics.ts';

test('weekly windows are based on changes between closes',()=>{
  const line=Array.from({length:26},(_,i)=>100+i);
  const m=metrics(line);
  assert.equal(m.month,125/121-1);
  assert.equal(m.quarter,125/112-1);
  assert.ok(m.volatility>0 && m.trend>0);
  assert.equal(metrics([10,11,12,13]).month,null);
  assert.equal(metrics(Array(13).fill(20)).volatility,null);
});
test('screening combines filters and excludes missing values when needed',()=>{
  const m=metrics(Array(26).fill(10));
  const s={price:10,day:null,traded:5000000};
  const f={...defaults,min:'10',max:'10',turnover:'5',swing:'0',scope:'watch'};
  assert.ok(qualifies(s,m,f,true));
  assert.ok(!qualifies(s,m,f,false));
  assert.ok(!qualifies(s,m,{...f,direction:'down'},true));
  assert.ok(!qualifies(s,metrics([]),f,true));
  assert.ok(!qualifies(s,m,{...f,min:'11'},true));
});
test('health requires coverage, caps extremes and excludes nonpositive earnings multiples',()=>{
  const line=Array(26).fill(100);
  assert.equal(health(line,{}).score,null);
  assert.equal(health(line,{growth:50,margin:40,pe:-4}).count,4);
  assert.equal(health(line,{growth:50,margin:40,pe:5}).score,90);
  assert.equal(health([],{growth:50,margin:40,pe:5}).score,null);
});
test('simulations leave cash fixed and block unavailable quotes',()=>{
  const rows=[{id:'X',value:100},{id:'BTC',coin:true,value:50}];
  const s=scenario(rows,200,-20,10);
  assert.equal(s.total,335);
  assert.equal(s.change,-15);
  assert.equal(s.changes[0].id,'X');
  assert.equal(rows[0].value,100);
  assert.equal(scenario([{id:'X'}],200,-10,-20),null);
});

test('SPY comparison excludes cash flows and waits for real prices',()=>{
  const points=compareHistory([
    {date:'1',equity:100,profit:10,spy:50},
    {date:'2',equity:170,profit:20,spy:60},
    {date:'3',equity:170,profit:20},
    {date:'4',equity:120,profit:20,spy:60},
  ]);
  assert.equal(points.length,3);
  assert.equal(points[1].portfolio,10);
  assert.equal(points[1].spy,20);
  assert.equal(points[2].spy,20);
});

test('open and realized results reconcile after deposits, partial sales and withdrawals',()=>{
  const w={cash:85000,put:100000,owned:{ABC:{cost:20000,qty:2}}};
  assert.deepEqual(profitBreakdown(w,180),{realized:50,open:-20});
  assert.deepEqual(profitBreakdown({...w,cash:35000,put:50000},180),{realized:50,open:-20});
  assert.deepEqual(profitBreakdown({cash:97000,put:100000,owned:{}},0),{realized:-30,open:0});
});

test('activity includes legacy records, filters local dates and protects spreadsheet cells',()=>{
  const sale={at:new Date(2026,3,1,23,30).toISOString(),symbol:'ABC',text:'Sold Example, Inc.',qty:2,price:25,amount:5000,realized:-520,detail:'=1+2'};
  const log=[sale,{...sale,text:'Bought Example',symbol:undefined},{...sale,text:'Added money'}];
  assert.deepEqual(activityRows(log,false,'abc','Sold','2026-04-01','2026-04-01'),[sale]);
  assert.equal(activityRows(log,false,'example').length,2);
  assert.equal(activityRows(log,false,'','','2026-04-02').length,0);
  assert.equal(activityRows(log,true).length,1);
  assert.ok(activityCsv([sale]).includes(`"Sold Example, Inc.","ABC",2,25,50.00,-5.20,"'=1+2"`));
});

test('exposure uses weekly bases and ranks by dollar decline, excluding missing periods',()=>{
  const stocks=['A','B','C','D'].map(symbol=>({symbol,base:100,'1m':[90,102,125]}));
  delete stocks[2]['1m'];
  const rows=exposures(stocks,{owned:{A:{qty:1},B:{qty:2.5},C:{qty:10}}},'1m');
  assert.deepEqual(rows.map(r=>[r.stock.symbol,r.low,r.middle,r.high]),[['B',-25,5,62.5],['A',-10,2,25]]);
});
test('headline filtering matches phrases and deduplicates by link',()=>{
  const story={title:'Quarterly Earnings Report',url:'https://example.org/report'};
  assert.ok(matchesHeadline(story,'dividend, earnings report'));
  assert.ok(matchesHeadline(story,''));
  assert.equal(matchesHeadline(story,'acquisition'),false);
  assert.equal(headlineKey(story),headlineKey({...story,title:'Revised title'}));
});

test('headline alerts skip initial, repeated and backfilled stories but accept same-day updates',()=>{
  const a={title:'Earnings',published:'2026-03-02'};
  const first=headlineUpdate([a],'');
  assert.equal(first.latest,undefined);
  const b={...a,title:'Earnings Q2'};
  const next=headlineUpdate([b,a],'earnings',first);
  assert.equal(next.latest,b);
  assert.equal(headlineUpdate([a,{...a,title:'Older',published:'2026-03-01'}],'',next).latest,undefined);
  assert.equal(headlineUpdate([b],'',next).latest,undefined);
});
