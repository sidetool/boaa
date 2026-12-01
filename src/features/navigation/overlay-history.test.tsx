import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { testNovel, testWorkspaceState } from '../book-workspace/book-workspace-test-fixtures';
import type { BookWorkspaceState } from '../book-workspace/book-workspace-contract';
import { setHomeActive } from '../../ui-next/home/route';
import { useHistoryLayer } from './history-layers';
import { useAppBrowserNavigation } from './useAppBrowserNavigation';

afterEach(() => {
  setHomeActive(false);
  vi.unstubAllGlobals();
});

/** Like a browser: popstate arrives after the call that moved history. */
function browser() {
  const entries: unknown[] = [null];
  let index = 0;
  const events = new EventTarget();
  const go = (delta: number) => {
    index = Math.max(0, Math.min(entries.length - 1, index + delta));
    const state = entries[index];
    queueMicrotask(() => {
      const event = new Event('popstate');
      Object.assign(event, { state });
      events.dispatchEvent(event);
    });
  };
  return {
    entries,
    index: () => index,
    history: {
      get state() {
        return entries[index];
      },
      pushState(value: unknown) {
        entries.splice(index + 1);
        entries.push(value);
        index++;
      },
      replaceState(value: unknown) {
        entries[index] = value;
      },
      back: () => go(-1),
      forward: () => go(1),
      go,
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
}

const novel = testNovel();

function setup(initial: Partial<BookWorkspaceState>) {
  const window = browser();
  vi.stubGlobal('window', window);
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
  let state = testWorkspaceState(initial);
  const importLayer = { id: 'import', open: false, dismiss: vi.fn() };
  const workspace = {
    getSnapshot: () => state,
    cancelNavigation: vi.fn(),
    setLibraryQuery: vi.fn(),
    setLibraryFilter: vi.fn(),
    setLibraryFavoritesOnly: vi.fn(),
    setLibrarySort: vi.fn(),
    setLibraryViewMode: vi.fn(),
    setChapterQuery: vi.fn(),
    setChapterReadFilter: vi.fn(),
    setChapterSort: vi.fn(),
    setView: vi.fn((view: BookWorkspaceState['view']) => {
      state = { ...state, view };
    }),
    openNovel: vi.fn(),
    returnToChapters: vi.fn(async () => {
      state = { ...state, view: 'chapters' };
    }),
    continueReading: vi.fn(),
  };
  const sources = { open: false, close: vi.fn() };
  let menu = { open: false, dismiss: vi.fn(), reopen: vi.fn() };
  function Menu() {
    useHistoryLayer('detail-more', menu.open, menu.dismiss, menu.reopen);
    return null;
  }
  function Harness() {
    useAppBrowserNavigation({
      enabled: true,
      state,
      workspace,
      sources,
      getNovel: async () => novel,
      layers: [importLayer],
      notify: vi.fn(),
    } as unknown as Parameters<typeof useAppBrowserNavigation>[0]);
    return <Menu />;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Harness />);
  });
  return {
    window,
    workspace,
    importLayer,
    update(next: Partial<BookWorkspaceState> = {}, layers: { importOpen?: boolean; menuOpen?: boolean } = {}) {
      state = { ...state, ...next };
      if (layers.importOpen !== undefined) importLayer.open = layers.importOpen;
      if (layers.menuOpen !== undefined) menu = { ...menu, open: layers.menuOpen };
      act(() => renderer.update(<Harness />));
    },
    menu: () => menu,
    async settle() {
      await act(async () => {
        for (let step = 0; step < 6; step++) await Promise.resolve();
      });
    },
    unmount: () => act(() => renderer.unmount()),
  };
}

