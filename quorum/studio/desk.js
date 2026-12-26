const $ = id => document.getElementById(id)
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;')
const dialog = document.querySelector('dialog')
const modes = document.querySelectorAll('[data-mode]')
let fileData, stocks, stock, state, mode = 'hybrid', current, report

async function get(path, options) {
  const response = await fetch('/api/' + path, options)
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw Error(typeof body.detail === 'string' ? body.detail : 'Request failed. Please retry.')
  }
  return response.json()
}

function profile() {
  const {symbol, name, price, day, line} = stock
  const low = Math.min(...line), range = Math.max(...line) - low || 1
  const path = line.map((n,i) => (i ? 'L' : 'M') + i*300/Math.max(1,line.length-1) + ' ' + (74-68*(n-low)/range)).join(' ')
  const color = line.at(-1) >= line[0] ? 'var(--good)' : 'var(--bad)'
  if (new URLSearchParams(location.search).get('symbol') !== symbol)
    history.replaceState(history.state, '', '/?symbol='+encodeURIComponent(symbol)+(location.hash==='#advanced'?'#advanced':''))
  document.title = symbol+' · Research desk · Quorum'
  $('company').textContent = symbol
  $('company').title = name + ' - Change company'
  if (price == null) {
    $('profile').textContent = 'Loading '+symbol+' price...'
    return
  }
  $('profile').innerHTML = `<div class="panel"><small>${esc(symbol)} · ${state.sample?'Sample company':'Market snapshot'}</small>
    <h2>${esc(name)}</h2><div class="row"><strong>$${price.toFixed(2)}</strong>
    <span style="color:${day<0?'var(--bad)':'var(--good)'}">${day==null?'':(day>=0?'+':'')+(day*100).toFixed(2)+'% vs prior close'}</span></div>
    ${line.length>1?`<svg viewBox="0 0 300 86" role="img" aria-label="Weekly prices from $${line[0]} to $${line.at(-1)}">
    <defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${path} L300 86 H0 Z" fill="url(#fade)"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/></svg>`:''}
    <p class="quote-time">${state.sample ? 'Sample price' : stock.price_source==='weekly_close' ? 'Weekly close / live quote unavailable' : (stock.price_stale?'Last trade':'Latest trade')+' / '+esc(stock.price_at?new Date(stock.price_at).toLocaleString():'Time unavailable')}</p>
    <div class="row"><small>${line.length} weekly closes</small><a href="/index.html#stock-${encodeURIComponent(symbol)}">View stock ↗</a></div></div>`
}

function options() {
  const term = $('find').value.trim().toLowerCase()
  const list = stocks.filter(s => (s.symbol+' '+s.name).toLowerCase().includes(term))
  if (term) list.sort((a,b)=>Number(b.symbol.toLowerCase()===term)-Number(a.symbol.toLowerCase()===term))
  list.splice(80)
  $('options').innerHTML = list.map((s,i)=>`<button data-i="${i}"><b>${esc(s.symbol)}</b>${esc(s.name)}</button>`).join('') || 'No companies found.'
  $('options').scrollTop = 0
  $('options').onclick = e => {
    const button = e.target.closest('button')
    if (!button) return
    stock = {...list[button.dataset.i], line: []}
    dialog.close()
    profile()
    run()
    const selected = stock
    get('desk?symbol='+encodeURIComponent(selected.symbol)).then(data => {
      if (stock === selected && data.stock?.symbol === selected.symbol) {
        stock = data.stock
        profile()
      }
    }).catch(() => {
      if (stock === selected) $('profile').textContent = 'Price unavailable. Retrying shortly.'
    })
  }
}

function passage(hit, number, points) {
  const quotes = points.filter(p=>p.source===number).map(p=>p.quote)
  let text = esc(hit.text)
  for (const quote of new Set(quotes)) text = text.replace(esc(quote), () => '<mark>'+esc(quote)+'</mark>')
  const link = /^https?:\/\//i.test(hit.url) ? `<a target="_blank" rel="noopener noreferrer" href="${esc(hit.url)}">Original ↗</a>` : ''
  return `<article id="ref${number}" tabindex="-1" class="panel">
    <div class="row"><span class="tag">${number}</span><h3>${esc(hit.title)}</h3></div>
    <p>${text}</p><div class="meta row"><b>BM25 ${hit.keyword_rank?'#'+hit.keyword_rank:'—'}</b>
    <b>Vector ${hit.vector_rank?'#'+hit.vector_rank:'—'}</b><span>${mode==='hybrid'?'Fusion':'Rank score'} ${hit.score.toFixed(5)}</span>
    ${link}<span>${esc(hit.kind)} · ${esc(hit.published.slice(0,10))}</span></div></article>`
}

function inspect(t, query) {
  const bar = (label, count, color) => `<div class="row metric">${label}<b>${count}</b></div>
    <div class="track"><div style="background:${color};width:${100*count/(t.chunks||1)}%"></div></div>`
  $('trace').innerHTML = `<div class="panel"><h2 class="row">Retrieval trace <span class="tag">${t.search_ms} ms</span></h2>
    <small>${t.documents} documents · ${t.chunks} passages in scope</small>
    ${bar('BM25 keyword matches',t.keyword,'var(--up)')}
    ${bar('GloVe vector matches',t.vector,'var(--mid)')}
    ${bar('Found by both',t.overlap,'var(--dim)')}
    <div class="metric row">Cross-encoder <b>${t.reranked?t.reranked+' reranked':'Off'}</b></div>
    <div class="metric row">Total server time <b>${t.total_ms} ms</b></div>
    <details><summary>How ranking works</summary>
    <p>Both methods run for comparison. Counts include up to 50 passages per method. A dash means the passage missed that list.</p>
    <p>${query.mode==='hybrid'?`Weighted reciprocal rank fusion adds 1 / (${t.rrf} + keyword rank) and ${query.weight} / (${t.rrf} + vector rank). Missing ranks add zero. Recent passages get up to 10% extra. Scores precede optional reranking.`:'Only the selected method determines the order. The rank score equals 1 / ('+t.rrf+' + rank).'}</p>
    <p>Scores measure rank, not the probability that a statement is true.</p></details></div>`
}

function signals(hits) {
  const topics = [
    ['Potential opportunities', /\b(growth|upgrades?|upgraded|expansion|outperformed|record revenue|beat estimates|raised guidance|new contract)\b/i],
    ['Potential risks', /\b(risks?|losses|declined?|falling|downgraded?|lawsuit|investigation|lowered|cut guidance|weaker|shortage)\b/i],
  ]
  const rows = topics.map(([label, pattern]) => {
    const i = hits.findIndex(h => pattern.test(h.text))
    if (i < 0) return ''
    const line = hits[i].text.split(/(?<=[.!?])\s+/).find(s => pattern.test(s))
    const start = Math.max(0,line.search(pattern)-100)
    const excerpt = (start?'…':'')+line.slice(start,start+300)+(line.length>start+300?'…':'')
    return '<p><b>'+label+'</b><br>'+esc(excerpt)+' <button class="cite" data-ref="'+(i+1)+'" aria-label="Show passage '+(i+1)+'">'+(i+1)+'</button></p>'
  }).join('')
  return rows ? '<details><summary>Opportunities &amp; risks</summary><small>Keyword matches from the passages. Check the context and dates.</small>'+rows+'</details>' : ''
}

function render(data, query) {
  const {hits, points, trace, generated} = data
  const note = !$('coverage').hidden && data.note?.startsWith('Add SEC_CONTACT') ? '' : data.note
  $('message').textContent = [note,data.warning].filter(Boolean).join(' ')
  const sources = [...new Set(points.map(p=>p.source))].map(n=>{
    const hit=hits[n-1]
    return `<button type="button" class="source-link" data-ref="${n}"><b>${n}</b> ${esc(hit.title)}</button>`
  }).join('')
  const answer = points.map(p=>`${esc(p.claim)}<button class="cite" data-ref="${p.source}" aria-label="Show passage ${p.source}">${p.source}</button>`).join(' ')
  $('answer').innerHTML = `<div class="panel">
    <h2 class="row">Research brief <span class="tag">${generated?'Gemini':'Local extracts'}</span></h2>
    <p>${answer || (hits.length?'No direct excerpt found. Review related passages below or refine the question.':'No matches. Try all sources or a different question.')}</p>
    ${sources}
    ${signals(hits)}
    <small>${esc(query.symbol)} · ${query.mode} search · ${new Set(points.map(p=>p.source)).size} passage${new Set(points.map(p=>p.source)).size===1?"":"s"} cited</small>
    ${hits.length && !fileData && state.chat && !generated && !state.public?'<details><summary>Generate a synthesis</summary><p>This sends the question and retrieved passages to Gemini and logs the run locally.</p><button id="generate">Generate with Gemini</button></details>':''}
    </div>`
  if ($('generate')) $('generate').onclick = () => run(true)
  $('evidence').innerHTML = hits.length ? `<h2>Source passages &nbsp; <small>${hits.length}</small></h2>`+
    hits.map((hit,i)=>passage(hit,i+1,points)).join('') : ''
  inspect(trace, query)
  report = {query, sample:state.sample, company:stock.name, ...data}
  $('export').disabled = false
  compare()
}

async function fetchBrief(query, request, generate=false) {
  return fileData ? await get('document', {
      signal:request.signal, method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...query,...fileData})
    }) : await get(generate?'brief':'brief?'+new URLSearchParams(query), {
      signal: request.signal, ...(generate?{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(query)}:{})
    })
}

// Reuse the displayed result. Only fetch the other two rankings on demand.
async function compare() {
  const box = $('comparison')
  if (!$('advanced').open || !report || box.childElementCount) return
  const request = current
  const {query,hits} = report
  const methods = [['keyword','Keyword','Matching words'],['vector','Vector','Similar meaning'],['hybrid','Hybrid','Combined ranking']]
  box.innerHTML = '<p>Comparing results...</p>'
  try {
    const columns = await Promise.all(methods.map(async ([key,label,hint])=>{
      const list = key===query.mode ? hits : (await fetchBrief({...query,mode:key},request)).hits
      const rows = list.map(hit=>`<li><details><summary>${esc(hit.title)}</summary><p>${esc(hit.text)}</p>
        <small>Keyword ${hit.keyword_rank || '-'} / Vector ${hit.vector_rank || '-'}</small></details></li>`).join('')
      return `<div class="ranking ${key===query.mode?'selected':''}"><h3>${label}</h3><small>${hint}</small>
        ${rows?'<ol>'+rows+'</ol>':'<p>No matches</p>'}</div>`
    }))
    if (current===request) box.innerHTML=columns.join('')
  } catch {
    if (current===request) {
      box.innerHTML='<button type="button">Retry comparison</button>'
      box.firstChild.onclick=()=>{ box.replaceChildren(); compare() }
    }
  }
}
$('advanced').ontoggle=compare
$('advanced').open=['#advanced','#search'].includes(location.hash)
function clearResults() {
  current?.abort()
  current=report=null
  $('export').disabled=true
  for (const id of ['answer','trace','evidence','comparison']) $(id).replaceChildren()
}
async function run(generate=false) {
  if (!stock) return
  $('coverage').hidden = !!fileData || state.filings !== false
  clearResults()
  $('settings').textContent=[mode, fileData?'Document':$('kind').selectedOptions[0].textContent, $('limit').selectedOptions[0].textContent].join(' / ')
  const request = current = new AbortController()
  const query = {symbol:stock.symbol, q:$('q').value.trim(), mode, kind:$('kind').value,
    weight:Number($('weight').value), limit:Number($('limit').value)}
  if (!query.q) { $('message').textContent='Enter a question.'; return }
  $('message').textContent = generate?'Checking Gemini citations…':'Searching company sources…'
  try {
    const data = await fetchBrief(query, request, generate)
    if (current===request) render(data,query)
  } catch (e) {
    if (current===request) $('message').textContent=e.message
  }
}

$('company').onclick=()=>{ $('find').value=''; options(); dialog.showModal(); $('find').focus() }
$('find').oninput=options
$('find').onkeydown=e=>{
  if (e.key==='Enter' && !e.isComposing) $('options').querySelector('button')?.click()
}
$('close').onclick=()=>dialog.close()
$('search').onsubmit=e=>{ e.preventDefault(); run() }
$('answer').onclick=e=>{
  const ref = e.target.closest('[data-ref]')?.dataset.ref
  if (ref) {
    const article=$('ref'+ref)
    article.focus({preventScroll:true})
    article.scrollIntoView({block:'start'})
  }
}
$('q').onkeydown=e=>{if (e.key==='Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); run() }}
$('q').oninput=()=>{
  clearResults()
  $('message').textContent='Press Enter to search.'
}
for (const button of modes) button.onclick=()=>{
  mode=button.dataset.mode
  for (const b of modes) b.setAttribute('aria-pressed',String(b===button))
  $('weight').disabled=mode!=='hybrid'
  run()
}
for (const button of document.querySelectorAll('[data-q]')) button.onclick=()=>{
  $('q').value=button.dataset.q
  $('kind').value='all'
  run()
}
$('weight').oninput=()=>{ $('ratio').textContent=$('weight').value }
for (const id of ['kind','weight','limit']) $(id).onchange=()=>run()
$('export').onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
  a.download='quorum-'+report.query.symbol+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

$('upload').onclick=()=>$('file').click()
$('file').onchange=async()=>{
  const file=$('file').files[0]
  if (!file) return
  $('file').value=''
  try {
    if (file.size>600000 || !/\.(txt|md)$/i.test(file.name)) throw Error('Select a TXT or Markdown file up to 150,000 characters.')
    const text=await file.text()
    if (!text.trim() || text.length>150000 || text.includes('\0')) throw Error('Choose a nonempty text file up to 150,000 characters.')
    fileData={title:file.name.slice(0,150),text}
    $('kind').value='all'
    $('kind').options[0].textContent='Document'
    $('kind').disabled=$('company').disabled=true
    $('filename').textContent=fileData.title
    $('docbar').hidden=false
    $('upload').textContent='Replace file'
    run()
  } catch(e) { $('message').textContent=e.message }
}
$('remove').onclick=()=>{
  fileData=null
  $('kind').options[0].textContent=state.filings===false?'News only':'All sources'
  $('docbar').hidden=true
  $('kind').disabled=$('company').disabled=false
  $('upload').textContent='＋ Add document'
  run()
}

function connection() {
  $('status').textContent=state.sample?'Sample data':!state.forecast?'Preparing data':state.open==null?'Market hours unavailable':state.open?'Market open':'Market closed'
  $('feed-label').textContent=state.sample?'Demo workspace':'Alpaca / '+(state.data_feed || 'iex').toUpperCase()
  $('feed-detail').textContent=state.sample?'Invented companies & prices':!state.quoted?'Waiting for first quotes':'Checked '+new Date(state.quoted).toLocaleTimeString()+' · Every '+(state.refresh_seconds || 15)+'s'
  if (state.error) $('feed-detail').textContent=state.error+' / prices may be out of date'
  $('connect-data').hidden=!state.sample || state.public
}

async function refreshMarket() {
  try {
    const symbol = stock.symbol
    const {state:next, stock:latest} = await get('desk?symbol='+encodeURIComponent(symbol))
    if (!next.forecast || next.sample!==state.sample || latest.symbol!==symbol) return location.reload()
    if (stock.symbol!==symbol) return
    state=next
    stock=latest
    connection()
    profile()
  } catch {
    $('feed-detail').textContent='Connection interrupted / prices may be out of date'
  } finally {
    setTimeout(refreshMarket, (state?.sample ? 60 : state?.refresh_seconds || 15)*1000)
  }
}

async function start() {
  try {
    const requested=new URLSearchParams(location.search).get('symbol')?.toUpperCase()
    const data=await get('desk?directory=true&symbol='+encodeURIComponent(requested || ''))
    state=data.state
    document.documentElement.dataset.accounts=String(!!state.accounts)
    connection()
    if (!state.forecast) {
      $('loading').hidden=false
      $('loading').value=state.done
      $('message').textContent=state.error || state.status+' · '+Math.floor(state.done*100)+'% complete. First setup can take several minutes.'
      setTimeout(start,2500)
      return
    }
    stocks=data.companies
    stock=data.stock
    if (!stock) throw Error('Waiting for companies…')
    $('loading').hidden=true
    $('upload').hidden=state.public
    if (state.filings===false) {
      const prompts=[
        ['Stock moves','What does recent news say about the stock price and shares?'],
        ['Earnings','What do recent headlines say about earnings and revenue?'],
        ['Analyst views','What analyst ratings and price targets were reported?'],
        ['Products','What new products or services were announced?'],
        ['Growth & risks','What growth opportunities and risks are reported for this company?']
      ]
      if ($('q').value===$('q').defaultValue) $('q').value=prompts[0][1]
      document.querySelectorAll('[data-q]').forEach((button,i)=>{
        const [label,question]=prompts[i]
        button.textContent=label
        button.dataset.q=question
      })
      $('kind').querySelector('[value="filing"]').disabled=true
      $('kind').querySelector('[value="all"]').textContent='News only'
      $('kind').querySelector('[value="news"]').hidden=true
      $('coverage').innerHTML='<details><summary>News only &middot; About sources</summary><p>SEC filings are unavailable.'+(state.public?'':' Add a document or set SEC_CONTACT in .env and restart to include filings.')+'</p></details>'
    }
    profile()
    $('company').disabled=$('run').disabled=false
    if (requested && requested!==stock.symbol) {
      $('message').textContent=requested+' is unavailable. Showing '+stock.symbol+'. Choose a company or search to continue.'
      $('company').click()
    } else run()
    setTimeout(refreshMarket,(state.sample?60:state.refresh_seconds || 15)*1000)
  } catch(e) {
    $('message').textContent=e.message+' Retrying…'
    setTimeout(start,5000)
  }
}
document.addEventListener('click', e=>{
  if (!$('more').contains(e.target)) $('more').open=false
})
document.addEventListener('keydown', e=>{
  if (e.key==='Escape') $('more').open=false
})
if (/^#(stock-|home|stocks|money|record|news|crypto|ask)/.test(location.hash)) {
  location.replace('/index.html'+location.hash)
} else start()
