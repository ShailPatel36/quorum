// Companies you starred, kept in this browser only.
import { useSyncExternalStore } from 'react';

const KEY = 'quorum-watch';
const load = (): string[] => { try { const w = JSON.parse(localStorage.getItem(KEY) || ''); if (Array.isArray(w)) return w.filter(x => typeof x === 'string'); } catch { /* nothing saved, or storage is off */ } return []; };
let list = load();
const listeners = new Set<() => void>(), tell = () => listeners.forEach(f => f());
addEventListener('storage', e => { if (e.key === KEY || e.key === null) { list = load(); tell(); } });

/** Newest first. */
export const useWatch = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => list);
function flip(id: string) {
  list = list.includes(id) ? list.filter(x => x !== id) : [id, ...list];
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* still works until the page closes */ }
  tell();
}

export function Star({ id, name, words }: { id: string; name: string; words?: boolean }) {
  const on = useWatch().includes(id);
  return <button type="button" className={words ? 'star btn line-btn' : 'star'} aria-pressed={on} aria-label={`Watch ${name}`} title={on ? 'Remove from watchlist' : 'Add to watchlist'} onClick={() => flip(id)}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.200l2.700 5.600 6.100.8-4.500 4.200 1.100 6.100-5.400-3-5.400 3 1.100-6.100-4.500-4.200 6.100-.8z" /></svg>{words && (on ? 'Watching' : 'Watch')}</button>;
}