it('keeps the book a finished import opened, and Back returns to where the import started', async () => {
  const h = setup({ view: 'library' });
  try {
    h.update({}, { importOpen: true });
    expect(h.window.entries).toHaveLength(2);
    // The import opens the new book while its sheet is still up, then closes the sheet.
    h.update({ view: 'chapters', selectedNovel: novel, novels: [novel] });
    h.update({}, { importOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(1);
    expect(h.window.entries).toHaveLength(2);
    expect(h.workspace.setView).not.toHaveBeenCalled();
    h.window.history.back();
    await h.settle();
    expect(h.workspace.setView).toHaveBeenLastCalledWith('library');
  } finally {
    h.unmount();
  }
});

it('cancelling or failing an import still closes only its sheet', async () => {
  const h = setup({ view: 'library' });
  try {
    h.update({}, { importOpen: true });
    h.update({}, { importOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(0);
    expect(h.workspace.setView).not.toHaveBeenCalled();
  } finally {
    h.unmount();
  }
});

it('browser Back closes a screen menu without reloading the detail underneath', async () => {
  const h = setup({ view: 'chapters', selectedNovel: novel, novels: [novel] });
  try {
    h.update({}, { menuOpen: true });
    expect(h.window.entries).toHaveLength(2);
    h.window.history.back();
    await h.settle();
    expect(h.menu().dismiss).toHaveBeenCalledOnce();
    h.update({}, { menuOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(0);
    expect(h.workspace.openNovel).not.toHaveBeenCalled();
    expect(h.workspace.cancelNavigation).not.toHaveBeenCalled();
    // Closing it from the screen also removes its entry, so the next Back leaves the detail.
    h.update({}, { menuOpen: true });
    h.update({}, { menuOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(0);
    expect(h.window.entries).toHaveLength(2);
    expect(h.workspace.openNovel).not.toHaveBeenCalled();
  } finally {
    h.unmount();
  }
});

it('a menu action that opens the reader keeps the detail as the Back destination', async () => {
  const h = setup({ view: 'chapters', selectedNovel: novel, novels: [novel] });
  try {
    h.update({}, { menuOpen: true });
    // The menu closes and the reader opens in the same update.
    h.update({ view: 'reader' }, { menuOpen: false });
    await h.settle();
    expect(h.window.entries).toHaveLength(2);
    expect(h.window.index()).toBe(1);
    h.window.history.back();
    await h.settle();
    expect(h.workspace.returnToChapters).toHaveBeenCalledOnce();
  } finally {
    h.unmount();
  }
});

it('a destination opened while the menu entry is going back is recorded after it', async () => {
  const h = setup({ view: 'chapters', selectedNovel: novel, novels: [novel] });
  try {
    h.update({}, { menuOpen: true });
    h.update({}, { menuOpen: false });
    // The reader finishes opening before the browser reports the menu entry's removal.
    h.update({ view: 'reader' });
    await h.settle();
    expect(h.workspace.cancelNavigation).not.toHaveBeenCalled();
    expect(h.window.entries).toHaveLength(2);
    expect(h.window.index()).toBe(1);
    h.window.history.back();
    await h.settle();
    expect(h.workspace.returnToChapters).toHaveBeenCalledOnce();
  } finally {
    h.unmount();
  }
});

it('Forward shows a menu closed by Back again, so every Back and Forward has a visible effect', async () => {
  const h = setup({ view: 'chapters', selectedNovel: novel, novels: [novel] });
  try {
    h.update({}, { menuOpen: true });
    h.window.history.back();
    await h.settle();
    h.update({}, { menuOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(0);
    h.window.history.forward();
    await h.settle();
    expect(h.menu().reopen).toHaveBeenCalledOnce();
    h.update({}, { menuOpen: true });
    await h.settle();
    expect(h.window.index()).toBe(1);
    expect(h.window.entries).toHaveLength(2);
    h.window.history.back();
    await h.settle();
    expect(h.menu().dismiss).toHaveBeenCalledTimes(2);
    h.update({}, { menuOpen: false });
    await h.settle();
    expect(h.window.index()).toBe(0);
    expect(h.workspace.openNovel).not.toHaveBeenCalled();
    expect(h.workspace.cancelNavigation).not.toHaveBeenCalled();
  } finally {
    h.unmount();
  }
});

it('Forward passes over a panel entry that cannot be shown again instead of stopping on the same screen', async () => {
  const h = setup({ view: 'library' });
  try {
    h.update({}, { importOpen: true });
    h.window.history.back();
    await h.settle();
    h.update({}, { importOpen: false });
    await h.settle();
    expect(h.importLayer.dismiss).toHaveBeenCalledOnce();
    expect(h.window.index()).toBe(0);
    h.window.history.forward();
    await h.settle();
    expect(h.window.index()).toBe(0);
    expect(h.workspace.setView).not.toHaveBeenCalled();
  } finally {
    h.unmount();
  }
});
