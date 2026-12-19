import { describe, expect, it } from 'vitest';
import {
  detectPlatformCapabilities,
  detectPlatformRuntime,
  resolveProviderExecutionRuntime,
} from '../platform/runtime';

describe('platform runtime detection', () => {
  it('keeps plain browser local mode separate from app shells', () => {
    expect(
      detectPlatformRuntime({
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      }).kind,
    ).toBe('browser');
  });

  it('keeps non-mobile WebViews on the web app even with an injected bridge', () => {
    expect(
      detectPlatformRuntime({
        __TAURI_INTERNALS__: {},
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      }),
    ).toMatchObject({ kind: 'browser', hasTauri: false, isMobileWebView: false });
  });

  it('recognizes the public Tauri v2 release flag', () => {
    const runtime = detectPlatformRuntime({
      isTauri: true,
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' },
    });

    expect(runtime).toMatchObject({
      kind: 'tauri-mobile',
      hasTauri: true,
      isMobileWebView: true,
    });
  });

  it('recognizes the packaged Tauri production origin', () => {
    const runtime = detectPlatformRuntime({
      location: { hostname: 'tauri.localhost', protocol: 'http:' },
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15)' },
    });

    expect(runtime).toMatchObject({ kind: 'tauri-mobile', hasTauri: true });
  });

  it('treats external server pages as web pages even when the Tauri bridge is injected', () => {
    expect(
      detectPlatformRuntime({
        __TAURI_INTERNALS__: {},
        location: { hostname: 'reader.example', protocol: 'https:' },
        navigator: { userAgent: 'Android 15' },
      }),
    ).toMatchObject({ kind: 'browser', hasTauri: false });
    expect(
      detectPlatformRuntime({
        __TAURI_INTERNALS__: {},
        location: { hostname: '127.0.0.1', protocol: 'http:', port: '48888' },
        navigator: { userAgent: 'Android 15' },
      }),
    ).toMatchObject({ kind: 'browser', hasTauri: false });
  });

  it('recognizes Android Tauri WebView', () => {
    const runtime = detectPlatformRuntime({
      __TAURI__: {},
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
      },
    });

    expect(runtime).toMatchObject({
      kind: 'tauri-mobile',
      hasTauri: true,
      isMobileWebView: true,
    });
  });

  it('recognizes iPad Tauri WebView', () => {
    expect(
      detectPlatformRuntime({
        __TAURI_INTERNALS__: {},
        navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' },
      }).kind,
    ).toBe('tauri-mobile');
  });
});

describe('provider execution runtime selection', () => {
  it('uses the hosted server provider runtime for full remote mode', () => {
    expect(
      resolveProviderExecutionRuntime({
        backendMode: 'remote',
        platformKind: 'browser',
        hasRemoteApiClient: true,
        hasSyncApiClient: true,
      }),
    ).toBe('server');
  });

  it('uses the connected server provider runtime for local sync mode', () => {
    expect(
      resolveProviderExecutionRuntime({
        backendMode: 'local',
        platformKind: 'browser',
        hasRemoteApiClient: false,
        hasSyncApiClient: true,
      }),
    ).toBe('server');

    expect(
      resolveProviderExecutionRuntime({
        backendMode: 'local',
        platformKind: 'tauri-mobile',
        hasRemoteApiClient: false,
        hasSyncApiClient: true,
      }),
    ).toBe('server');
  });

  it('uses the Android secure-store provider runtime for Tauri mobile without a server', () => {
    expect(
      resolveProviderExecutionRuntime({
        backendMode: 'local',
        platformKind: 'tauri-mobile',
        hasRemoteApiClient: false,
        hasSyncApiClient: false,
      }),
    ).toBe('native');
  });

  it('does not expose direct local cloud provider controls in plain browser without a server', () => {
    expect(
      resolveProviderExecutionRuntime({
        backendMode: 'local',
        platformKind: 'browser',
        hasRemoteApiClient: false,
        hasSyncApiClient: false,
      }),
    ).toBe('none');
  });
});

describe('platform capability detection', () => {
  it('reports only capabilities exposed by the current web runtime', () => {
    const runtime = detectPlatformRuntime({ navigator: { userAgent: 'Browser' } });
    expect(
      detectPlatformCapabilities(runtime, {
        navigator: {
          userAgent: 'Browser',
          mediaSession: {},
          wakeLock: { request: () => undefined },
        },
        screen: { orientation: { lock: () => undefined } },
      }),
    ).toEqual({
      appLifecycle: false,
      hardwareBackNavigation: false,
      mediaSession: true,
      backgroundAudio: false,
      wakeLock: true,
      orientationLock: true,
      brightnessControl: false,
      volumeKeyNavigation: false,
      nativeFileSave: false,
    });
  });

  it('keeps native-only controls disabled until an adapter implements them', () => {
    const runtime = detectPlatformRuntime({
      __TAURI_INTERNALS__: {},
      navigator: { userAgent: 'Windows' },
    });
    expect(detectPlatformCapabilities(runtime, { navigator: { userAgent: 'Windows' } })).toMatchObject({
      appLifecycle: false,
      hardwareBackNavigation: false,
      backgroundAudio: false,
      brightnessControl: false,
      volumeKeyNavigation: false,
      nativeFileSave: false,
    });
  });

  it('exposes lifecycle and hardware-back boundaries for the Android shell', () => {
    const runtime = detectPlatformRuntime({
      __TAURI_INTERNALS__: {},
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) Mobile' },
    });

    expect(detectPlatformCapabilities(runtime, { navigator: { userAgent: 'Android' } })).toMatchObject({
      appLifecycle: true,
      hardwareBackNavigation: true,
    });
  });
});
