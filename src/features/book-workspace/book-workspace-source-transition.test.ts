import { expect, it, vi } from 'vitest';
import { BookWorkspaceController } from './book-workspace-controller';
import {
  createBookWorkspaceTestHarness,
  testChapter,
  testNovel,
  testWorkspaceState,
} from './book-workspace-test-fixtures';

it('retains current reads and manual unreads when opening a prepared list with a newly saved episode', async () => {
  const novel = testNovel({ format: 'txt', activeContentRevisionId: 'revision' });
  const readAt = '2026-12-01T10:00:00Z';
  const before = [testChapter(1), testChapter(2, { documentSectionReadAt: readAt }), testChapter(3)];
  const remoteRead = '2026-12-01T12:00:00Z';
  const cached = [
    before[0],
    before[1],
    { ...before[2], documentSectionReadAt: remoteRead },
    testChapter(4, { documentSectionId: 'new' }),
  ];
  const h = createBookWorkspaceTestHarness({ novel, chapters: before });
  const controller = new BookWorkspaceController(
    h.ports,
    testWorkspaceState({
      view: 'reader',
      selectedNovel: novel,
      currentChapter: before[0],
      chapters: before,
    }),
  );
  const baseline = controller.captureChapterReadBaseline(novel.id);
  controller.setChapters([
    { ...before[0], documentSectionReadAt: readAt },
    { ...before[1], documentSectionReadAt: undefined },
    before[2],
  ]);
  await controller.openDocumentSection(novel, 'new', undefined, cached, undefined, baseline);
  const result = controller.getSnapshot();
  expect(result.chapters.map((chapter) => chapter.documentSectionReadAt)).toEqual([
    readAt,
    undefined,
    remoteRead,
    undefined,
  ]);
  expect(result.currentChapter).toBe(cached[3]);
});
it('source transitions stop waiting for persistence', async () => {
  const novel = testNovel({ format: 'txt', activeContentRevisionId: 'revision' });
  const chapters = [testChapter(1), testChapter(2, { documentSectionId: 'next' })];
  const h = createBookWorkspaceTestHarness({ novel, chapters });
  let saved!: () => void;
  h.ports.transition.flushReaderSession = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        saved = resolve;
      }),
  );
  const load = vi.spyOn(h.ports.adjacent, 'loadReaderArtifacts');
  const controller = new BookWorkspaceController(
    h.ports,
    testWorkspaceState({ view: 'reader', selectedNovel: novel, currentChapter: chapters[0], chapters }),
  );
  const recordOldChapter = controller.captureChapterReadCommit();
  const opening = controller.openDocumentSection(novel, 'next', undefined, chapters);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await opening;
  expect(controller.getSnapshot().currentChapter).toBe(chapters[1]);
  expect(load).toHaveBeenCalledWith(chapters[1].id, novel.id, { revision: 'revision', consume: true });
  saved();
  await opening;
  const readAt = '2026-12-01T10:00:00Z';
  recordOldChapter(chapters[0], novel.activeContentRevisionId, readAt);
  expect(controller.getSnapshot().chapters[0].documentSectionReadAt).toBe(readAt);
  expect(controller.getSnapshot().currentChapter).toBe(chapters[1]);
  expect(controller.getSnapshot().localReadingPosition).toBeUndefined();
});
