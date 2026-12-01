import { useState, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { defaultSettings } from '../repositories/reader-defaults';
import type { ReaderChromeProps } from '../features/reader/reader-chrome-contract';
import { UiNextReaderChrome } from './reader/UiNextReaderChrome';
import { Sheet, ActionList } from './components/primitives';
import { historyLayers, reopenHistoryLayer } from '../features/navigation/history-layers';
vi.mock('./components/primitives', async (original) => ({
  ...(await original<typeof import('./components/primitives')>()),
  Sheet: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
it('uses the reader-owned overflow state for toggle, Sheet dismissal and action completion', () => {
  const openSync = vi.fn();
  const props = {
    model: {
      novel: { id: 'book', title: '책' },
      chapter: { index: 1, title: '회차', paragraphCount: 10 },
      chapters: [{}],
      settings: defaultSettings,
    },
    screenHandle: { getActions: () => ({ openSync }) },
    chrome: {},
    search: { query: '' },
    mode: 'read',
    readingFlow: 'scroll',
  } as unknown as ReaderChromeProps;
  function Harness() {
    const [overflowOpen, onOverflowOpenChanged] = useState(false);
    return <UiNextReaderChrome {...props} overflowOpen={overflowOpen} onOverflowOpenChanged={onOverflowOpenChanged} />;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Harness />);
  });
  try {
    const toggle = () => renderer.root.findByProps({ 'aria-label': '리더 추가 메뉴' });
    act(() => toggle().props.onClick());
    expect(renderer.root.findByType(Sheet).props.open).toBe(true);
    act(() => renderer.root.findByType(Sheet).props.onClose());
    expect(toggle().props['aria-expanded']).toBe(false);
    act(() => toggle().props.onClick());
    const list = renderer.root.findByType(ActionList);
    act(() => {
      list.props.actions.find((entry: { id?: string }) => entry.id === 'sync').run();
      list.props.onDone();
    });
    expect(openSync).toHaveBeenCalledOnce();
    expect(toggle().props['aria-expanded']).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
});

it('registers the view sheet and overflow menu so browser Back closes them first', () => {
  const flushReadingSettings = vi.fn();
  const props = {
    model: {
      novel: { id: 'book', title: '책' },
      chapter: { index: 1, title: '회차', paragraphCount: 10 },
      chapters: [{}],
      settings: defaultSettings,
    },
    screenHandle: { getActions: () => ({ flushReadingSettings }) },
    chrome: {},
    search: { query: '' },
    mode: 'read',
    readingFlow: 'scroll',
  } as unknown as ReaderChromeProps;
  function Harness() {
    const [overflowOpen, onOverflowOpenChanged] = useState(false);
    return <UiNextReaderChrome {...props} overflowOpen={overflowOpen} onOverflowOpenChanged={onOverflowOpenChanged} />;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Harness />);
  });
  try {
    act(() => renderer.root.findByProps({ 'aria-label': '보기 설정 열기' }).props.onClick());
    expect(historyLayers().map((layer) => layer.id)).toEqual(['reader-view']);
    act(() => historyLayers()[0].dismiss());
    expect(flushReadingSettings).toHaveBeenCalledOnce();
    expect(historyLayers()).toEqual([]);
    act(() => expect(reopenHistoryLayer('reader-view')).toBe(true));
    expect(historyLayers().map((layer) => layer.id)).toEqual(['reader-view']);
  } finally {
    act(() => renderer.unmount());
  }
});
