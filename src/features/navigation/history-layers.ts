import { useLayoutEffect, useRef } from 'react';

/**
 * Screen-local menus and sheets that browser Back should close before it leaves the screen.
 * App-level panels are listed by App; these register only while they are open.
 */
export type HistoryLayer = { readonly id: string; readonly open: true; dismiss(): void };

const registered = new Map<symbol, HistoryLayer>();
/** Mounted menus that browser Forward can show again; the latest mount of an id wins. */
const reopeners = new Map<symbol, { id: string; reopen(): boolean }>();
const listeners = new Set<() => void>();
let snapshot: readonly HistoryLayer[] = [];

function changed() {
  snapshot = [...registered.values()];
  listeners.forEach((listener) => listener());
}

export function historyLayers(): readonly HistoryLayer[] {
  return snapshot;
}

export function subscribeHistoryLayers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows a closed menu again for browser Forward. False when it is not on screen or its target is gone. */
export function reopenHistoryLayer(id: string): boolean {
  const candidates = [...reopeners.values()].filter((entry) => entry.id === id);
  return candidates.at(-1)?.reopen() ?? false;
}

export function useHistoryLayer(id: string, open: boolean, dismiss: () => void, reopen?: () => boolean | void): void {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  const latestReopen = useRef(reopen);
  latestReopen.current = reopen;
  const reopenable = Boolean(reopen);
  useLayoutEffect(() => {
    if (!reopenable) return;
    const key = Symbol(id);
    reopeners.set(key, { id, reopen: () => latestReopen.current?.() !== false });
    return () => {
      reopeners.delete(key);
    };
  }, [id, reopenable]);
  useLayoutEffect(() => {
    if (!open) return;
    const key = Symbol(id);
    registered.set(key, { id, open: true, dismiss: () => latest.current() });
    changed();
    return () => {
      registered.delete(key);
      changed();
    };
  }, [id, open]);
}
