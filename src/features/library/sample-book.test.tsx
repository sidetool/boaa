import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import type { Novel, ParsedNovel } from '../../domain/types';
import { SampleBookButton } from '../../ui-next/library/SampleBookButton';
import { createSampleBookAdder, SampleBookError, type SampleBookDeps } from './sample-book';

function deps(overrides: Partial<SampleBookDeps> = {}) {
  const stored = new Map<string, Novel>();
  let count = 0;
  const value: SampleBookDeps = {
    create: vi.fn(async () => ({ novel: { id: `sample-${++count}`, title: '샘플' } }) as ParsedNovel),
    save: vi.fn(async (parsed: ParsedNovel) => {
      stored.set(parsed.novel.id, parsed.novel);
    }),
    getNovel: vi.fn(async (id: string) => stored.get(id)),
    refresh: vi.fn(async () => undefined),
    open: vi.fn(async () => undefined),
    notify: vi.fn(),
    ...overrides,
  };
  return { value, stored };
}

it('joins a second tap to the running request instead of saving another sample', async () => {
  let release!: () => void;
  const { value, stored } = deps({ refresh: vi.fn(() => new Promise<void>((resolve) => (release = resolve))) });
  const add = createSampleBookAdder(() => value);
  const first = add();
  const second = add();
  expect(second).toBe(first);
  await vi.waitFor(() => expect(value.refresh).toHaveBeenCalledOnce());
  release();
  await first;
  expect(stored.size).toBe(1);
  expect(value.open).toHaveBeenCalledOnce();
});

it('rejects a failed save so the empty library keeps its retry, then adds on the next tap', async () => {
  const { value, stored } = deps();
  vi.mocked(value.save).mockRejectedValueOnce(new Error('quota exceeded'));
  const add = createSampleBookAdder(() => value);
  await expect(add()).rejects.toBeInstanceOf(SampleBookError);
  expect(value.open).not.toHaveBeenCalled();
  await add();
  expect(stored.size).toBe(1);
  expect(value.open).toHaveBeenCalledOnce();
});

it('reuses the sample already saved when only the refresh failed', async () => {
  const { value, stored } = deps();
  vi.mocked(value.refresh).mockRejectedValueOnce(new Error('offline'));
  const add = createSampleBookAdder(() => value);
  await expect(add()).rejects.toThrow('샘플 작품을 넣지 못했어요. 다시 눌러 주세요.');
  await add();
  expect(value.create).toHaveBeenCalledOnce();
  expect(stored.size).toBe(1);
  expect(value.open).toHaveBeenCalledWith(expect.objectContaining({ id: 'sample-1' }));
});

it('reports a sample that was added but could not be opened without asking for a retry', async () => {
  const { value } = deps({ open: vi.fn().mockRejectedValue(new Error('reader failed')) });
  await expect(createSampleBookAdder(() => value)()).resolves.toBeUndefined();
  expect(value.notify).toHaveBeenCalledWith(
    '샘플 작품을 서재에 넣었지만 바로 열지 못했어요. 서재에서 열어 주세요.',
    'warning',
  );
});

let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('disables the button while adding and shows a failure beside it until the retry starts', async () => {
  let reject!: (cause: Error) => void;
  const add = vi
    .fn()
    .mockImplementationOnce(() => new Promise<void>((_, fail) => (reject = fail)))
    .mockResolvedValueOnce(undefined);
  act(() => {
    renderer = create(<SampleBookButton add={add} />);
  });
  const button = () => renderer!.root.findByType('button');
  act(() => button().props.onClick());
  expect(button().props.disabled).toBe(true);
  expect(button().children.join('')).toContain('샘플 작품 넣는 중…');
  act(() => button().props.onClick());
  expect(add).toHaveBeenCalledOnce();

  await act(async () => reject(new Error('샘플 작품을 넣지 못했어요. 다시 눌러 주세요.')));
  const alert = renderer!.root.findByProps({ role: 'alert' });
  expect(alert.children).toEqual(['샘플 작품을 넣지 못했어요. 다시 눌러 주세요.']);
  expect(button().props.disabled).toBe(false);
  expect(button().props['aria-describedby']).toBe(alert.props.id);

  await act(async () => button().props.onClick());
  expect(add).toHaveBeenCalledTimes(2);
  expect(renderer!.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
});
