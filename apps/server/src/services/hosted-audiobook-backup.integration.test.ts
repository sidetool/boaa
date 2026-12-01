import path from 'node:path';
import type pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { integrityHash } from '@boaa/text-core/hash';
import type { PlainTTSRequest } from '../../../../src/providers/plain-tts';
import { AudiobookAudioStore } from './audiobook-audio.js';
import { AudiobookService } from './audiobook-service.js';
import {
  createHostedBackupStream,
  parseHostedBackupArchive,
  type HostedBackupStreamResult,
} from './hosted-backup-archive.js';
import { exportHostedBackup, restoreHostedBackup } from './hosted-backup-service.js';
import {
  POSTGRES_HARNESS_CLEANUP_TIMEOUT_MS,
  startPostgresIntegrationHarness,
  withPostgresSchema,
} from './id-v2-migration/postgres-integration-harness.js';
import { applyBookVoiceUpdates, bookBindingVersions } from './speaker-book-voices.js';
import { withImportPageFixture, type ImportPageFixture } from './testing/import-page-fixture.js';

const harness = await startPostgresIntegrationHarness();
afterAll(async () => harness?.stop(), POSTGRES_HARNESS_CLEANUP_TIMEOUT_MS);

const skipExisting = { defaultConflictResolution: 'skip' } as const;
const bookId = 'book_fixture';
const voiceId = 'fixture:voice';
const pin = {
  analysis_key: 'fixture-analysis',
  speaker_id: 'character-1',
  voice_id: voiceId,
  model: { providerId: 'fixture', revision: 'fixture' },
  pinned: true,
};

async function inLibrary<T>(label: string, operation: (pool: pg.Pool, fixture: ImportPageFixture) => Promise<T>) {
  return withPostgresSchema(harness!, label, (pool) =>
    withImportPageFixture(pool, (fixture) => operation(pool, fixture)),
  );
}

