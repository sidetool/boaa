import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { hasSecretLikeKey } from '../providers/server-provider-settings.js';
import type pg from 'pg';
import { AUDIOBOOK_QUOTA_BYTES, MAX_AUDIO_BYTES, AudiobookAudioStore } from './audiobook-audio.js';
import type { HostedBookObjectRow, ParsedHostedBackupArchive } from './hosted-backup-archive.js';

type Row = Record<string, unknown>;
const bookTables = ['speaker_generation_preferences', 'speaker_voice_bindings', 'speaker_analysis'] as const;
const childTables = ['saved_audiobook_items', 'speaker_generation_runs', 'speaker_voice_decisions'] as const;
const tables = ['saved_audiobooks', ...childTables, ...bookTables] as const;
type Table = (typeof tables)[number];

export type BackupNarration = Record<Table, Row[]>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const invalid = () => new Error('백업의 오디오북 자료를 확인할 수 없습니다.');
const wouldLoseRecording = () =>
  new Error(
    '이 백업으로 교체하면 현재 작품의 녹음이나 화자 설정이 사라집니다. ‘있는 책 그대로’나 ‘하나 더 추가’를 선택해 주세요.',
  );

export function parseBackupNarration(value: unknown): BackupNarration {
  if (!value || typeof value !== 'object') throw invalid();
  const result = value as BackupNarration;
  for (const table of tables) {
    const rows = result[table];
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw invalid();
  }
  if (Object.keys(result).some((key) => !tables.includes(key as Table))) throw invalid();
  if (
    result.saved_audiobooks.some((row) => hasSecretLikeKey(row.settings)) ||
    result.speaker_generation_preferences.some((row) => hasSecretLikeKey(row.value)) ||
    result.speaker_voice_bindings.some((row) => hasSecretLikeKey(row.model))
  )
    throw invalid();
  return result;
}

export async function readBackupNarration(
  client: pg.PoolClient,
  owner: string,
  books: string[],
  metadataLimit: number,
): Promise<BackupNarration> {
  let metadataBytes = 0;
  async function readRows(table: Table, where: string, params: unknown[]) {
    // The runner can retain hundreds of MiB of analysis. Check in PostgreSQL before bringing it into Node.
    const count = await client.query(
      `select coalesce(sum(octet_length(row_to_json(t)::text) + 1), 0) as bytes
      from ${table} t where ${where}`,
      params,
    );
    metadataBytes += Number(count.rows[0]?.bytes ?? 0);
    if (metadataBytes > metadataLimit) throw new Error('오디오북의 백업 메타데이터가 크기 한도를 넘습니다.');
    return (await client.query(`select * from ${table} where ${where}`, params)).rows;
  }

  const rows = {} as BackupNarration;
  const bookFilter = 'user_id=$1 and book_id=any($2::text[])';
  rows.saved_audiobooks = books.length
    ? await readRows('saved_audiobooks', bookFilter + " and status<>'deleting'", [owner, books])
    : [];
  const ids = rows.saved_audiobooks.map((row) => row.id);
  for (const table of childTables)
    rows[table] = ids.length ? await readRows(table, 'audiobook_id=any($1::uuid[])', [ids]) : [];
  for (const table of bookTables) rows[table] = books.length ? await readRows(table, bookFilter, [owner, books]) : [];
  return parseBackupNarration(rows);
}

function assetId(item: Row) {
  return `saved-audio:${item.audiobook_id}:${item.ordinal}`;
}

export async function describeBackupAudio(
  rows: BackupNarration,
  store: () => AudiobookAudioStore,
  signal?: AbortSignal,
) {
  const objects: HostedBookObjectRow[] = [];
  const jobs = new Map(rows.saved_audiobooks.map((j) => [j.id, j]));
  for (const item of rows.saved_audiobook_items) {
    if (item.status === 'dispatching' && Number(item.bytes) > 0)
      throw new Error('기존 녹음을 다시 만드는 중이에요. 작업이 끝난 뒤 백업해 주세요.');
    if (item.status !== 'ready') continue;
    signal?.throwIfAborted();
    const meta = await store()
      .metadata(String(item.audiobook_id), Number(item.ordinal))
      .catch(() => {
        throw new Error('저장한 오디오북의 음성 파일을 읽을 수 없어요. 파일을 확인한 뒤 백업해 주세요.');
      });
    if (meta.key !== item.cache_key || meta.bytes !== item.bytes) throw invalid();
    objects.push({
      id: assetId(item),
      storage_key: assetId(item),
      asset_kind: 'saved_audio',
      file_name: 'audio',
      content_type: meta.contentType,
      raw_text_hash: meta.hash,
      created_at: jobs.get(item.audiobook_id)!.created_at as Date,
      size_bytes: meta.bytes,
    });
  }
  return objects;
}

