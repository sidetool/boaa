import { expect, it } from 'vitest';
import { legacySourceIdentity as ids } from './legacy-source-identity';

// Synthetic fixtures with literal expected IDs from the beta.8 manifest and reader key formats.
it('reproduces image and document release identities used by existing local archives', () => {
  expect(ids.imageSeries('서재:별')).toBe('local_series_6218a03b');
  expect(ids.imageRelease('서재:별', 'c:2')).toBe('local_series_release_273e8604');
  expect(ids.documentSeries('서재:별')).toBe('local_document_series_6218a03b');
  const source = ids.documentSource('sha256:01', '０１화.txt');
  expect(source).toBe('local_document_source_4a13555a');
  expect(ids.documentSource('sha256:01')).toBe('local_document_source_4fb80db3');
  expect(ids.documentChapter(source, 2, '3f9f08dc')).toBe('local_document_chapter_66797def');
});

it('reproduces stream document, text position and account reading-time identities', () => {
  expect(ids.comicStream('visit:2')).toBe('source_stream_1690e420');
  expect(ids.textWork('서재:별')).toBe('source_text_6218a03b');
  const chapter = ids.textChapter('서재:별', '화:2');
  const hash = ids.textHash('별\n\n🌙');
  expect(chapter).toBe('source_text_chapter_858b220d');
  expect(hash).toBe('3f9f08dc');
  expect(ids.textRevision(chapter, hash)).toBe('source_text_revision_53529641');
  expect(ids.textParagraph(chapter, hash, 2)).toBe('source_text_paragraph_e98c4069');
  expect(ids.readingSessions(undefined, '서재:별')).toBe('source_sessions_f547c5ca');
  expect(ids.readingSessions('account-a', '서재:별')).toBe('source_sessions_964f3630');
});