async function archiveBytes(result: HostedBackupStreamResult) {
  const [buffer] = await Promise.all([
    new Response(result.readable as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer(),
    result.completion,
  ]);
  return new Uint8Array(buffer);
}

function player(pool: pg.Pool, fixture: ImportPageFixture, user = fixture.config.defaultUserId) {
  const render = vi.fn(async (_chapter: string, request: PlainTTSRequest) => {
    const data = Buffer.from('RIFF synthetic ' + request.paragraphId);
    return { data, contentType: 'audio/wav', key: integrityHash(data) };
  });
  const store = new AudiobookAudioStore(path.join(fixture.config.dataDir, 'saved-audiobooks'));
  const service = new AudiobookService(
    pool,
    user,
    store,
    async () => ({
      revision: 'fixture',
      available: true,
      voices: [{ id: voiceId, label: 'Synthetic voice', lang: 'ko', providerName: 'Fixture', paid: true }],
    }),
    render,
    () => ({ status: 500, message: 'render failed' }),
  );
  return { service, render, store };
}

async function importBook(fixture: ImportPageFixture, text = '한 문장을 녹음합니다.') {
  await fixture.import(Buffer.from(text), false, bookId, {
    fileName: 'fixture.txt',
    contentType: 'text/plain',
  });
}

async function createPaidJob(pool: pg.Pool, service: AudiobookService) {
  const chapters = await pool.query<{ id: string }>('select id from chapters where book_id=$1', [bookId]);
  expect(chapters.rows).toHaveLength(1);
  const plan = await service.plan(bookId, {
    chapterIds: [chapters.rows[0]!.id],
    voiceId,
    modelRevision: 'fixture',
    chunking: 'sentence',
    footnotePlayback: 'skip',
    rules: [],
  });
  return service.create(plan, plan.estimate.fingerprint, true);
}

async function pinCharacter(pool: pg.Pool, fixture: ImportPageFixture, model = pin.model) {
  const owner = fixture.config.defaultUserId;
  const version = await bookBindingVersions(pool, owner, bookId, pin.analysis_key, [pin.speaker_id]);
  await applyBookVoiceUpdates(
    pool,
    owner,
    bookId,
    pin.analysis_key,
    [{ speakerId: pin.speaker_id, name: '인물', voiceId, model }],
    version,
  );
}

async function record(pool: pg.Pool, fixture: ImportPageFixture) {
  const { service, render, store } = player(pool, fixture);
  const job = await createPaidJob(pool, service);
  await service.tick();
  expect(render).toHaveBeenCalledTimes(1);
  const audio = await service.audio(job.id, 0);
  await pinCharacter(pool, fixture);
  return { audio, jobId: job.id, store };
}

async function storedPin(pool: pg.Pool, id: string) {
  return (
    await pool.query(
      'select analysis_key,speaker_id,voice_id,model,pinned from speaker_voice_bindings where book_id=$1',
      [id],
    )
  ).rows;
}

describe.skipIf(!harness)('hosted ZIP recordings and pinned voices', () => {
  it('restores actual playback to an empty library and a separate copy without synthesizing audio', async () => {
    const { zip, audio } = await inLibrary('narration_export', async (pool, fixture) => {
      await importBook(fixture);
      const { audio } = await record(pool, fixture);
      return { audio, zip: await archiveBytes(await exportHostedBackup(pool, fixture.config)) };
    });
    await inLibrary('narration_restore', async (pool, fixture) => {
      const { service, render, store } = player(pool, fixture);
      // Run real worker cleanup after audio lands on disk, while its database row is still uncommitted.
      const originalWrite = AudiobookAudioStore.prototype.put;
      const writing = vi.spyOn(AudiobookAudioStore.prototype, 'put').mockImplementationOnce(async function (
        this: AudiobookAudioStore,
        id,
        ordinal,
        bytes,
      ) {
        await originalWrite.call(this, id, ordinal, bytes);
        expect((await pool.query('select 1 from saved_audiobooks where id=$1', [id])).rowCount).toBe(0);
        expect(await service.tick()).toBe(false);
        expect(await store.get(id, ordinal)).toMatchObject(audio);
      });
      try {
        const staged = await parseHostedBackupArchive(new Blob([zip]), { assetDirectory: fixture.config.dataDir });
        await restoreHostedBackup(pool, fixture.config, staged, skipExisting);
        expect(writing).toHaveBeenCalledOnce();
      } finally {
        writing.mockRestore();
      }
      const [first] = await service.list(bookId);
      expect(first).toMatchObject({ status: 'completed', completedItems: 1 });
      expect(await service.audio(first!.id, 0)).toMatchObject(audio);
      expect(await storedPin(pool, bookId)).toEqual([pin]);
      expect(await store.find(pool, 'another_account', audio.key)).toBeUndefined();
      const foreignConfig = { ...fixture.config, defaultUserId: 'another_account' };
      await expect(restoreHostedBackup(pool, foreignConfig, zip, skipExisting)).rejects.toThrow();
      await expect(player(pool, fixture, 'another_account').service.audio(first!.id, 0)).rejects.toMatchObject({
        statusCode: 404,
      });

      await restoreHostedBackup(pool, fixture.config, zip, { defaultConflictResolution: 'copy' });
      const copiedBooks = await pool.query<{ id: string }>('select id from library_books where id<>$1', [bookId]);
      expect(copiedBooks.rows).toHaveLength(1);
      const copiedId = copiedBooks.rows[0]!.id;
      const [copy] = await service.list(copiedId);
      expect(copy).toMatchObject({ status: 'completed', completedItems: 1 });
      expect(copy!.id).not.toBe(first!.id);
      expect((await service.audio(copy!.id, 0)).data).toEqual(audio.data);
      const copiedChapter = await pool.query<{ id: string }>('select id from chapters where book_id=$1', [copiedId]);
      expect(await service.reader(copiedId, copiedChapter.rows[0]!.id, { id: copy!.id })).toMatchObject({
        items: [{ playable: { preparedAudio: { id: copy!.id, ordinal: 0, ready: true } } }],
      });
      expect(await storedPin(pool, copiedId)).toEqual([pin]);
      expect(await service.tick()).toBe(false);
      expect(render).not.toHaveBeenCalled();
      expect((await service.audio(first!.id, 0)).data).toEqual(audio.data);
    });
  }, 30_000);

  it('restores the ready portion of a queued paid job without restarting synthesis', async () => {
    const { zip, audio } = await inLibrary('partial_export', async (pool, fixture) => {
      await importBook(fixture, '첫 문장을 녹음합니다.\n\n두 번째 문장을 녹음합니다.');
      const { service } = player(pool, fixture);
      const job = await createPaidJob(pool, service);
      const audio = await service.resolve(job.id, 0);
      expect((await service.list(bookId))[0]).toMatchObject({ itemCount: 2, completedItems: 1, status: 'queued' });
      return { zip: await archiveBytes(await exportHostedBackup(pool, fixture.config)), audio };
    });
    await inLibrary('partial_restore', async (pool, fixture) => {
      await restoreHostedBackup(pool, fixture.config, zip, skipExisting);
      const { service, render } = player(pool, fixture);
      const [job] = await service.list(bookId);
      expect(job).toMatchObject({ status: 'paused', itemCount: 2, completedItems: 1 });
      expect(await service.audio(job!.id, 0)).toMatchObject(audio);
      expect(await service.tick()).toBe(false);
      expect(render).not.toHaveBeenCalled();
    });
  }, 30_000);

  it('only replaces an existing recording when the ZIP includes its newer audio and pinned model', async () => {
    await inLibrary('narration_replace', async (pool, fixture) => {
      await importBook(fixture, '첫 문장을 녹음합니다.\n\n두 번째 문장을 녹음합니다.');
      const { service } = player(pool, fixture);
      const job = await createPaidJob(pool, service);
      const first = await service.resolve(job.id, 0);
      await pinCharacter(pool, fixture);
      const backup = async () => archiveBytes(await exportHostedBackup(pool, fixture.config));
      const replace = (zip: Uint8Array) =>
        restoreHostedBackup(pool, fixture.config, zip, { defaultConflictResolution: 'replace' });

      const partial = await backup();
      await service.tick();
      const second = await service.audio(job.id, 1);
      await expect(replace(partial)).rejects.toThrow();
      expect(await service.audio(job.id, 1)).toMatchObject(second);

      const beforeNewModel = await backup();
      const model = { ...pin.model, revision: 'revised-model' };
      await pinCharacter(pool, fixture, model);
      await expect(replace(beforeNewModel)).rejects.toThrow();
      expect(await storedPin(pool, bookId)).toEqual([{ ...pin, model }]);

      const latest = await backup();
      expect(await replace(latest)).toMatchObject({ restoredBooks: 1 });
      const { service: restored, render, store } = player(pool, fixture);
      const [newJob] = await restored.list(bookId);
      expect(newJob).toMatchObject({ status: 'completed', completedItems: 2 });
      await restored.tick();
      expect(await restored.audio(newJob!.id, 0)).toMatchObject(first);
      expect(await restored.audio(newJob!.id, 1)).toMatchObject(second);
      expect(await storedPin(pool, bookId)).toEqual([{ ...pin, model }]);
      expect(await store.ids()).toEqual([newJob!.id]);
      expect(render).not.toHaveBeenCalled();
    });
  }, 30_000);

  it('rejects mixed-up chapter references between two works without changing their recordings', async () => {
    await inLibrary('narration_chapters', async (pool, fixture) => {
      await importBook(fixture);
      const otherBook = 'second_book';
      await fixture.import(Buffer.from('별개의 작품입니다.'), false, otherBook, {
        fileName: 'second.txt',
        contentType: 'text/plain',
      });
      const { audio, jobId } = await record(pool, fixture);
      const parsed = await parseHostedBackupArchive(await archiveBytes(await exportHostedBackup(pool, fixture.config)));
      const otherChapter = (await pool.query('select id from chapters where book_id=$1', [otherBook])).rows[0]!.id;
      for (const field of ['planned chapters', 'recorded chapter']) {
        const narration = structuredClone(parsed.narration!);
        if (field === 'planned chapters') {
          const settings = narration.saved_audiobooks[0]!.settings as Record<string, unknown>;
          settings.chapterIds = [otherChapter];
        } else {
          narration.saved_audiobook_items[0]!.chapter_id = otherChapter;
        }
        await expect(
          restoreHostedBackup(
            pool,
            fixture.config,
            { ...parsed, narration },
            {
              defaultConflictResolution: 'replace',
            },
          ),
        ).rejects.toThrow();
      }
      const { service } = player(pool, fixture);
      expect(await service.audio(jobId, 0)).toMatchObject(audio);
      expect(await service.list(otherBook)).toHaveLength(0);
    });
  }, 30_000);

  it('rolls back a replacement if pin restoration fails and refuses to export missing audio', async () => {
    await inLibrary('narration_files', async (pool, fixture) => {
      await importBook(fixture);
      const { jobId, audio, store } = await record(pool, fixture);
      const zip = await archiveBytes(await exportHostedBackup(pool, fixture.config));
      await pool.query(`create function fail_pin_restore() returns trigger language plpgsql as $$
        begin raise exception 'simulated pin storage failure'; end $$;
        create trigger fail_pin_restore before insert on speaker_voice_bindings
        for each row execute function fail_pin_restore()`);
      await expect(
        restoreHostedBackup(pool, fixture.config, zip, { defaultConflictResolution: 'replace' }),
      ).rejects.toThrow('simulated pin storage failure');
      expect(await storedPin(pool, bookId)).toEqual([pin]);
      const { service } = player(pool, fixture);
      await service.tick();
      expect(await service.audio(jobId, 0)).toMatchObject(audio);
      expect(await store.ids()).toEqual([jobId]);

      await store.remove(jobId);
      const exportWithoutAudio = async () => archiveBytes(await exportHostedBackup(pool, fixture.config));
      await expect(exportWithoutAudio()).rejects.toThrow();
    });
  }, 30_000);

  it('protects newer saved audio on legacy ZIP replacement and allows skipping the conflict', async () => {
    await inLibrary('legacy_narration', async (pool, fixture) => {
      await importBook(fixture);
      const beforeNarration = await archiveBytes(await exportHostedBackup(pool, fixture.config));
      const base = await parseHostedBackupArchive(beforeNarration);
      // A beta.8 ZIP predates the narration entry. Preserve its real book rows and source bytes.
      const legacy = await archiveBytes(
        createHostedBackupStream(
          {
            tables: base.tables,
            objects: base.objects,
            books: base.manifest.books,
            exportedAt: base.manifest.exportedAt,
            appVersion: '0.1.1-beta.8',
          },
          async (row) => fixture.objects.get(row.storage_key)!.bytes,
        ),
      );
      const { audio, jobId } = await record(pool, fixture);
      await expect(
        restoreHostedBackup(pool, fixture.config, legacy, { defaultConflictResolution: 'replace' }),
      ).rejects.toThrow();
      await expect(
        restoreHostedBackup(pool, fixture.config, beforeNarration, { defaultConflictResolution: 'replace' }),
      ).rejects.toThrow();
      await restoreHostedBackup(pool, fixture.config, legacy, { defaultConflictResolution: 'skip' });
      const { service, render } = player(pool, fixture);
      await service.tick();
      expect(await service.audio(jobId, 0)).toMatchObject(audio);
      expect(await storedPin(pool, bookId)).toEqual([pin]);
      expect(render).not.toHaveBeenCalled();

      await service.remove(jobId);
      await expect(
        restoreHostedBackup(pool, fixture.config, legacy, { defaultConflictResolution: 'replace' }),
      ).rejects.toThrow();
      expect(await storedPin(pool, bookId)).toEqual([pin]);
      await pool.query('delete from speaker_voice_bindings where book_id=$1', [bookId]);
      expect(
        await restoreHostedBackup(pool, fixture.config, legacy, { defaultConflictResolution: 'replace' }),
      ).toMatchObject({
        restoredBooks: 1,
      });
    });
  }, 30_000);
});
