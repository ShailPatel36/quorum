// Only traverse history when the preceding entry belongs to Quorum.
(() => {
  const isApp = url => url.origin === location.origin && ['/', '/index.html'].includes(url.pathname)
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
        location.replace('/index.html#' + parent)
      }
      return
    }
    const link = e.target.closest('a[href]')
    if (!link || link.target || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const url = new URL(link.href)
    if (!isApp(url)) return
    if (location.pathname === '/index.html')
      history.replaceState({...history.state, scrollY}, '')
    if (url.pathname !== location.pathname) {
      try { sessionStorage.setItem('quorum-next', url.href) } catch {}
    }
  }, true)
})()
