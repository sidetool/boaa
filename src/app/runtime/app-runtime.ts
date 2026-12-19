import { invalidateSharedParagraphPages } from '../../features/reader/shared-paragraph-pages';
import { invalidateReaderPositionPersistence } from '../../features/reader/reader-progress-controller';
import type { ComponentType } from 'react';
import type { SyncPanelProps } from '../../features/sync/sync-panel-contract';
import type { AIProvider } from '../../providers/ai';
import type { BookAnalysisWorkflowGateway } from '../../features/ai/book-analysis-workflow-gateway';
import type { NativeBookWorkflowBridge } from '../../features/ai/native-workflow/contracts';
import { RemoteBookAnalysisWorkflowGateway } from '../../features/ai/remote-book-analysis-workflow-gateway';
import {
  NativeProviderControlClient,
  RemoteProviderControlClient,
  type ProviderControlClient,
} from '../../providers/provider-control-client';
import { createReaderProviderRuntime, type ReaderProviderRuntime } from '../../providers/reader-provider-runtime';
import type { TTSProvider } from '../../providers/tts';
import type { TTSCacheGateway } from '../../features/tts/tts-cache-gateway';
import { createAppExtensionRuntime, type AppExtensionRuntime } from '../../extensions/app-extension-runtime';
import {
  detectPlatformRuntime,
  resolveProviderExecutionRuntime,
  type PlatformRuntimeInfo,
  type ProviderExecutionRuntimeKind,
} from '../../platform/runtime';
import { createPlatformSystemTTSProvider } from '../../platform/android/system-tts';
import { createReaderRuntime, type ReaderRuntime } from '../../repositories/reader-runtime';
import type {
  NativeAnalysisWorkflowRepository,
  ReaderRepository,
  RevisionPinnedReaderRepository,
} from '../../repositories/reader-repository';
import type { RemoteApiClient } from '../../services/remote/remote-api-client';
import { LazyNativeBookAnalysisWorkflowGateway, TauriNativeBookWorkflowBridge } from '../../platform/tauri';

export interface ProductLibraryNoticeProps {
  bookCount: number;
  busy: boolean;
  openBackup(): void;
  openStorage(): void;
}

export interface ProductLifecycleProps {
  busy: boolean;
  reading: boolean;
}

export interface AppRuntime {
  readonly dispose?: () => void;
  /** Optional product composition; omitted by mobile and self-host entrypoints. */
  readonly product?: {
    readonly kind: 'local-static';
    readonly StoragePanel: ComponentType;
    readonly SyncPanel: ComponentType<SyncPanelProps>;
    readonly LibraryNotice?: ComponentType<ProductLibraryNoticeProps>;
    readonly Lifecycle?: ComponentType<ProductLifecycleProps>;
    readonly onBackupExported?: (exportedAt: string) => void;
    readonly cloudVaultProvider?: import('../../cloud-vault/external-provider').CloudVaultExternalProvider;
  };
  readonly extensionRuntime: AppExtensionRuntime;
  readonly readerRuntime: ReaderRuntime;
  readonly providerRuntime: ReaderProviderRuntime;
  readonly defaultAIProvider: AIProvider;
  readonly defaultTTSProvider: TTSProvider;
  readonly platformRuntime: PlatformRuntimeInfo;
  readonly providerExecutionRuntime: ProviderExecutionRuntimeKind;
  /** Source transport remains available when server AI/TTS is unavailable. */
  readonly sourceApiClient?: RemoteApiClient;
  readonly providerApiClient?: RemoteApiClient;
  readonly providerControlClient?: ProviderControlClient;
  readonly bookAnalysisWorkflowGateway?: BookAnalysisWorkflowGateway;
  readonly ttsCacheGateway?: TTSCacheGateway;
}

export interface AppRuntimeDependencies {
  readonly extensionRuntimeFactory?: () => AppExtensionRuntime;
  readonly readerRuntimeFactory?: () => ReaderRuntime;
  readonly providerRuntimeFactory?: () => ReaderProviderRuntime;
  readonly platformRuntimeDetector?: () => PlatformRuntimeInfo;
  readonly remoteProviderControlClientFactory?: (apiClient: RemoteApiClient) => ProviderControlClient;
  readonly nativeProviderControlClientFactory?: () => ProviderControlClient;
  readonly remoteBookAnalysisWorkflowGatewayFactory?: (apiClient: RemoteApiClient) => BookAnalysisWorkflowGateway;
  readonly nativeBookWorkflowBridgeFactory?: () => NativeBookWorkflowBridge;
  readonly nativeBookAnalysisWorkflowGatewayFactory?: (
    bridge: NativeBookWorkflowBridge,
    repository: RevisionPinnedReaderRepository & NativeAnalysisWorkflowRepository,
  ) => BookAnalysisWorkflowGateway;
  readonly nativeTTSCacheGatewayFactory?: () => TTSCacheGateway;
}

