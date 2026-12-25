import { useEffect, useState } from 'react';
import type { State, Stock } from './data';

type Trade = { symbol: string; price: number; at: string };

export function useLiveStock(stock: Stock, state: State) {
  const [tick, setTick] = useState<Trade>();
  const [status, setStatus] = useState('Connecting');
  const { symbol } = stock;
  const enabled = !state.sample && !state.public;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false, retry = 0, socket: WebSocket, delay = 2000;
    function open() {
      const url = new URL('/api/stream/' + encodeURIComponent(symbol), location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onmessage = e => {
        if (stopped) return;
        const msg = JSON.parse(e.data);
        if (msg.type === 'polling') setStatus('Snapshot fallback');
        if (msg.type === 'connected' || msg.type === 'trade') {
          delay = 2000;
          setStatus('Stream connected');
        }
        if (msg.type === 'trade' && msg.price > 0 && Number.isFinite(Date.parse(msg.at))) {
          setTick(old => old?.symbol === symbol && Date.parse(old.at) > Date.parse(msg.at)
            ? old : { symbol, price: msg.price, at: msg.at });
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        setStatus('Snapshot fallback');
        retry = window.setTimeout(open, delay);
        delay = Math.min(30000, delay * 2);
      };
    }
    open();
    return () => { stopped = true; clearTimeout(retry); socket.close(); };
  }, [symbol, enabled]);
  if (!enabled || tick?.symbol !== symbol || Date.parse(tick.at) <= (Date.parse(stock.price_at || '') || 0)
      || Date.now() - Date.parse(tick.at) > 900000) return { stock, status };
  const day = stock.day == null ? null : tick.price * (1 + stock.day) / stock.price - 1;
  return { stock: { ...stock, price: tick.price, day, price_source: 'alpaca', price_at: tick.at, price_stale: false }, status };
}
