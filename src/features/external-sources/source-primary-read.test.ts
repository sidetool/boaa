import { expect, it, vi } from 'vitest';
import { sourceEpisodeNumber, sourcePrimaryRead } from './source-primary-read';
import { episode, sourceId, visit } from './source-command-test-fixtures';
import { externalItemKeyId } from '../../external-sources/contracts';
import type { ImportTaskView } from '../import/import-task-projection';
import type { ExternalSourceController } from './external-source-controller-contract';
it.each([
  ['1화', 0, undefined, 1],
  ['12화', 11, undefined, 12],
  ['12화', 8, undefined, 8],
  ['특별편', undefined, 7, 7],
  ['특별편', 0, 0, 1],
  ['제3화 장면 3', 2, undefined, 3],
] as const)('resolves %s with chapterNumber %s', (title, chapterNumber, sourceOrder, expected) => {
  expect(sourceEpisodeNumber({ title, release: { title, chapterNumber, sourceOrder } })).toBe(expected);
});
const connected = [
  {
    id: sourceId,
    title: '소스',
    kind: 'catalog',
    origin: 'plugin',
    connection: { state: 'connected', accountConnectionId: 'account' },
  },
] as ExternalSourceController['sources'];
const disconnected = [
  { ...connected[0], connection: { state: 'disconnected' } },
] as ExternalSourceController['sources'];
function controller() {
  return {
    items: [episode('two'), episode()],
    sources: connected,
    tasks: [],
    importBusy: false,
    importAndOpen: vi.fn(),
    openImported: vi.fn(),
    resumeCurrentWork: vi.fn(),
  } as unknown as ExternalSourceController;
}
it('offers the first source episode on first visit, and honors descending sort', async () => {
  const c = controller();
  const first = sourcePrimaryRead(c)!;
  expect(first).toMatchObject({ kind: 'first', episodeNumber: 1, item: { key: { remoteId: 'one' } }, busy: false });
  expect(first).not.toHaveProperty('label');
  await first.run();
  expect(c.importAndOpen).toHaveBeenCalledWith(c.items[1]);
  expect(sourcePrimaryRead(c, 'desc')?.item.key.remoteId).toBe('two');
});
it('prefers source history over sort and resumes even when the visited episode is not on this page', async () => {
  const c = {
    ...controller(),
    currentWorkVisit: {
      ...visit,
      lastReadAt: '2026-01-01',
      source: { ...visit.source, remoteId: 'missing' },
      lastReadRelease: { title: '5화', number: 5 },
    },
    canResumeCurrentWork: true,
  };
  const primary = sourcePrimaryRead(c)!;
  expect(primary).toMatchObject({ kind: 'continue', episodeTitle: '5화', episodeNumber: 5 });
  await primary.run();
  expect(c.resumeCurrentWork).toHaveBeenCalledOnce();
});
it('opens saved episodes normally and blocks duplicate opens while saving', async () => {
  const c = controller();
  const saved = {
    ...episode(),
    readingState: 'current' as const,
    localBookId: 'book',
    importState: 'imported' as const,
  };
  await sourcePrimaryRead({ ...c, items: [saved] })!.run();
  expect(c.openImported).toHaveBeenCalledWith(saved);
  const busy = sourcePrimaryRead({ ...c, openingItemKey: 'pending' })!;
  expect(busy.busy).toBe(true);
  await busy.run();
  expect(c.importAndOpen).not.toHaveBeenCalled();
});

it('waits instead of silently queueing when the first episode would download behind another download', async () => {
  for (const patch of [
    { importBusy: true },
    {
      tasks: [
        {
          id: 't',
          source: 'external_source',
          title: 'w',
          phase: 'queued',
          externalItemKey: externalItemKeyId(episode().key),
        },
      ] as ImportTaskView[],
    },
  ]) {
    const c = { ...controller(), ...patch };
    const primary = sourcePrimaryRead(c)!;
    expect(primary).toMatchObject({ kind: 'first', busy: true, waiting: patch.importBusy ? 'waiting' : 'downloading' });
    await primary.run();
    expect(c.importAndOpen).not.toHaveBeenCalled();
  }
  // Streaming does not need the importer.
  const stream = { ...controller(), importBusy: true, canStreamItem: () => true };
  const primary = sourcePrimaryRead(stream)!;
  expect(primary.busy).toBe(false);
  await primary.run();
  expect(stream.importAndOpen).toHaveBeenCalledWith(stream.items[1]);
});
it('offline or on another account opens only saved episodes, including a streamed visit saved since', async () => {
  const offline = { ...controller(), sources: disconnected };
  expect(sourcePrimaryRead(offline)).toBeUndefined();
  const saved = { ...episode(), localBookId: 'book', importState: 'imported' as const };
  const c = {
    ...controller(),
    sources: disconnected,
    items: [episode('two'), saved],
    currentWorkVisit: { ...visit, lastReadAt: '2026-01-01' },
    canResumeCurrentWork: true,
  };
  const primary = sourcePrimaryRead(c)!;
  expect(primary).toMatchObject({ kind: 'continue', busy: false });
  await primary.run();
  expect(c.resumeCurrentWork).not.toHaveBeenCalled();
  expect(c.openImported).toHaveBeenCalledWith(saved);
  const other = {
    ...controller(),
    sources: [{ ...connected[0], connection: { state: 'connected', accountConnectionId: 'other' } }],
  } as ExternalSourceController;
  expect(sourcePrimaryRead(other)).toBeUndefined();
});