export async function loadBackupAudio(object: HostedBookObjectRow, store: AudiobookAudioStore) {
  const [, id, ordinal] = object.id.split(':');
  const audio = await store.get(id, Number(ordinal));
  if (!audio || audio.contentType !== object.content_type) throw invalid();
  // The ZIP writer verifies size and hash against the captured header even if a regeneration raced this export.
  return audio.data;
}

type BookResolution = ReadonlyMap<string, 'skip' | 'copy' | 'replace' | undefined>;

/** Validate ownership and referential membership before using any IDs from an uploaded archive. */
export function checkBackupNarration(parsed: ParsedHostedBackupArchive, owner: string, books: ReadonlySet<string>) {
  const rows = parsed.narration;
  const audioObjects = new Map(parsed.objects.filter((o) => o.asset_kind === 'saved_audio').map((o) => [o.id, o]));
  if (!rows) {
    if (audioObjects.size) throw invalid();
    return;
  }
  const jobs = new Set<string>();
  for (const table of ['saved_audiobooks', ...bookTables] as const) {
    for (const r of rows[table]) {
      if (r.user_id !== owner) throw new Error('cross_account_backup_restore_unsupported');
      if (typeof r.book_id !== 'string' || !books.has(r.book_id)) throw invalid();
      if (table === 'saved_audiobooks') {
        if (typeof r.id !== 'string' || !uuid.test(r.id) || jobs.has(r.id) || typeof r.fingerprint !== 'string')
          throw invalid();
        jobs.add(r.id);
      }
    }
  }
  for (const table of childTables) {
    for (const item of rows[table]) {
      if (!jobs.has(String(item.audiobook_id))) throw invalid();
      if (table !== 'saved_audiobook_items') continue;
      if (!Number.isSafeInteger(item.ordinal) || Number(item.ordinal) < 0) throw invalid();
      if (item.status !== 'ready') continue;
      const object = audioObjects.get(assetId(item));
      if (
        !object ||
        typeof item.cache_key !== 'string' ||
        !item.cache_key ||
        !/^audio\/[a-zA-Z0-9.+-]+$/.test(object.content_type) ||
        Number(object.size_bytes) !== item.bytes ||
        Number(item.bytes) <= 0 ||
        Number(item.bytes) > MAX_AUDIO_BYTES
      )
        throw invalid();
      audioObjects.delete(object.id);
    }
  }
  if (audioObjects.size) throw invalid();
}

/** Stale recordings may mention a removed chapter. A live chapter or revision must belong to the same book. */
export async function checkNarrationReferences(client: pg.PoolClient, parsed: ParsedHostedBackupArchive) {
  const rows = parsed.narration;
  if (!rows) return;
  const jobs = new Map(rows.saved_audiobooks.map((j) => [j.id, j]));
  const chapters = new Map<string, string>();
  const revisions = new Map<string, string>();
  const active = new Map((parsed.tables.get('library_books') ?? []).map((r) => [r.id, r.active_content_revision_id]));
  const archivedChapters = new Map((parsed.tables.get('chapters') ?? []).map((r) => [r.id, r.book_id]));
  function reference(ids: Map<string, string>, id: unknown, book: unknown) {
    if (typeof id !== 'string' || !id || typeof book !== 'string' || (ids.has(id) && ids.get(id) !== book))
      throw invalid();
    ids.set(id, book);
  }
  function chapter(job: Row, id: unknown) {
    if (job.content_revision === active.get(job.book_id) && archivedChapters.get(id) !== job.book_id) throw invalid();
    reference(chapters, id, job.book_id);
  }
  for (const job of rows.saved_audiobooks) {
    if (job.content_revision != null) reference(revisions, job.content_revision, job.book_id);
    const ids = (job.settings as Row)?.chapterIds;
    if (!Array.isArray(ids)) throw invalid();
    for (const id of ids) chapter(job, id);
  }
  for (const item of rows.saved_audiobook_items) chapter(jobs.get(item.audiobook_id)!, item.chapter_id);
  for (const run of rows.speaker_generation_runs) {
    if (!Array.isArray(run.chapter_ids)) throw invalid();
    for (const id of run.chapter_ids) chapter(jobs.get(run.audiobook_id)!, id);
  }
  for (const analysis of rows.speaker_analysis) reference(chapters, analysis.chapter_id, analysis.book_id);
  for (const [table, refs] of [
    ['chapters', chapters],
    ['book_content_revisions', revisions],
  ] as const) {
    if (!refs.size) continue;
    const existing = await client.query(`select id,book_id from ${table} where id=any($1::text[])`, [[...refs.keys()]]);
    for (const row of [...(parsed.tables.get(table) ?? []), ...existing.rows]) {
      if (refs.has(row.id as string) && refs.get(row.id as string) !== row.book_id) throw invalid();
    }
  }
}

