import 'fake-indexeddb/auto';
import { defaultSettings } from '../repositories/reader-defaults';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '../domain/hash';
import { runBrowserImportPipeline } from '../services/import/browser-import-pipeline';
import {
  getBookmarks,
  getChapters,
  getNovels,
  getParagraphs,
  getSettings,
  resetReaderDbForTests,
  saveBookmark,
  saveReadingPosition,
  saveSettings,
} from './db';
import { canStoreBookAssetBlobs } from './book-asset-binary';
import { exportBookSource } from './book-asset-store';
import { IndexedDbBackupRepository } from './indexeddb-backup-repository';
import { createEmptyVoiceCastingWorkspace } from '../providers/voice-casting';
import { getVoiceCastingWorkspace, saveVoiceCastingWorkspace } from './voice-casting-store';
import { getListeningPosition, saveListeningPosition } from './listening-position-store';
import { IndexedDbDocumentTextRepository } from './document-text-store';
import { BOOK_ASSET_STORES, type StoredBookAssetBlob } from './book-asset-schema';
import { openReaderDb } from './reader-database';
import { transactionDone } from './indexeddb-transaction';

const limitTestContentType = 'application/x-backup-limit-test';

async function addBackupAssets(count: number, prefix: string): Promise<void> {
  const records = await Promise.all(
    Array.from({ length: count }, async (_, index): Promise<StoredBookAssetBlob> => {
      const id = `${prefix}_${index}`;
      const blob = new Blob([id], { type: limitTestContentType });
      return {
        id,
        blob,
        contentHash: `sha256:${await sha256(id)}`,
        contentType: blob.type,
        byteLength: blob.size,
        createdAt: '2026-08-31T00:00:00.000Z',
      };
    }),
  );
  const db = await openReaderDb();
  const tx = db.transaction(BOOK_ASSET_STORES.blobs, 'readwrite');
  const done = transactionDone(tx);
  for (const record of records) tx.objectStore(BOOK_ASSET_STORES.blobs).put(record);
  await done;
}

function mockAssetSize(byteLength: number): void {
  // Exercise the production byte limit without allocating hundreds of MiB in a unit test.
  const originalSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!;
  vi.spyOn(Blob.prototype, 'size', 'get').mockImplementation(function (this: Blob) {
    return this.type === limitTestContentType ? byteLength : originalSize.call(this);
  });
}

const source = `제1화 시작

첫 번째 문단입니다.

두 번째 문단입니다.`;

async function importFixture() {
  const bytes = new TextEncoder().encode(source);
  return runBrowserImportPipeline({
    jobId: 'backup-import',
    fileName: 'backup-source.txt',
    buffer: bytes.buffer as ArrayBuffer,
    sourceBlob: new Blob([bytes], { type: 'text/plain' }),
    totalBytes: bytes.byteLength,
    encoding: 'utf-8',
    chapterSplitMode: 'mixed',
    onProgress: () => undefined,
    yieldControl: async () => undefined,
  });
}

async function rewriteManifest(archive: Blob, mutate: (manifest: Record<string, unknown>) => void): Promise<Blob> {
  const { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } = await import('@zip.js/zip.js');
  const source = new ZipReader(new BlobReader(archive));
  const output = new BlobWriter('application/zip');
  const target = new ZipWriter(output);
  try {
    for (const entry of await source.getEntries()) {
      if (entry.directory) continue;
      if (entry.filename === 'manifest.json') {
        const manifest = JSON.parse(await entry.getData(new TextWriter())) as Record<string, unknown>;
        mutate(manifest);
        await target.add(entry.filename, new TextReader(JSON.stringify(manifest)));
      } else {
        await target.add(entry.filename, new BlobReader(await entry.getData(new BlobWriter())));
      }
    }
    await target.close();
    return output.getData();
  } finally {
    await source.close();
  }
}

