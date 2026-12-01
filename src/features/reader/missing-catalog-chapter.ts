export const missingCatalogChapterMessage = '이 화가 목차에 없어요';

/** The complete catalog no longer contains the episode being read. */
export class MissingCatalogChapterError extends Error {
  constructor() {
    super(missingCatalogChapterMessage);
  }
}