/** Lock destination parents before checking for recordings added since the backup was made. */
export async function protectReplacedNarration(
  client: pg.PoolClient,
  owner: string,
  books: string[],
  parsed: ParsedHostedBackupArchive,
  store: () => AudiobookAudioStore,
) {
  // Match the owner → audiobook → book lock order of the generation and cleanup services.
  if (!books.length && !parsed.narration) return;
  await client.query('select id from users where id=$1 for update', [owner]);
  await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [`audiobook:${owner}`]);
  if (!books.length) return;
  await client.query('select id from library_books where user_id=$1 and id=any($2::text[]) order by id for update', [
    owner,
    books,
  ]);
  const current = (
    await client.query(
      "select id,book_id,fingerprint,status from saved_audiobooks where user_id=$1 and book_id=any($2::text[]) and status<>'deleting' order by id for update",
      [owner, books],
    )
  ).rows;
  const pins = (
    await client.query(
      'select book_id,analysis_key,speaker_id,voice_id,model from speaker_voice_bindings where user_id=$1 and book_id=any($2::text[]) and pinned for update',
      [owner, books],
    )
  ).rows;
  const archived = parsed.narration;
  if (!archived) {
    if (current.length || pins.length) throw wouldLoseRecording();
    return;
  }
  for (const pin of pins) {
    const saved = archived.speaker_voice_bindings.find(
      (r) =>
        r.pinned &&
        r.book_id === pin.book_id &&
        r.analysis_key === pin.analysis_key &&
        r.speaker_id === pin.speaker_id &&
        r.voice_id === pin.voice_id,
    );
    if (!saved || !isDeepStrictEqual(saved.model, pin.model)) throw wouldLoseRecording();
  }
  const archiveObjects = new Map(parsed.objects.filter((o) => o.asset_kind === 'saved_audio').map((o) => [o.id, o]));
  const archivedItems = new Map(archived.saved_audiobook_items.map((item) => [assetId(item), item]));
  for (const job of current) {
    const saved = archived.saved_audiobooks.find(
      (row) => row.book_id === job.book_id && row.fingerprint === job.fingerprint,
    );
    if (!saved || job.status === 'running' || job.status === 'pausing') throw wouldLoseRecording();
    const items = (
      await client.query(
        "select ordinal,status,cache_key from saved_audiobook_items where audiobook_id=$1 and status in ('ready','dispatching') for update",
        [job.id],
      )
    ).rows;
    for (const item of items) {
      const key = assetId({ audiobook_id: saved.id, ordinal: item.ordinal });
      if (
        item.status === 'dispatching' ||
        !archiveObjects.has(key) ||
        archivedItems.get(key)?.cache_key !== item.cache_key
      )
        throw wouldLoseRecording();
      try {
        const metadata = await store().metadata(job.id, item.ordinal);
        if (metadata.hash !== archiveObjects.get(key)!.raw_text_hash) throw wouldLoseRecording();
      } catch (error) {
        // An otherwise matching backup can repair a recording missing on this server.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
}

type Rekey = (value: unknown, maps: readonly ReadonlyMap<string, string>[]) => unknown;

async function insertRow(client: pg.PoolClient, table: Table, row: Row) {
  const keys = Object.keys(row);
  if (!keys.length || keys.some((k) => !/^[a-z][a-z0-9_]*$/.test(k))) throw invalid();
  // Select the named columns only so future schema defaults still apply to an older archive.
  const columns = keys.map((k) => `"${k}"`).join(',');
  const measuredColumns = keys
    .map((k) =>
      table === 'speaker_analysis' && k === 'bytes'
        ? "octet_length(coalesce(checkpoint::text,''))+octet_length(coalesce(result::text,''))+octet_length(coalesce(model_response,''))"
        : `"${k}"`,
    )
    .join(',');
  await client.query(
    `insert into ${table} (${columns}) select ${measuredColumns} from jsonb_populate_record(null::${table}, $1::jsonb)`,
    [JSON.stringify(row)],
  );
}

export async function restoreBackupNarration(
  client: pg.PoolClient,
  owner: string,
  parsed: ParsedHostedBackupArchive,
  resolutions: BookResolution,
  copies: ReadonlyMap<string, ReadonlyMap<string, string>>,
  rekey: Rekey,
  store: () => AudiobookAudioStore,
  stagedAudioIds: Set<string>,
  signal: AbortSignal,
) {
  const rows = parsed.narration;
  if (!rows) return 0;
  const jobs = new Map(
    rows.saved_audiobooks.filter((r) => resolutions.get(String(r.book_id)) !== 'skip').map((r) => [String(r.id), r]),
  );
  const ids = new Map([...jobs.keys()].map((id) => [id, randomUUID()]));
  const audioObjects = new Map(parsed.objects.filter((o) => o.asset_kind === 'saved_audio').map((o) => [o.id, o]));
  const bytes = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const item of rows.saved_audiobook_items)
    if (item.status === 'ready' && jobs.has(String(item.audiobook_id))) {
      const id = String(item.audiobook_id);
      bytes.set(id, (bytes.get(id) ?? 0) + Number(item.bytes));
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  if (jobs.size) {
    const usage = (
      await client.query(
        `select count(*)::int n, coalesce(sum(bytes),0) bytes, (select count(*) from saved_audiobook_items i join saved_audiobooks a on a.id=i.audiobook_id where a.user_id=$1 and i.status='dispatching') pending from saved_audiobooks where user_id=$1`,
        [owner],
      )
    ).rows[0];
    if (
      Number(usage.n) + jobs.size > 50 ||
      Number(usage.bytes) + Number(usage.pending) * MAX_AUDIO_BYTES + [...bytes.values()].reduce((a, b) => a + b, 0) >
        AUDIOBOOK_QUOTA_BYTES
    )
      throw new Error('복원할 오디오북이 서버의 음성 저장 한도를 넘습니다.');
  }
  let restored = 0;
  for (const table of tables)
    for (const source of rows[table]) {
      signal.throwIfAborted();
      const bookId = String(source.book_id ?? jobs.get(String(source.audiobook_id))?.book_id ?? '');
      if (!resolutions.has(bookId) || resolutions.get(bookId) === 'skip') continue;
      const copy = copies.get(bookId);
      const row = rekey(source, copy ? [copy, ids] : [ids]) as Row;
      if (source.user_id !== undefined) {
        row.user_id = owner;
        row.book_id = copy?.get(bookId) ?? bookId;
      }
      if (source.audiobook_id !== undefined) row.audiobook_id = ids.get(String(source.audiobook_id));
      if (table === 'speaker_analysis') row.bytes = 0; // insertRow measures the restored JSON in PostgreSQL.
      if (table === 'saved_audiobooks') {
        const id = String(source.id);
        row.id = ids.get(id);
        await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [`audiobook-restore:${row.id}`]);
        row.status = source.status === 'completed' ? 'completed' : 'paused';
        row.retry_at = null;
        row.bytes = bytes.get(id) ?? 0;
        row.completed_items = counts.get(id) ?? 0;
        if (copy) {
          row.fingerprint = `copy:${row.book_id}:${source.fingerprint}`;
          row.estimate = { ...(row.estimate as Row), fingerprint: row.fingerprint };
        }
      }
      if (table === 'saved_audiobook_items' && source.status === 'ready') {
        const key = assetId(source);
        const blob = parsed.assetBlobs.get(key);
        if (!blob || (blob instanceof Blob ? blob.size : blob.length) !== source.bytes) throw invalid();
        const data = blob instanceof Blob ? Buffer.from(await blob.arrayBuffer()) : blob;
        stagedAudioIds.add(String(row.audiobook_id));
        await store().put(String(row.audiobook_id), Number(row.ordinal), {
          data,
          contentType: audioObjects.get(key)!.content_type,
          key: String(row.cache_key),
        });
      }
      await insertRow(client, table, row);
      restored++;
    }
  if (rows.speaker_analysis.some((r) => resolutions.get(String(r.book_id)) !== 'skip')) {
    const used = await client.query('select coalesce(sum(bytes),0) bytes from speaker_analysis where user_id=$1', [
      owner,
    ]);
    if (Number(used.rows[0].bytes) > 512 * 1024 ** 2)
      throw new Error('복원할 화자 분석 기록이 서버의 저장 한도를 넘습니다.');
  }
  return restored;
}
