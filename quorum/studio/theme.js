(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: light)');
  let theme = '';
  try { theme = localStorage.getItem('quorum-theme') || ''; } catch {}
  const dark = () => theme ? theme === 'dark' : !system.matches;
  function render() {
    if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
    const button = document.getElementById('theme');
    if (!button) return;
    const label = dark() ? 'Light' : 'Dark';
    button.textContent = label + ' mode';
    button.setAttribute('aria-label', 'Switch to ' + label.toLowerCase() + ' mode');
  }
  render();
  document.addEventListener('DOMContentLoaded', () => {
    render();
    document.getElementById('theme').onclick = () => {
      theme = dark() ? 'light' : 'dark';
      try { localStorage.setItem('quorum-theme', theme); } catch {}
      render();
    };
  });
  system.addEventListener('change', render);
  addEventListener('storage', e => { if (e.key === 'quorum-theme') { theme = e.newValue || ''; render(); } });
})();
