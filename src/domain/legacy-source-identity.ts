import { hashSync, stableId } from './hash';

// Existing series manifests, stream positions and reading sessions refer to these exact keys.
export const legacySourceIdentity = {
  imageSeries(workKey: string) {
    return stableId('local_series', workKey, 20);
  },
  imageRelease(workKey: string, releaseKey: string) {
    return stableId('local_series_release', `${workKey}:${releaseKey}`, 20);
  },
  documentSeries(workKey: string) {
    return stableId('local_document_series', workKey, 20);
  },
  documentSource(contentHash: string, fileName?: string) {
    const seed = fileName === undefined ? contentHash : `${contentHash}:${fileName.normalize('NFKC')}`;
    return stableId('local_document_source', seed, 20);
  },
  documentChapter(sourceId: string, index: number, textHash: string) {
    return stableId('local_document_chapter', `${sourceId}:${index}:${textHash}`, 20);
  },
  comicStream(historyKey: string) {
    return stableId('source_stream', historyKey);
  },
  textWork(workId: string) {
    return stableId('source_text', workId);
  },
  textChapter(workId: string, episodeId: string) {
    return stableId('source_text_chapter', `${workId}:${episodeId}`);
  },
  textHash(text: string) {
    return hashSync(text);
  },
  textRevision(chapterId: string, textHash: string) {
    return stableId('source_text_revision', `${chapterId}:${textHash}`);
  },
  textParagraph(chapterId: string, textHash: string, index: number) {
    return stableId('source_text_paragraph', `${chapterId}:${textHash}:${index}`);
  },
  readingSessions(scope: string | undefined, workKey: string) {
    return stableId('source_sessions', JSON.stringify([scope ?? 'local', workKey]));
  },
};