function nativeWorkflowRepository(
  repository: ReaderRepository,
): repository is RevisionPinnedReaderRepository & NativeAnalysisWorkflowRepository {
  const candidate = repository as Partial<RevisionPinnedReaderRepository & NativeAnalysisWorkflowRepository>;
  return (
    typeof candidate.openContentRevision === 'function' &&
    typeof candidate.saveNativeAnalysisWorkflowDescriptor === 'function' &&
    typeof candidate.getNativeAnalysisWorkflowDescriptor === 'function' &&
    typeof candidate.saveNativeAnalysisWorkflowFence === 'function' &&
    typeof candidate.stageNativeAnalysisOutput === 'function' &&
    typeof candidate.promoteNativeAnalysisOutput === 'function'
  );
}

export function createAppRuntime(dependencies: AppRuntimeDependencies = {}): AppRuntime {
  const extensionRuntime = dependencies.extensionRuntimeFactory?.() ?? createAppExtensionRuntime();
  const platformRuntime = dependencies.platformRuntimeDetector?.() ?? detectPlatformRuntime();
  const providerRuntime =
    dependencies.providerRuntimeFactory?.() ??
    createReaderProviderRuntime({ systemTTSProvider: createPlatformSystemTTSProvider(platformRuntime) });
  const readerRuntime = dependencies.readerRuntimeFactory?.() ?? createReaderRuntime();
  const providerExecutionRuntime = resolveProviderExecutionRuntime({
    backendMode: readerRuntime.mode,
    platformKind: platformRuntime.kind,
    hasRemoteApiClient: Boolean(readerRuntime.remoteApiClient),
    hasSyncApiClient: Boolean(readerRuntime.syncApiClient),
  });
  const sourceApiClient =
    providerExecutionRuntime === 'server' ? (readerRuntime.remoteApiClient ?? readerRuntime.syncApiClient) : undefined;

  const providerApiClient =
    readerRuntime.session?.context.capabilities.useProviders === false ? undefined : sourceApiClient;

  let providerControlClient: ProviderControlClient | undefined;
  let bookAnalysisWorkflowGateway: BookAnalysisWorkflowGateway | undefined;
  let ttsCacheGateway: TTSCacheGateway | undefined;
  if (providerApiClient) {
    providerControlClient =
      dependencies.remoteProviderControlClientFactory?.(providerApiClient) ??
      new RemoteProviderControlClient(providerApiClient);
    bookAnalysisWorkflowGateway =
      dependencies.remoteBookAnalysisWorkflowGatewayFactory?.(providerApiClient) ??
      new RemoteBookAnalysisWorkflowGateway(providerApiClient);
  } else if (providerExecutionRuntime === 'native') {
    providerControlClient = dependencies.nativeProviderControlClientFactory?.() ?? new NativeProviderControlClient();
    // Android uses the secure provider client by default. Batch jobs and the cache are opt-in.
    ttsCacheGateway = dependencies.nativeTTSCacheGatewayFactory?.();
    if (
      (dependencies.nativeBookWorkflowBridgeFactory || dependencies.nativeBookAnalysisWorkflowGatewayFactory) &&
      nativeWorkflowRepository(readerRuntime.readerRepository)
    ) {
      const bridge = dependencies.nativeBookWorkflowBridgeFactory?.() ?? new TauriNativeBookWorkflowBridge();
      bookAnalysisWorkflowGateway =
        dependencies.nativeBookAnalysisWorkflowGatewayFactory?.(bridge, readerRuntime.readerRepository) ??
        new LazyNativeBookAnalysisWorkflowGateway(bridge, readerRuntime.readerRepository);
    }
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    readerRuntime.session?.dispose();
    invalidateSharedParagraphPages(readerRuntime.readerRepository);
    invalidateReaderPositionPersistence(readerRuntime.readerRepository);
    extensionRuntime.webNovelMetadataCollector.disconnect();
  };
  readerRuntime.session?.signal.addEventListener('abort', dispose, { once: true });
  return {
    dispose,
    extensionRuntime,
    readerRuntime,
    providerRuntime,
    defaultAIProvider: providerRuntime.getDefaultAIProvider(),
    defaultTTSProvider: providerRuntime.getDefaultTTSProvider(),
    platformRuntime,
    providerExecutionRuntime,
    sourceApiClient,
    providerApiClient,
    providerControlClient,
    bookAnalysisWorkflowGateway,
    ttsCacheGateway,
  };
}
