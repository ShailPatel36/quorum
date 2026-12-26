// Only traverse history when the preceding entry belongs to Quorum.
(() => {
  const pages=document.documentElement.hasAttribute('data-pages')
  const isApp = url => pages ? url.origin===location.origin && url.pathname===location.pathname : url.origin === location.origin && ['/', '/index.html'].includes(url.pathname)
  const mark = back => history.replaceState({...history.state, quorumBack: back}, '')
  if (!history.state?.quorumBack) {
    let fromLink = false
    try {
      fromLink = sessionStorage.getItem('quorum-next') === location.href
      sessionStorage.removeItem('quorum-next')
    } catch {}
    mark(fromLink)
  }
  addEventListener('hashchange', () => {
    if (history.state?.quorumBack == null) mark(true)
  })
  document.addEventListener('click', e => {
    if (e.target.closest('.quorum-back')) {
      const nav = window.navigation
      const previous = nav?.entries()[nav.currentEntry.index - 1]
      if (previous?.url ? isApp(new URL(previous.url)) : history.state?.quorumBack) {
        history.back()
      } else {
        const parent = /^#(stock-|stocks\/)/.test(location.hash) ? 'stocks' : 'dashboard'
        location.replace((pages?'#':'/index.html#') + parent)
      }
      return
    }
    const link = e.target.closest('a[href]')
    if (!link || link.target || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const url = new URL(link.href)
    if (!isApp(url)) return
    if (pages || location.pathname === '/index.html')
      history.replaceState({...history.state, scrollY}, '')
    if (url.pathname !== location.pathname) {
      try { sessionStorage.setItem('quorum-next', url.href) } catch {}
    }
  }, true)
})()

// Share navigation between the standalone research desk and the market app.
;(() => {
  const studio = !document.getElementById('root')
  const base = studio ? '/index.html#' : '#'
  const items = [
    ['dashboard','Dashboard','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
    ['stocks','Stocks','M3 20h18M5 16v-5m7 5V4m7 12V8'],
    ['research','Research','M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1 5 6 6'],
    ['news','News','M4 4h16v16H4zM8 9h8M8 13h8M8 17h4'],
    ['crypto','Crypto','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7l4 5-4 5-4-5z'],
    ['money','Portfolio','M3 7h18v13H3zM9 7V4h6v3M3 12h18m-9 0v2'],
    ['funds','Money','M3 8h18l-9-5zM6 11v6m6-6v6m6-6v6M3 21h18'],
    ['journal','Journal','M5 3h14v18H5zM9 3v18m3-13h4m-4 4h4'],
    ['ask','Ask AI','M4 4h16v13H9l-5 4zM8 9h8m-8 4h4'],
    ['stocks/accuracy','Forecast accuracy','M3 18l6-7 4 3 8-10M15 4h6v6']
  ]
  const icon = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>'
  const rail = document.createElement('div')
  rail.className = 'q-rail'
  rail.innerHTML = '<a class="q-logo" aria-label="Quorum" href="'+base+'dashboard">'+icon('M20 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-7 2 8 8')+'<span>Quorum</span></a><nav aria-label="Workspace">'+
    items.map(([id,label,d],i)=>(i===5||i===8?'<hr>':'')+'<a title="'+label+'" aria-label="'+label+'" data-view="'+id+'" href="'+base+id+'">'+icon(d)+'<span>'+label+'</span></a>').join('')+
    '</nav><button type="button">'+icon('M14 6l-6 6 6 6')+'<span>Collapse sidebar</span></button>'
  const root = document.documentElement
  const toggle = rail.querySelector('button')
  function size(compact) {
    root.dataset.rail = compact ? 'compact' : 'open'
    toggle.setAttribute('aria-expanded',String(!compact))
    toggle.setAttribute('aria-label',toggle.title=compact?'Expand sidebar':'Collapse sidebar')
  }
  let compact=false
  try {compact=localStorage.getItem('quorum-sidebar')==='compact'} catch {}
  size(compact)
  toggle.onclick=()=>{
    size(root.dataset.rail==='open')
    try {localStorage.setItem('quorum-sidebar',root.dataset.rail)} catch {}
  }
  function highlight() {
    const key = location.hash.slice(1)
    const page = key.startsWith('research')?'research':studio?'research':key==='stocks/accuracy'?key:key.startsWith('stock')?'stocks':key.startsWith('journal')?'journal':key||'dashboard'
    for(const a of rail.querySelectorAll('[data-view]')){
      if(a.dataset.view===page)a.setAttribute('aria-current','page')
      else a.removeAttribute('aria-current')
      if(a.dataset.view==='research')a.href=root.hasAttribute('data-pages')?'#research'+(key.startsWith('stock-')?'-'+encodeURIComponent(key.slice(6)):''):studio?'#desk':key.startsWith('stock-')?'/?symbol='+encodeURIComponent(key.slice(6)):'/'
    }
  }
  document.body.prepend(rail)
  highlight()
  addEventListener('hashchange',highlight)
})()
