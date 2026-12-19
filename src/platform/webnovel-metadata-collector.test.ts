import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPlatformWebNovelMetadataCollector,
  resolveSelfHostedWebNovelMetadataCollectorEndpoint,
} from './webnovel-metadata-collector';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function healthResponse() {
  return Response.json({
    status: 'ok',
    service: 'webnovel-metadata-collector',
    version: '0.1.0',
    api_version: 1,
    capabilities: {
      resolve: { version: 1 },
      batch_resolve: { version: 1, max_items: 50 },
      cover_ref: {
        version: 1,
        path: '/api/v1/covers/{cover_ref}',
        ttl_seconds: 300,
        max_bytes: 10485760,
        content_types: ['image/jpeg', 'image/png', 'image/webp'],
      },
      adult_auth: {
        version: 1,
        available: false,
        browser_presentation: 'remote_frame',
        platforms: [],
        direct_login_platforms: [],
      },
    },
  });
}

describe('self-hosted webnovel metadata collector endpoint', () => {
  it('derives the gateway from the existing API base instead of a proxy-specific hostname', () => {
    expect(
      resolveSelfHostedWebNovelMetadataCollectorEndpoint({
        backendMode: 'remote',
        apiBaseUrl: '/api',
        browserOrigin: 'https://boaa.example',
      }),
    ).toBe('https://boaa.example/api/integrations/webnovel-metadata');

    expect(
      resolveSelfHostedWebNovelMetadataCollectorEndpoint({
        backendMode: 'remote',
        apiBaseUrl: 'https://reader.example/custom-api/',
        browserOrigin: 'https://reader.example',
      }),
    ).toBe('https://reader.example/custom-api/integrations/webnovel-metadata');
  });

  it('keeps local browser builds on the explicit external companion mode', () => {
    expect(
      resolveSelfHostedWebNovelMetadataCollectorEndpoint({
        backendMode: 'local',
        apiBaseUrl: '/api',
        browserOrigin: 'http://127.0.0.1:1421',
      }),
    ).toBeUndefined();
  });

  it('rejects malformed or credential-bearing API bases', () => {
    expect(
      resolveSelfHostedWebNovelMetadataCollectorEndpoint({
        backendMode: 'remote',
        apiBaseUrl: 'https://user:password@reader.example/api',
        browserOrigin: 'https://reader.example',
      }),
    ).toBeUndefined();

    expect(
      resolveSelfHostedWebNovelMetadataCollectorEndpoint({
        backendMode: 'remote',
        apiBaseUrl: 'https://reader-api.example/api',
        browserOrigin: 'https://reader.example',
      }),
    ).toBeUndefined();
  });
});

describe('collector runtime selection', () => {
  it('keeps ordinary self-host browsers on same-origin cookie authentication', async () => {
    vi.stubEnv('VITE_READER_BACKEND', 'remote');
    vi.stubEnv('VITE_API_BASE_URL', '/api');
    vi.stubGlobal('location', { origin: 'https://boaa.example' });
    const fetchImpl = vi.fn<typeof fetch>(async () => healthResponse());
    vi.stubGlobal('fetch', fetchImpl);
    expect((await createPlatformWebNovelMetadataCollector().connect()).connectionState).toBe('connected');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://boaa.example/api/integrations/webnovel-metadata/health');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
  });
});
