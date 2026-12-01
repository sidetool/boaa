import { vi } from 'vitest';
import type { ServerConfig } from '../../config.js';

export function testConfig(): ServerConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    databaseUrl: 'postgres://test:test@127.0.0.1:5432/test',
    redisUrl: 'redis://127.0.0.1:6379',
    dataDir: '.server-test-data',
    maxChunkBytes: 1024,
    maxUploadBytes: 1024 * 1024,
    staleUploadMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
    runMigrationsOnStart: false,
    defaultUserId: 'user_test',
    s3: {
      endpoint: 'http://127.0.0.1:9000',
      region: 'us-east-1',
      bucket: 'test',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      forcePathStyle: true,
    },
  };
}

export function capturedSyncEvent(params?: unknown[]): Record<string, unknown> {
  return {
    id: params?.[0],
    user_id: params?.[1],
    type: params?.[2],
    book_id: params?.[3],
    entity_id: params?.[4],
    payload: JSON.parse(String(params?.[5])),
    revision: JSON.parse(String(params?.[6])),
    created_at: params?.[7],
  };
}

/** A fixture job belongs to an active account. Let each scenario handle the claim and subsequent writes. */
export function mockProviderJobQuery(
  job: Record<string, unknown>,
  handle: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>,
) {
  return vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('select j.user_id from provider_jobs j where j.id=$1'))
      return { rows: params?.[0] === job.id ? [{ user_id: job.user_id }] : [] };
    return handle(sql, params);
  });
}