describe('IndexedDbBackupRepository', () => {
  beforeEach(async () => {
    await resetReaderDbForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retains exact original bytes through import, backup and restore when IndexedDB rejects Blob objects', async () => {
    const add = IDBObjectStore.prototype.add;
    const put = IDBObjectStore.prototype.put;
    const rejectBlob = (store: IDBObjectStore, value: { blob?: Blob }) => {
      if (store.name === BOOK_ASSET_STORES.blobs && value.blob instanceof Blob)
        throw new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError');
    };
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
      rejectBlob(this, value);
      return add.call(this, value, key);
    });
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      rejectBlob(this, value);
      return put.call(this, value, key);
    });

    const { novel } = await importFixture();
    const expected = new TextEncoder().encode(source);
    const original = await exportBookSource(novel.id);
    expect(original?.metadata.provenance).toBe('original');
    expect(new Uint8Array(await original!.blob.arrayBuffer())).toEqual(expected);
    const repository = new IndexedDbBackupRepository();
    const backup = await repository.exportBackup();
    await resetReaderDbForTests();
    await repository.restoreBackup(backup.blob, { defaultConflictResolution: 'replace' });
    const restored = await exportBookSource(novel.id);
    expect(restored?.blob.type).toBe('text/plain');
    expect(new Uint8Array(await restored!.blob.arrayBuffer())).toEqual(expected);
  });

  it('propagates a storage permission failure and rechecks after access is restored', async () => {
    const db = await openReaderDb();
    const denied = new DOMException('Storage is unavailable', 'SecurityError');
    vi.spyOn(db, 'transaction').mockImplementationOnce(() => {
      throw denied;
    });
    await expect(canStoreBookAssetBlobs(db)).rejects.toBe(denied);
    await expect(canStoreBookAssetBlobs(db)).resolves.toBe(true);
  });

  it('preserves a book created by another tab after preview and immediately before restore writes', async () => {
    const { novel } = await importFixture();
    const db = await openReaderDb();
    const add = db.transaction('novels', 'readwrite');
    const second = { ...novel, id: 'late-book', title: 'Backed up B' };
    add.objectStore('novels').add(second);
    await transactionDone(add);
    const repository = new IndexedDbBackupRepository();
    const { blob } = await repository.exportBackup();
    const edit = db.transaction('novels', 'readwrite');
    edit.objectStore('novels').delete(second.id);
    edit.objectStore('novels').put({ ...novel, title: 'Existing A' });
    await transactionDone(edit);
    expect((await repository.inspectBackup(blob)).conflicts.map(({ bookId }) => bookId)).toEqual([novel.id]);

    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === 'backup_restore_runs' && value.status === 'validated') {
        db.transaction('novels', 'readwrite')
          .objectStore('novels')
          .add({ ...second, title: 'New B' });
      }
      return put.call(this, value, key);
    });
    await expect(
      repository.restoreBackup(blob, {
        defaultConflictResolution: 'skip',
        conflictResolutions: { [novel.id]: 'replace' },
      }),
    ).resolves.toMatchObject({ restoredBooks: 1, skippedBooks: 1, copiedBooks: 0 });
    expect((await getNovels()).map(({ title }) => title).sort()).toEqual([novel.title, 'New B'].sort());
  });

  it('restores a legacy backup archive with unchanged book identities and source bytes', async () => {
    const imported = await importFixture();
    const repository = new IndexedDbBackupRepository();
    const backup = await repository.exportBackup();
    const legacy = await rewriteManifest(backup.blob, (manifest) => {
      manifest.format = 'noveldesk-backup';
    });
    await resetReaderDbForTests();
    await expect(repository.restoreBackup(legacy, { defaultConflictResolution: 'replace' })).resolves.toMatchObject({
      restoredBooks: 1,
    });
    expect((await getNovels())[0].id).toBe(imported.novel.id);
    expect(await exportBookSource(imported.novel.id)).toBeDefined();
  });

  it('rejects a ZIP when the preview omits a catalog book', async () => {
    const { novel } = await importFixture();
    const repository = new IndexedDbBackupRepository();
    const backup = await repository.exportBackup();
    const incomplete = await rewriteManifest(backup.blob, (manifest) => {
      manifest.books = [];
    });
    await expect(repository.inspectBackup(incomplete)).rejects.toThrow('book list does not match');
    await expect(repository.restoreBackup(incomplete, { defaultConflictResolution: 'skip' })).rejects.toThrow(
      'book list does not match',
    );
    expect((await getNovels()).map(({ id }) => id)).toEqual([novel.id]);
  });

  it('round-trips exactly 500 ZIP entries and rejects 501 before writing any ZIP data', async () => {
    const imported = await importFixture();
    const repository = new IndexedDbBackupRepository();
    const initial = await repository.exportBackup();
    await addBackupAssets(499 - initial.manifest.entries.length, 'entry_limit');
    const atLimit = await repository.exportBackup();
    expect(atLimit.manifest.entries).toHaveLength(499); // Plus manifest.json.
    await expect(repository.inspectBackup(atLimit.blob)).resolves.toMatchObject({
      manifest: { books: [expect.objectContaining({ id: imported.novel.id })] },
    });

    await addBackupAssets(1, 'over_limit');
    const { ZipWriter } = await import('@zip.js/zip.js');
    const writeEntry = vi.spyOn(ZipWriter.prototype, 'add');
    const readBlob = vi.spyOn(Blob.prototype, 'arrayBuffer');
    await expect(repository.exportBackup()).rejects.toThrow('500개');
    expect(writeEntry).not.toHaveBeenCalled();
    expect(readBlob).not.toHaveBeenCalled();
    writeEntry.mockRestore();
    readBlob.mockRestore();

    await resetReaderDbForTests();
    await expect(
      repository.restoreBackup(atLimit.blob, { defaultConflictResolution: 'replace' }),
    ).resolves.toMatchObject({
      restoredBooks: 1,
    });
    expect(await exportBookSource(imported.novel.id)).toBeDefined();
  });

  it('rejects oversized assets before hashing or writing ZIP entries', async () => {
    await addBackupAssets(1, 'size_limit');
    mockAssetSize(256 * 1024 * 1024 + 1);
    const { ZipWriter } = await import('@zip.js/zip.js');
    const writeEntry = vi.spyOn(ZipWriter.prototype, 'add');
    const readBlob = vi.spyOn(Blob.prototype, 'arrayBuffer');
    await expect(new IndexedDbBackupRepository().exportBackup()).rejects.toThrow('256MiB');
    expect(writeEntry).not.toHaveBeenCalled();
    expect(readBlob).not.toHaveBeenCalled();
  });

  it('includes manifest UTF-8 bytes in the size limit before writing ZIP entries', async () => {
    const repository = new IndexedDbBackupRepository();
    const initial = await repository.exportBackup();
    const jsonBytes = initial.manifest.entries.reduce((total, entry) => total + entry.byteLength, 0);
    await addBackupAssets(1, '목록_크기');
    // Stores + asset fit exactly; manifest.json pushes the archive over the restore limit.
    mockAssetSize(256 * 1024 * 1024 - jsonBytes);
    const { ZipWriter } = await import('@zip.js/zip.js');
    const writeEntry = vi.spyOn(ZipWriter.prototype, 'add');
    await expect(repository.exportBackup()).rejects.toThrow('256MiB');
    expect(writeEntry).not.toHaveBeenCalled();
  });

  it('round-trips source, normalized content, annotations, position and settings', async () => {
    const imported = await importFixture();
    const [novel] = await getNovels();
    const [chapter] = await getChapters(novel.id);
    const [paragraph] = await getParagraphs(chapter.id);
    await saveBookmark({
      id: 'bookmark_backup',
      novelId: novel.id,
      chapterId: chapter.id,
      paragraphId: paragraph.id,
      label: '백업 위치',
      progress: 0.5,
      scrollTop: 120,
      createdAt: '2026-07-13T00:00:00.000Z',
    });
    await saveReadingPosition({
      novelId: novel.id,
      chapterId: chapter.id,
      paragraphId: paragraph.id,
      paragraphIndex: paragraph.index,
      chapterProgress: 0.5,
      scrollTop: 120,
    });
    await saveSettings({ ...(await getSettings()), theme: 'sepia', fontSize: 21 });
    await saveListeningPosition({
      bookId: novel.id,
      chapterId: chapter.id,
      contentRevisionId: novel.activeContentRevisionId!,
      queueItemFingerprint: 'queue_backup',
      settingsFingerprint: 'settings_backup',
      anchor: {
        kind: 'reflowable_text',
        paragraphId: paragraph.id,
        startOffset: 2,
        endOffset: 6,
        reader: {
          bookId: novel.id,
          contentRevisionId: novel.activeContentRevisionId!,
          sectionId: chapter.id,
          blockId: paragraph.id,
          blockIndex: paragraph.index,
          offset: 2,
        },
      },
    });
    const voiceCasting = createEmptyVoiceCastingWorkspace({
      bookId: novel.id,
      contentRevisionId: novel.activeContentRevisionId!,
      storageRevision: 1,
    });
    await saveVoiceCastingWorkspace({ workspace: voiceCasting, expectedStorageRevision: 0 });
    const textRepository = new IndexedDbDocumentTextRepository();
    await textRepository.saveOrderOverride({
      id: 'reading-order-backup',
      bookId: novel.id,
      pageIndex: 3,
      pageHash: 'page-hash',
      sourceRevisionId: 'revision-backup',
      orderedBlockFingerprints: ['second', 'first'],
      excludedBlockFingerprints: ['footer'],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    });

    const repository = new IndexedDbBackupRepository();
    const exported = await repository.exportBackup();
    expect(exported.manifest.books).toEqual([
      expect.objectContaining({ id: imported.novel.id, title: imported.novel.title }),
    ]);
    expect(exported.manifest.entries.some((entry) => entry.path.startsWith('assets/'))).toBe(true);
    expect(exported.manifest.entries.some((entry) => entry.path === 'stores/accepted_speaker_provenance.json')).toBe(
      true,
    );

    await resetReaderDbForTests();
    const inspection = await repository.inspectBackup(exported.blob);
    expect(inspection.conflicts).toEqual([]);
    const restored = await repository.restoreBackup(exported.blob, { defaultConflictResolution: 'replace' });

    expect(restored).toMatchObject({ restoredBooks: 1, skippedBooks: 0, copiedBooks: 0 });
    const [restoredNovel] = await getNovels();
    expect(restoredNovel).toMatchObject({ id: novel.id, sourceAssetId: expect.any(String) });
    expect(await getBookmarks(novel.id)).toEqual([expect.objectContaining({ id: 'bookmark_backup' })]);
    expect(await getSettings()).toMatchObject({ theme: defaultSettings.theme, fontSize: defaultSettings.fontSize });
    expect(await getListeningPosition(novel.id)).toMatchObject({
      queueItemFingerprint: 'queue_backup',
      anchor: { kind: 'reflowable_text', startOffset: 2, endOffset: 6 },
    });
    expect(await getVoiceCastingWorkspace(novel.id)).toEqual(voiceCasting);
    expect(await textRepository.getOrderOverride(novel.id, 3)).toMatchObject({
      id: 'reading-order-backup',
      orderedBlockFingerprints: ['second', 'first'],
      excludedBlockFingerprints: ['footer'],
    });
    const restoredSource = await exportBookSource(novel.id);
    expect(restoredSource?.metadata.contentHash).toBe(novel.sourceContentHash);
    expect(`sha256:${await sha256((await restoredSource!.blob.arrayBuffer()) as ArrayBuffer)}`).toBe(
      novel.sourceContentHash,
    );
  });

  it('supports skip, replace and copy conflict policies', async () => {
    await importFixture();
    const [original] = await getNovels();
    await saveVoiceCastingWorkspace({
      workspace: createEmptyVoiceCastingWorkspace({
        bookId: original.id,
        contentRevisionId: original.activeContentRevisionId!,
        storageRevision: 1,
      }),
      expectedStorageRevision: 0,
    });
    const repository = new IndexedDbBackupRepository();
    const exported = await repository.exportBackup();

    expect((await repository.inspectBackup(exported.blob)).conflicts).toHaveLength(1);
    await expect(repository.restoreBackup(exported.blob, { defaultConflictResolution: 'skip' })).resolves.toMatchObject(
      { restoredBooks: 0, skippedBooks: 1 },
    );
    expect(await getNovels()).toHaveLength(1);

    const copied = await repository.restoreBackup(exported.blob, { defaultConflictResolution: 'copy' });
    expect(copied).toMatchObject({ restoredBooks: 1, copiedBooks: 1 });
    const novels = await getNovels();
    expect(novels).toHaveLength(2);
    const copiedNovel = novels.find((novel) => novel.id !== original.id)!;
    expect(copiedNovel.title).toContain('복사본');
    expect(await exportBookSource(copiedNovel.id)).toEqual(
      expect.objectContaining({ metadata: expect.objectContaining({ bookId: copiedNovel.id }) }),
    );
    expect(await getVoiceCastingWorkspace(copiedNovel.id)).toBeUndefined();

    await expect(
      repository.restoreBackup(exported.blob, { defaultConflictResolution: 'replace' }),
    ).resolves.toMatchObject({ restoredBooks: 1, skippedBooks: 0 });
    expect(await getNovels()).toHaveLength(2);
  });

  it('rejects an archive whose manifest hash does not match an entry', async () => {
    await importFixture();
    const repository = new IndexedDbBackupRepository();
    const exported = await repository.exportBackup();
    const tampered = await rewriteManifest(exported.blob, (manifest) => {
      const entries = manifest.entries as Array<Record<string, unknown>>;
      entries[0].contentHash = 'sha256:tampered';
    });

    await expect(repository.inspectBackup(tampered)).rejects.toThrow('integrity check failed');
  });
});
