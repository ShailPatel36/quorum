import { useEffect, useRef } from 'react';

/** One TradingView widget. Their terms ask for the credit line to stay. */
export function Live({ kind, set, tall, dark, label, href = 'https://www.tradingview.com/' }: { kind: string; set: object; tall: number; dark: boolean; label: string; href?: string }) {
  const box = useRef<HTMLDivElement>(null), config = JSON.stringify({ ...set, width: '100%', height: tall, locale: 'en', colorTheme: dark ? 'dark' : 'light', theme: dark ? 'dark' : 'light', isTransparent: false });
  useEffect(() => { const el = box.current!, wait = setTimeout(() => { const at = document.createElement('div'), s = document.createElement('script'); at.className = 'tradingview-widget-container__widget'; s.src = `https://s3.tradingview.com/external-embedding/embed-widget-${kind}.js`; s.async = true; s.textContent = config; el.append(at, s); }, 0);
    return () => { clearTimeout(wait); el.textContent = ''; }; }, [kind, config]);
  return <div className="tv" role="region" aria-label={label} style={{ '--tall': tall + 'px' } as React.CSSProperties}><div className="tradingview-widget-container" ref={box} /><p className="credit"><a href={href} target="_blank" rel="noopener noreferrer nofollow">{label} by TradingView</a></p></div>;
}
