import { playbackDiagnostics, tracePlaybackWait } from './providers/playback-diagnostics';
import { createTTSPositionWriter } from './providers/tts-position-writer';
import {
  createSpeakerEnginesPort,
  createSpeakerGenerationPort,
  createVoiceLibraryPort,
} from './services/remote/speaker-generation-client';
import type { SavedAudiobook } from './providers/plain-audiobook';
import { loadPreparedNarration, preparedNarrationSession, preparedNarrationJump } from './providers/prepared-narration';
import type { PreparedNarration } from './providers/plain-audiobook';
import { RemoteFileManager } from './external-sources/remote-files/remote-file-manager';
import { TTSContentIdentity } from './providers/tts-content-identity';
import { useSpokenTextFilters } from './features/tts/use-spoken-text-filters';
import { createAccountReaderDb } from './storage/reader-database';
import {
  openChapterForPlayback,
  prepareNextTTSChapter,
  type PreparedTTSChapter,
} from './features/tts/next-tts-chapter';
import { externalItemSectionId } from './features/external-sources/serial-work-projection';
import { estimatedPlainTTSParagraph } from './providers/plain-tts-progress';
import { loadSharedParagraphPage } from './features/reader/shared-paragraph-pages';
import { PARAGRAPHS_PER_PAGE } from './repositories/reader-defaults';
import { preparePlainTTSChapterOpening, paragraphAtPlaybackIndex } from './providers/plain-tts-chapter-opening';
import { useReaderWakeLockOwner } from './features/reader-settings/use-reader-device-controls';
import { createDocumentTextStore } from './storage/document-text-store';
import { createHostedTTSOfflineStore } from './storage/hosted-tts-offline-cache';
import { readBrandStorage, writeBrandStorage } from '@boaa/extension-contracts/brand-compat';
import { fixedDocumentOffset } from './features/fixed-document/fixed-document-position';
import { sourceLibraryOutline } from './features/external-sources/source-library-outline';
import { openSourceLibraryChapter } from './features/external-sources/source-library-reader-model';
import { uiNextAppClass, usesAppHistory } from './ui-next/app-presentation';
import { usePlainTTS } from './features/tts/usePlainTTS';
import { buildPlainTTSItems, preparePlainTTSBatch } from './providers/plain-tts';
import { useFixedDocumentTTSPreparation } from './features/tts/useFixedDocumentTTSPreparation';
import { useTTSWarmupController } from './features/tts/useTTSWarmupController';
import { useOfflineTTSDownloads } from './features/tts/useOfflineTTSDownloads';
import { useVoiceProfileEditor } from './features/tts/useVoiceProfileEditor';
import { useSessionExtensionUpdates } from './features/extensions/use-session-extension-updates';
import { useStartupScreen } from './features/navigation/use-startup-screen';
import { legacyDownloadPolicy } from './features/external-sources/download-policy';
import { useDiscoveryController } from './features/discovery/useDiscoveryController';
import { X } from 'lucide-react';
import { platformCloudVaultProvider } from './platform/cloud-account-provider';
import type { ExtensionContributionId } from '@boaa/extension-contracts';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CSSProperties } from 'react';
import {
  type Chapter,
  type Character,
  type LabeledSegment,
  type ListeningPosition,
  type Novel,
  type Paragraph,
  type ReaderHighlight,
  type SpokenTextRule,
  type TTSPlaybackSettingsOverride,
  type UserCorrection,
  type VoiceProfile,
} from './domain/types';
import { characterAnalysisBundleId } from './domain/identity/ai-identities';
import { persistentId128 } from './domain/id-hash-contract';
import {
  chapterSegmentsRevision,
  characterGraphRevision,
  correctionsRevision,
  voiceProfilesRevision,
} from './domain/resource-revisions';
import { labelMutationSegmentHash } from './providers/label-mutation-contract';
import { runGuardedAppBootstrap, useAppBootstrap } from './app/hooks/use-app-bootstrap';
import { useAppRuntime } from './app/runtime/RuntimeProvider';
import { useOptionalSelfHostAuth } from './features/auth/SelfHostAccountGate';
import { useAnnotationsController } from './features/annotations/useAnnotationsController';
import { HomeWorkspace as BookWorkspaceScreens } from './ui-next/home/HomeWorkspace';
import { PluginViewHost } from './ui-next/plugins/PluginViewHost';
import { usePluginSearchRequests } from './ui-next/plugins/plugin-search-requests';
import { closePluginView, usePluginViewRoute } from './ui-next/plugins/view-route';
import { openSearch } from './ui-next/search/route';
import { BookWorkspaceStatsPanel } from './features/book-workspace/book-workspace-lazy-panels';
import type {
  BookWorkspaceAdjacentFeaturePort,
  BookWorkspaceTransitionPort,
} from './features/book-workspace/book-workspace-contract';
import { createBookWorkspacePortProxy } from './features/book-workspace/book-workspace-port-proxy';
import {
  loadBookWorkspaceReaderArtifacts,
  publishReaderSnapshot,
} from './features/book-workspace/book-workspace-reader-artifacts';
import { preloadBookWorkspaceReaderBody } from './features/book-workspace/book-workspace-reader-preload';
import { useBookWorkspaceController } from './features/book-workspace/useBookWorkspaceController';
import { useBookWorkspaceProjection } from './features/book-workspace/useBookWorkspaceProjection';
import {
  ReaderScreenHandle,
  type ReaderAddonTab,
  type ReaderLocationSnapshot,
  type ReaderMode,
  type ReaderSelection,
} from './features/reader/reader-screen-contract';
import { ReaderFeatureHost } from './app/composition/ReaderFeatureHost';
import type { TrustedReaderAddonHostContext } from './extensions/reader-addon-host-context';
import type { TrustedAnalysisWorkflowHostContext } from './extensions/analysis-workflow-host-context';
import { resolveTrustedBookAITTSWorkflow, selectManagedBookWorkflow } from './extensions/analysis-workflow-selection';
import { READER_INFO_ADDON_ID } from './extensions/builtin/reader-info-extension';
import { BOAA_AI_ADDON_ID, BOAA_AI_EXTENSION_ID } from './extensions/builtin/boaa-ai-extension';
import { useReaderSettingsDraft } from './features/reader-settings/useReaderSettingsDraft';
import { useSelfHostIntegrationSettings } from './integration-settings/use-self-host-integration-settings';
import type { SettingsTab } from './features/reader-settings/settings-panel-contract';
import { useReaderBasicsScreenModel } from './features/reader-settings/useReaderBasicsScreenModel';
import { useActiveReaderFont } from './features/reader-settings/useActiveReaderFont';
import { resolveReaderThemeColors } from './features/reader-settings/reader-theme-colors';
import {
  accentForeground,
  appThemeColor,
  isDarkThemeColor,
  normalizeApplicationThemeColors,
  resolveAppTheme,
} from './features/reader-settings/app-theme';
import { useListeningSession } from './features/reader/use-listening-session';
import { flushReaderBoundary } from './features/reader/use-reader-lifecycle-flush';
import { useReaderSession } from './features/reader/use-reader-session';
import {
  DEFAULT_READING_PROFILE,
  hasBookReadingProfile,
  readingProfileContrastWarning,
  resetBookReadingProfile,
  resolveReadingProfile,
  settingsWithResolvedReadingProfile,
  updateBookReadingProfile,
  updateGlobalReadingProfile,
} from './features/reader-settings/reading-profile';
import { useImportController } from './features/import/useImportController';
import { ImportFeatureHost } from './features/import/ImportFeatureHost';
import { useLibraryFolderController } from './features/library-folders/useLibraryFolderController';
import { useExternalSourceController } from './features/external-sources/useExternalSourceController';
import { useBackupController } from './features/backup/useBackupController';
import { useCloudVaultController } from './features/cloud-vault/useCloudVaultController';
import { initialCloudVaultMutationRevisions, type CloudVaultMutationKind } from './cloud-vault/sync-policy';
import { useChapterStructureController } from './features/chapter-structure/useChapterStructureController';
import { LibrarySourceFilesHost } from './features/library/LibrarySourceFilesHost';
import { useLibrarySourceFilesController } from './features/library/useLibrarySourceFilesController';
import { useLibraryManagementController } from './features/library/useLibraryManagementController';
import { BookEnrichmentService } from './features/book-enrichment/book-enrichment-service';
import { useBookEnrichmentController } from './features/book-enrichment/useBookEnrichmentController';
import { useBookEnrichmentAutomation } from './features/book-enrichment/useBookEnrichmentAutomation';
import {
  WEBNOVEL_METADATA_ENRICHMENT_EXTENSION_ID,
  WEBNOVEL_METADATA_ENRICHMENT_PROVIDER_ID,
} from './extensions/builtin/webnovel-metadata-enrichment-extension';
import type { SyncConnectionTestState } from './features/sync/sync-panel-contract';
import { useSyncOutboxDetails } from './features/sync/useSyncOutboxDetails';
import { mayHaveQueuedProviderMetadata } from './sync/outbox-queries';
import {
  acceptRemoteSyncState as acceptRemoteSyncStateMutation,
  applyAiTtsRemoteSnapshotGroup as applyAiTtsRemoteSnapshotMutation,
  applyAiTtsSelectedLocalFields as applyAiTtsSelectedLocalFieldsMutation,
  discardSyncOutboxIds,
  type AiTtsSyncMutationResult,
} from './features/sync/sync-panel-mutations';
import { useSyncMergeSelections } from './features/sync/useSyncMergeSelections';
import { useServerAttachController } from './features/sync/useServerAttachController';
import { useProviderSettingsController } from './features/providers/useProviderSettingsController';
import { useBookAIWorkflowSession } from './features/ai/useBookAIWorkflowSession';
import { GatewayBookAITTSPreparationRunner } from './features/ai/book-ai-tts-preparation-runner';
import { useAnalysisReviewController } from './features/ai/useAnalysisReviewController';
import type { AIAddonPanelActions, AIWorkflowPanelData } from './features/ai/ai-addon-panel-contract';
import { useCharacterGraphKnowledgeController } from './features/ai/useCharacterGraphKnowledgeController';
import { speakerIdLabel, speakerLabel } from './features/ai/speaker-label';
import { graphCandidateDetailLabel } from './features/ai/graph-candidate-label';
import {
  useAnalysisExecutionController,
  type AnalysisExecutionToken,
} from './features/ai/useAnalysisExecutionController';
import {
  bookAIWorkflowCompactSpeakerView,
  bookAIWorkflowControlState,
  bookAIWorkflowProgress,
  bookAIWorkflowStageLabel,
  isTerminalBookAIWorkflow,
  progressNumber,
  recordValue,
} from './features/ai/book-ai-workflow-view';
import { useTTSExecutionController } from './features/tts/useTTSExecutionController';
import {
  buildFixedDocumentTtsQueue,
  fixedDocumentTtsParagraph,
  fixedDocumentTtsRangeQuads,
  fixedDocumentTtsSegment,
  fixedDocumentTtsSourceRange,
  selectFixedDocumentTtsSources,
} from './features/fixed-document/text/fixed-document-tts';
import { useVoiceProductController } from './features/tts/useVoiceProductController';
import { hostedTTSCacheRequestKey } from './providers/hosted-tts-prefetch';
import {
  applyLabelCorrection,
  buildCorrectionEmotionOptions,
  buildLabelCorrectionReviewItems,
} from './providers/label-correction-review';
import { buildCharacterGraphReview } from './providers/character-graph-review';
import { ttsRenderSpecHash } from './providers/tts-render-spec';
import { catalogProviderReady, providerReadinessLabel } from './providers/provider-settings-ui';
import {
  desktopProviderCatalog,
  loadDesktopLocalProviderSettings,
  nativeLocalLLMProviderIds,
  providerCatalogForScope,
  providerSettingsForScope,
} from './providers/desktop-provider-catalog';
import type { CharacterGraph } from './providers/ai';
import type { BookAIWorkflowReviewItem } from './providers/book-ai-workflow-review';
import type { TTSStatus, TTSVoice } from './providers/tts';
import { voiceApprovalForProfile, type VoiceProductStateV1 } from './providers/voice-product';
import type { PlayableTtsSegment } from './providers/tts-playback';
import { VoiceSamplePlayback } from './features/tts/voice-sample-playback';
import { playDeviceVoicePreview } from './features/tts/device-voice-preview';
import { BrowserAudioSession } from './providers/browser-audio-session';
import { BookPlaybackCoordinator, deferChapterPlayback } from './providers/book-playback-coordinator';
import {
  returnToSourceSeriesDetails,
  shouldOpenSourceSeriesDetails,
} from './features/book-workspace/book-workspace-source-navigation';
import { BrowserMediaSessionAdapter } from './platform/media-session-adapter';
import { createPlatformDocumentIo } from './platform/document-io';
import { createPlatformLibraryFolderIo } from './platform/library-folder-io';
import { LibraryFolderLocalStateStore } from './library-folders/local-state';
import { ExternalSourceLocalStateStore } from './external-sources/local-state';
import { AppExternalSourceRegistry } from './external-sources/app-external-source-registry';
import { compositeSourceRegistry } from './external-sources/composite-source-registry';
import { LocalInstalledExtensions } from './extensions/packages/local-installed-extensions';
import { NativePackageExecution } from './platform/tauri/native-package-execution';
import type { InstalledExtensionManager } from './extensions/packages/installed-extension-manager';
import { RemoteInstalledExtensions } from './extensions/packages/remote-installed-extensions';
import { RemoteDocumentAnnotationRepository } from './repositories/remote-document-annotation-repository';
import { DropboxSourceAccountBroker } from './external-sources/dropbox-source-account-broker';
import { GoogleDriveSourceAccountBroker } from './external-sources/google-drive-source-account-broker';
import type { TrustedExternalSourceHostContext } from './external-sources/contracts';
import {
  DROPBOX_EXTERNAL_SOURCE_BROKER_ID,
  DROPBOX_EXTERNAL_SOURCE_ID,
  dropboxBuiltInExternalSource,
} from './external-sources/dropbox-external-source';
import {
  GOOGLE_DRIVE_EXTERNAL_SOURCE_BROKER_ID,
  GOOGLE_DRIVE_EXTERNAL_SOURCE_ID,
  googleDriveBuiltInExternalSource,
} from './external-sources/google-drive-external-source';
import { SuwayomiSourceAccountBroker } from './external-sources/suwayomi/suwayomi-source-account-broker';
import { TextServerSourceAccountBroker } from './external-sources/text-server/text-server-source-account-broker';
import {
  TEXT_SERVER_EXTERNAL_SOURCE_ID,
  TEXT_SERVER_EXTERNAL_SOURCE_BROKER_ID,
} from './external-sources/text-server/text-server-external-source';
import {
  SUWAYOMI_EXTERNAL_SOURCE_BROKER_ID,
  SUWAYOMI_EXTERNAL_SOURCE_ID,
  suwayomiBuiltInExternalSource,
} from './external-sources/suwayomi/suwayomi-external-source';
import { appPublicRuntimeConfig } from './config/public-runtime-config';
import { useAppBrowserNavigation } from './features/navigation/useAppBrowserNavigation';
import { navigateAppBack } from './features/navigation/browser-navigation';
import {
  dispatchAndroidBackEscape,
  dismissTopAppBackLayer,
  handleAppBackNavigation,
  type AppBackLayer,
  useAndroidAppEvents,
} from './platform/android';
import { planTTSParagraphSentences } from './providers/tts-sentence-planner';
import { waitForPlaybackDelay } from './providers/tts-playback-delay';
import {
  clearTTSPlaybackResume,
  loadTTSPlaybackResume,
  loadTTSResumeSettingsFingerprint,
  saveTTSPlaybackResume,
  ttsQueueItemFingerprint,
  ttsPlaybackSettingsFingerprint,
  validTTSPlaybackResume,
  type TTSPlaybackResumeRecord,
} from './providers/tts-playback-resume';
import {
  hasBookTTSPlaybackOverride,
  resetBookTTSPlaybackOverride,
  resolveTTSPlaybackSettings,
  updateBookTTSPlaybackOverride,
  updateGlobalTTSPlaybackSettings,
} from './providers/tts-playback-settings';
import { TTS_NEUTRAL_SAMPLE_KO_V1, ttsVoiceSampleText } from './providers/tts-voice-samples';
import { createSampleNovel } from './data/sample';
import { useSampleBookAdder } from './features/library/sample-book';
import type { RemoteProviderJob } from './services/remote/remote-api-client';
import { createAudiobookPort } from './services/remote/audiobook-client';
import { createTTSConnectionsPort } from './services/remote/tts-connections-client';
import {
  defaultSettings,
  getStoredApiAuthToken,
  getOrCreateRemoteDeviceId,
  getStoredSyncApiBaseUrl,
  normalizeSyncApiBaseUrl,
  resolveApiAuthToken,
  saveStoredApiAuthToken,
  saveStoredSyncApiBaseUrl,
  testSyncApiConnection,
} from './repositories/reader-runtime';
import { apiAuthTokenUsesNativeSecureStore, storedApiAuthTokenConfigured } from './platform/secure-credentials';
import { RemoteMutationConflictError } from './repositories/remote-reader-repository';
import { type SyncOutboxItem, type SyncState } from './sync/types';
import {
  clearListeningPosition,
  getListeningPosition,
  saveListeningPosition,
} from './storage/listening-position-store';

import type { AiTtsSyncRemoteSnapshot } from './sync/ai-tts-sync-diff';
import { aiTtsRemoteSnapshotApplyAvailable } from './sync/ai-tts-sync-apply';
import { loadAiTtsRemoteSnapshot } from './sync/ai-tts-remote-snapshot';
import {
  REMOTE_AUTO_REFRESH_INTERVAL_MS,
  shouldRunRemoteAutoRefresh,
  type AiTtsSyncConflictGroup,
  syncStatusLabel,
  syncStatusTone,
} from './sync/sync-ui';
import { verifyConnectedProviderServerBookAttached } from './sync/connected-provider-guard';
import { runConnectedProviderPreflight } from './sync/connected-provider-preflight';
import { connectedSyncFailureState, useConnectedReaderSync } from './sync/use-connected-reader-sync';
import { useToastController } from './shared/ui/toast-controller';
import { LayerPresence } from './shared/ui/LayerPresence';
import { isAbortError } from './utils/async';
import { clamp, formatBytes, formatCount } from './utils/format';
import { jsonValue } from './utils/json';
type AddonTab = ReaderAddonTab;
const SHOW_DEVELOPER_AI_TOOLS = import.meta.env.DEV;
const HIDDEN_AI_TABS = [BOAA_AI_ADDON_ID] as const;
const InstalledExtensionsPanel = lazy(() => import('./ui-next/ExtensionsPanel'));
const ToastHost = lazy(() => import('./shared/ui/ToastHost').then((module) => ({ default: module.ToastHost })));
const FixedDocumentScreen = lazy(() => import('./features/fixed-document/FixedDocumentScreen'));
const AnnotationsPanel = lazy(() => import('./ui-next/AnnotationsPanel'));
const ReaderSettingsPanel = lazy(() => import('./ui-next/SettingsPanel'));
const TTSAddonPanel = lazy(() => import('./ui-next/TTSPanel'));
const TTSCompactBar = lazy(() => import('./ui-next/TTSMiniPlayer'));
const AIAddonPanel = lazy(() => import('./features/ai/AIAddonPanel'));
const DefaultSyncPanel = lazy(() => import('./features/sync/SyncPanel'));
const BackupPanel = lazy(() => import('./ui-next/library-tools/UiNextBackupSheet'));
const ChapterStructurePanel = lazy(() => import('./ui-next/chapter-structure/UiNextChapterStructure'));
const LibraryFolderPanel = lazy(() => import('./ui-next/library-tools/UiNextFolderSheet'));
const ReaderOutlinePanel = lazy(() => import('./ui-next/OutlinePanel'));
const BUNDLE_ANALYSIS_CHAPTER_LIMIT = 3;
const ignoreReaderSessionPersistenceFailure = (_seconds: number): void => undefined;
interface BundleAnalysisJobSummary {
  readonly discoveredGraph?: Record<string, unknown>;
  readonly sourceContext?: Record<string, unknown>;
  readonly bundleId?: string;
  readonly sourceChapterIds: string[];
  readonly discoveredCharacterCount?: number;
  readonly discoveredRelationCount?: number;
  readonly bundleSummaryForNext?: string;
}

function optionalProgressNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function stringArrayValue(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

function bundleAnalysisJobSummary(job?: RemoteProviderJob): BundleAnalysisJobSummary {
  const progress = recordValue(job?.progress);
  if (!progress) return { sourceChapterIds: [] };
  return {
    discoveredGraph: recordValue(progress.discoveredGraph),
    sourceContext: recordValue(progress.sourceContext),
    bundleId: typeof progress.bundleId === 'string' ? progress.bundleId : undefined,
    sourceChapterIds: stringArrayValue(progress.sourceChapterIds),
    discoveredCharacterCount: optionalProgressNumber(progress.discoveredCharacterCount),
    discoveredRelationCount: optionalProgressNumber(progress.discoveredRelationCount),
    bundleSummaryForNext: typeof progress.bundleSummaryForNext === 'string' ? progress.bundleSummaryForNext : undefined,
  };
}

function chaptersForBundleAnalysis(chapters: Chapter[], currentChapter: Chapter | undefined): Chapter[] {
  if (!currentChapter) return [];
  const sorted = [...chapters].sort((a, b) => a.index - b.index);
  const currentIndex = sorted.findIndex((chapter) => chapter.id === currentChapter.id);
  if (currentIndex < 0) return [currentChapter];
  return sorted.slice(currentIndex, currentIndex + BUNDLE_ANALYSIS_CHAPTER_LIMIT);
}

export default function App() {
  const selfHostAuth = useOptionalSelfHostAuth();
  const {
    product,
    defaultAIProvider: aiProvider,
    defaultTTSProvider: systemTTS,
    bookAnalysisWorkflowGateway,
    extensionRuntime,
    ttsCacheGateway,
    platformRuntime,
    sourceApiClient: dedicatedSourceApiClient,
    providerApiClient,
    providerControlClient,
    providerExecutionRuntime,
    readerRuntime,
  } = useAppRuntime();
  const localStatic = product?.kind === 'local-static';
  const canUseProviders = readerRuntime.session?.context.capabilities.useProviders !== false;
  const sourceApiClient = dedicatedSourceApiClient ?? providerApiClient;
  const [desktopSourceTarget, setDesktopSourceTarget] = useState<'device' | 'server'>(() => {
    try {
      return readBrandStorage(globalThis.localStorage, 'boaa.desktopSourceTarget.v1') === 'server'
        ? 'server'
        : 'device';
    } catch {
      return 'device';
    }
  });
  const canChooseDesktopSourceTarget =
    platformRuntime.kind === 'tauri-desktop' && readerRuntime.mode === 'local' && Boolean(sourceApiClient);
  const installedExtensions = useMemo<InstalledExtensionManager | undefined>(
    () =>
      sourceApiClient && (!canChooseDesktopSourceTarget || desktopSourceTarget === 'server')
        ? new RemoteInstalledExtensions(sourceApiClient)
        : platformRuntime.kind === 'tauri-desktop'
          ? new LocalInstalledExtensions(new NativePackageExecution())
          : undefined,
    [sourceApiClient, platformRuntime.kind, canChooseDesktopSourceTarget, desktopSourceTarget],
  );
  const installedSnapshot = useSyncExternalStore(
    installedExtensions?.subscribe ?? (() => () => {}),
    installedExtensions?.getSnapshot ?? (() => undefined),
    installedExtensions?.getSnapshot ?? (() => undefined),
  );
  useEffect(() => {
    if (!installedExtensions) return;
    void installedExtensions.refresh();
    if (typeof window === 'undefined') return;
    let lastRefresh = Date.now();
    const focus = () => {
      if (Date.now() - lastRefresh < 60000) return;
      lastRefresh = Date.now();
      void installedExtensions.refresh();
    };
    window.addEventListener('focus', focus);
    return () => {
      window.removeEventListener('focus', focus);
      installedExtensions.releaseCovers();
    };
  }, [installedExtensions]);
  const SyncPanel = product?.SyncPanel ?? DefaultSyncPanel;
  const extensionRevision = useSyncExternalStore(
    extensionRuntime.manager.subscribe,
    extensionRuntime.manager.getRevision,
    extensionRuntime.manager.getRevision,
  );
  const extensionSnapshots = useMemo(() => {
    void extensionRevision;
    return extensionRuntime.manager.list();
  }, [extensionRuntime.manager, extensionRevision]);
  const {
    importService,
    readerRepository,
    bookAssetRepository,
    libraryCatalogRepository,
    bookEnrichmentRepository,
    backupRepository,
    chapterStructureRepository,
    personalizationRepository,
    remoteApiClient,
    serverAttachService,
    syncApiClient,
    syncService,
  } = readerRuntime;
  const remoteDocumentAnnotationRepository = useMemo(
    () => (remoteApiClient ? new RemoteDocumentAnnotationRepository(remoteApiClient) : undefined),
    [remoteApiClient],
  );
  const isDesktopProviderRuntime = providerExecutionRuntime === 'desktop';
  const localDeviceId = useMemo(() => getOrCreateRemoteDeviceId(), []);
  const documentIo = useMemo(() => createPlatformDocumentIo(platformRuntime), [platformRuntime]);
  const libraryFolderState = useMemo(
    () => new LibraryFolderLocalStateStore(readerRuntime.session?.storageScope, readerRuntime.session?.signal),
    [readerRuntime.session],
  );
  const externalSourceState = useMemo(
    () => new ExternalSourceLocalStateStore(readerRuntime.session?.storageScope, readerRuntime.session?.signal),
    [readerRuntime.session],
  );
  const libraryFolderIo = useMemo(
    () => createPlatformLibraryFolderIo(platformRuntime, libraryFolderState),
    [libraryFolderState, platformRuntime],
  );
  const dropboxExternalSourceAppKey =
    appPublicRuntimeConfig.dropbox.sourceAppKey ?? appPublicRuntimeConfig.dropbox.appKey;
  const dropboxCloudVaultAppKey = appPublicRuntimeConfig.dropbox.appKey ?? appPublicRuntimeConfig.dropbox.sourceAppKey;
  const allowSharedSourceIntegrations =
    !readerRuntime.session || readerRuntime.session.context.account.role === 'admin';
  const externalAccountFetch = useMemo<typeof fetch>(() => {
    const lifetime = readerRuntime.session?.signal;
    return async (input, init) => {
      lifetime?.throwIfAborted();
      const signal = lifetime ? AbortSignal.any([lifetime, ...(init?.signal ? [init.signal] : [])]) : init?.signal;
      const response = await fetch(input, { ...init, signal });
      lifetime?.throwIfAborted();
      return response;
    };
  }, [readerRuntime.session]);
  const dropboxExternalSourceBroker = useMemo(
    () =>
      new DropboxSourceAccountBroker(
        DROPBOX_EXTERNAL_SOURCE_ID,
        dropboxExternalSourceAppKey,
        externalSourceState,
        externalAccountFetch,
        readerRuntime.session,
      ),
    [dropboxExternalSourceAppKey, externalSourceState, externalAccountFetch, readerRuntime.session],
  );
  const googleDriveExternalSourceConfig = appPublicRuntimeConfig.googleDrive;
  const googleDriveExternalSourceBroker = useMemo(
    () =>
      new GoogleDriveSourceAccountBroker(
        GOOGLE_DRIVE_EXTERNAL_SOURCE_ID,
        googleDriveExternalSourceConfig,
        externalSourceState,
        undefined,
        externalAccountFetch,
        readerRuntime.session?.signal,
      ),
    [externalSourceState, googleDriveExternalSourceConfig, externalAccountFetch, readerRuntime.session?.signal],
  );
  const suwayomiExternalSourceBroker = useMemo(
    () =>
      new SuwayomiSourceAccountBroker(SUWAYOMI_EXTERNAL_SOURCE_ID, externalSourceState, {
        defaultBaseUrl: allowSharedSourceIntegrations ? appPublicRuntimeConfig.suwayomi.defaultBaseUrl : undefined,
        fetchImpl: externalAccountFetch,
        signal: readerRuntime.session?.signal,
      }),
    [externalSourceState, allowSharedSourceIntegrations, externalAccountFetch, readerRuntime.session?.signal],
  );
  const [externalSourceBrokerRevision, setExternalSourceBrokerRevision] = useState(0);
  const remoteFiles = useMemo(
    () =>
      allowSharedSourceIntegrations && remoteApiClient
        ? new RemoteFileManager((...args) => remoteApiClient.fetchRemoteFiles(...args))
        : undefined,
    [allowSharedSourceIntegrations, remoteApiClient],
  );
  useEffect(() => {
    if (!remoteFiles) return;
    const unsubscribe = remoteFiles.subscribe(() => setExternalSourceBrokerRevision((value) => value + 1));
    const refresh = () => {
      void remoteFiles.refresh().catch(() => undefined);
    };
    refresh();
    window.addEventListener('focus', refresh);
    const dispose = () => {
      unsubscribe();
      remoteFiles.dispose();
    };
    readerRuntime.session?.signal.addEventListener('abort', dispose, { once: true });
    return () => {
      window.removeEventListener('focus', refresh);
      readerRuntime.session?.signal.removeEventListener('abort', dispose);
      dispose();
    };
  }, [remoteFiles, readerRuntime.session]);

  const textServerExternalSourceBroker = useMemo(
    () =>
      new TextServerSourceAccountBroker(TEXT_SERVER_EXTERNAL_SOURCE_ID, externalSourceState, {
        managedFetch:
          readerRuntime.mode === 'remote' && remoteApiClient
            ? (path, signal) => remoteApiClient.fetchTextSourceGateway(path, signal)
            : undefined,
      }),
    [externalSourceState, readerRuntime.mode, remoteApiClient],
  );
  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([
      dropboxExternalSourceBroker.initialize(),
      googleDriveExternalSourceBroker.initialize(),
      ...(localStatic || !allowSharedSourceIntegrations
        ? []
        : [suwayomiExternalSourceBroker.initialize(), textServerExternalSourceBroker.initialize()]),
    ]).finally(() => {
      if (!cancelled) setExternalSourceBrokerRevision((value) => value + 1);
    });
    return () => {
      cancelled = true;
      textServerExternalSourceBroker.dispose();
    };
  }, [
    localStatic,
    dropboxExternalSourceBroker,
    googleDriveExternalSourceBroker,
    suwayomiExternalSourceBroker,
    textServerExternalSourceBroker,
    allowSharedSourceIntegrations,
  ]);
  useEffect(() => {
    const dispose = () => {
      externalSourceState.dispose();
      suwayomiExternalSourceBroker.dispose();
      dropboxExternalSourceBroker.dispose();
      googleDriveExternalSourceBroker.dispose();
      textServerExternalSourceBroker.dispose();
      installedExtensions?.releaseCovers?.();
    };
    readerRuntime.session?.signal.addEventListener('abort', dispose, { once: true });
    return () => {
      readerRuntime.session?.signal.removeEventListener('abort', dispose);
      dispose();
    };
  }, [
    readerRuntime.session,
    externalSourceState,
    dropboxExternalSourceBroker,
    googleDriveExternalSourceBroker,
    textServerExternalSourceBroker,
    installedExtensions,
    suwayomiExternalSourceBroker,
  ]);
  const externalSourceHostContext = useMemo<TrustedExternalSourceHostContext>(
    () => ({
      brokers: {
        get: (brokerId) => {
          if (brokerId === DROPBOX_EXTERNAL_SOURCE_BROKER_ID) return dropboxExternalSourceBroker;
          if (brokerId === GOOGLE_DRIVE_EXTERNAL_SOURCE_BROKER_ID) return googleDriveExternalSourceBroker;
          const fileBroker = remoteFiles?.broker(brokerId);
          if (fileBroker) return fileBroker;
          if (localStatic || !allowSharedSourceIntegrations) return undefined;
          if (brokerId === SUWAYOMI_EXTERNAL_SOURCE_BROKER_ID) return suwayomiExternalSourceBroker;
          if (brokerId === TEXT_SERVER_EXTERNAL_SOURCE_BROKER_ID) return textServerExternalSourceBroker;
          return undefined;
        },
      },
    }),
    [
      localStatic,
      dropboxExternalSourceBroker,
      googleDriveExternalSourceBroker,
      suwayomiExternalSourceBroker,
      textServerExternalSourceBroker,
      remoteFiles,
      allowSharedSourceIntegrations,
    ],
  );
  const externalSourceRegistry = useMemo(
    () =>
      new AppExternalSourceRegistry(
        [
          dropboxBuiltInExternalSource,
          googleDriveBuiltInExternalSource,
          ...(remoteFiles?.sources() ?? []),
          ...(localStatic || !allowSharedSourceIntegrations ? [] : [suwayomiBuiltInExternalSource]),
        ],
        installedExtensions
          ? compositeSourceRegistry(extensionRuntime.trustedExtensions, installedExtensions)
          : extensionRuntime.trustedExtensions,
      ),
    // The manager mutates its server catalog in place and signals revisions to rebuild descriptors.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      extensionRuntime.trustedExtensions,
      localStatic,
      installedExtensions,
      allowSharedSourceIntegrations,
      remoteFiles,
      externalSourceBrokerRevision,
    ],
  );
  const desktopLocalLLMProviderIds = useMemo(
    () => new Set<string>(nativeLocalLLMProviderIds(platformRuntime.kind)),
    [platformRuntime.kind],
  );
  const [segments, setSegmentsState] = useState<LabeledSegment[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [voices, setVoices] = useState<TTSVoice[]>([]);
  const [ttsStatus, setTTSStatus] = useState<TTSStatus>();
  const [graphReviewExcludedCharacterIds, setGraphReviewExcludedCharacterIds] = useState<Set<string>>(() => new Set());
  const [addonOpen, setAddonOpen] = useState(false);
  const [addonTab, setAddonTab] = useState<AddonTab>('outline');
  const [spokenPreviewRequest, setSpokenPreviewRequest] = useState<{ id: number; text: string }>();
  const [listenPlayerRequest, setListenPlayerRequest] = useState(0);
  const openListenPlayer = () => {
    setSpokenPreviewRequest(undefined);
    setListenPlayerRequest((request) => request + 1);
    setAddonTab('tts');
    setAddonOpen(true);
  };
  const { toasts: toastList, showToast, dismissToast } = useToastController();
  const readerScreenHandle = useMemo(() => new ReaderScreenHandle(), []);
  const bookWorkspaceTransitionRef = useRef<BookWorkspaceTransitionPort>({
    flushReaderSession: async () => undefined,
    resetAnalysis: () => undefined,
    stopChapterTTS: () => undefined,
    stopReaderTTS: () => undefined,
    activateChapter: () => undefined,
    prepareReaderOpen: () => ({ sequence: 0 }),
  });
  const bookWorkspaceAdjacentRef = useRef<BookWorkspaceAdjacentFeaturePort>({
    loadBookAnnotations: async () => ({ bookmarks: [], highlights: [], notes: [] }),
    applyBookAnnotations: () => undefined,
    loadReaderArtifacts: async () => ({ segments: [], characters: [], voiceProfiles: [] }),
    applyReaderArtifacts: () => undefined,
    resetCorrection: () => undefined,
    resetAnnotationEditor: () => undefined,
    refreshNovels: async () => undefined,
    refreshAfterLocalMutation: async () => undefined,
    refreshSyncState: async () => undefined,
    refreshAfterLocationConflict: () => undefined,
  });
  const { controller: bookWorkspace, state: bookWorkspaceState } = useBookWorkspaceController(
    createBookWorkspacePortProxy({
      repository: readerRepository,
      catalog: libraryCatalogRepository,
      transition: bookWorkspaceTransitionRef,
      adjacent: bookWorkspaceAdjacentRef,
      environment: {
        confirm: (message) => window.confirm(message),
        notify: showToast,
        isMutationConflict: (error) => error instanceof RemoteMutationConflictError,
      },
    }),
  );
  const {
    chapters,
    currentChapter,
    localReadingPosition,
    novels,
    outlineQuery,
    readerMode,
    readerOpenRequestVersion,
    readerProgress,
    readerSessionDisplaySeconds: readerSessionSeconds,
    remoteReadingPosition,
    selectedNovel,
    view,
  } = bookWorkspaceState;
  useReaderWakeLockOwner(view === 'reader' || view === 'document');
  const { replaceSelection, setNovels, setRemoteReadingPosition, setSelectedNovel } = bookWorkspace;
  const graphKnowledgeController = useCharacterGraphKnowledgeController({
    repository: readerRepository,
    novelId: selectedNovel?.id,
    characters,
    onApplied: async () => {
      if (!selectedNovel) return;
      const [nextCharacters, nextVoices, nextSegments] = await Promise.all([
        readerRepository.listCharacters(selectedNovel.id),
        readerRepository.listVoiceProfiles(selectedNovel.id),
        currentChapter ? readerRepository.listSegments(currentChapter.id) : Promise.resolve([]),
      ]);
      setCharacters(nextCharacters);
      setVoiceProfiles(nextVoices);
      if (currentChapter) setSegmentsState(nextSegments);
    },
  });
  const analysisExecutionController = useAnalysisExecutionController({
    client: providerApiClient,
    bookId: selectedNovel?.id,
    chapterId: currentChapter?.id,
  });
  const remoteAnalysisJob = analysisExecutionController.job;
  const lastBundleAnalysisJob = analysisExecutionController.lastBundleJob;
  const remoteAnalysisRunning = analysisExecutionController.running;
  const [syncState, setSyncState] = useState<SyncState>();
  const [bootstrapState, setBootstrapState] = useState<{
    status: 'loading' | 'ready' | 'failed';
    message?: string;
  }>({ status: 'loading' });
  const [cloudVaultMutationRevisions, setCloudVaultMutationRevisions] = useState(initialCloudVaultMutationRevisions);
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);

  const [syncFlushing, setSyncFlushing] = useState(false);
  const [syncApiBaseUrlDraft, setSyncApiBaseUrlDraft] = useState(
    () => getStoredSyncApiBaseUrl() || readerRuntime.apiBaseUrl || '',
  );
  const [syncConnectionTest, setSyncConnectionTest] = useState<SyncConnectionTestState>({ status: 'idle' });
  const [apiAuthTokenDraft, setApiAuthTokenDraft] = useState(() => getStoredApiAuthToken());
  const [apiAuthTokenConfigured, setApiAuthTokenConfigured] = useState(() => storedApiAuthTokenConfigured());
  const syncMergeSelections = useSyncMergeSelections();
  const [correctionTarget, setCorrectionTarget] = useState<LabeledSegment>();
  const [correctionSpeakerDraft, setCorrectionSpeakerDraft] = useState('unknown');
  const [correctionEmotionDraft, setCorrectionEmotionDraft] = useState('neutral');
  const [correctionScope, setCorrectionScope] = useState<UserCorrection['applyScope']>('segment');
  const [updatesRequest, setUpdatesRequest] = useState(0);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>();

  const voiceProfilesRef = useRef<VoiceProfile[]>([]);
  const serverAttachCompletionRef = useRef<(novel: Novel) => Promise<SyncState | undefined>>(async () => undefined);
  const activeChapterIdRef = useRef<string>();
  const activeNovelIdRef = useRef<string>();
  const remoteAutoRefreshBusyRef = useRef(false);
  const remoteAutoRefreshGenerationRef = useRef(0);
  const providerSettingsAutoLoadKeyRef = useRef<string>();
  const readerMutationCommittedRef = useRef<(kind?: CloudVaultMutationKind) => Promise<unknown>>(async () => undefined);
  const readerPersistenceErrorRef = useRef<(error: unknown) => Promise<boolean>>(async () => false);
  const readerSettingsController = useReaderSettingsDraft({
    repository: readerRepository,
    initialSettings: defaultSettings,
    initialSettingsLoaded: false,
    onSaved: () => readerMutationCommittedRef.current('settings'),
    onSaveError: async (error) => {
      if (!(await readerPersistenceErrorRef.current(error))) {
        showToast('읽기 설정을 저장하지 못했습니다.', 'danger');
      }
    },
    notify: showToast,
  });
  const annotationsController = useAnnotationsController({
    repository: readerRepository,
    reader: readerScreenHandle,
    novel: selectedNovel,
    chapter: currentChapter,
    chapters,
    activeParagraphId:
      localReadingPosition && currentChapter && localReadingPosition.chapterId === currentChapter.id
        ? localReadingPosition.paragraphId
        : undefined,
    readerProgress,
    openChapter: (chapter, position) =>
      bookWorkspace.openChapter(chapter, { restore: true, novel: selectedNovel, position }),
    onMutationCommitted: () => readerMutationCommittedRef.current('annotations'),
    onNavigated: () => {
      if (addonOpen && addonTab === 'notes' && window.matchMedia('(max-width: 699px)').matches) setAddonOpen(false);
    },
    onPersistenceError: (error) => readerPersistenceErrorRef.current(error),
    notify: showToast,
  });
  const {
    settings,
    setPersistedSettings: setReaderSettings,
    updateSettings,
    refreshSettings,
    open: settingsOpen,
  } = readerSettingsController;
  const syncOutboxDetails = useSyncOutboxDetails(
    readerRepository,
    syncPanelOpen || settingsOpen,
    `${syncState?.updatedAt}:${syncState?.nextSequence}:${syncState?.pendingCount}`,
  );
  const downloadSettingsScope =
    readerRuntime.session?.storageScope ??
    `${remoteApiClient?.readerSettingsScope ?? 'local'}:${readerRuntime.session?.storageScope ?? selfHostAuth?.account.username ?? 'local'}`;
  const legacyDownloads = useMemo(() => legacyDownloadPolicy(downloadSettingsScope), [downloadSettingsScope]);
  useEffect(() => {
    if (!remoteApiClient) return;
    let active = true;
    const refresh = () => {
      void refreshSettings(() => readerRepository.getSettings())
        .then((next) => {
          if (!active || !next) return;
          if (!next.downloadPolicy)
            updateSettings((current) =>
              current.downloadPolicy ? current : { ...current, downloadPolicy: legacyDownloads },
            );
        })
        .catch(() => undefined);
    };
    if (readerSettingsController.open) refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [
    remoteApiClient,
    readerRepository,
    setReaderSettings,
    readerSettingsController.open,
    refreshSettings,
    updateSettings,
    legacyDownloads,
  ]);
  const openReaderSettings = useCallback(() => {
    setUpdatesRequest(0);
    setSettingsInitialTab(undefined);
    readerSettingsController.openPanel();
  }, [readerSettingsController]);
  const openExternalSourceSettings = useCallback(() => {
    setUpdatesRequest(0);
    setSettingsInitialTab('sources');
    readerSettingsController.openPanel();
  }, [readerSettingsController]);
  const openServerSettings = useCallback(() => {
    setUpdatesRequest(0);
    setSettingsInitialTab('server');
    readerSettingsController.openPanel();
  }, [readerSettingsController]);
  const trustedAnalysisWorkflows = extensionRuntime.trustedExtensions.getAnalysisWorkflows();
  const baseBookAITTSPreparationRunner = useMemo(
    () =>
      bookAnalysisWorkflowGateway ? new GatewayBookAITTSPreparationRunner(bookAnalysisWorkflowGateway) : undefined,
    [bookAnalysisWorkflowGateway],
  );
  const managedBookWorkflow = resolveTrustedBookAITTSWorkflow({
    workflows: trustedAnalysisWorkflows,
    runnerWorkflowIds: baseBookAITTSPreparationRunner ? extensionRuntime.bookAITTSRunners.listWorkflowIds() : [],
    bookId: selectedNovel?.id,
    preferences: settings.aiWorkflows,
  });
  const bookAITTSPreparationRunner = useMemo(
    () =>
      baseBookAITTSPreparationRunner && managedBookWorkflow.active
        ? extensionRuntime.bookAITTSRunners.resolve(
            managedBookWorkflow.active.descriptor.id,
            baseBookAITTSPreparationRunner,
          )
        : undefined,
    [baseBookAITTSPreparationRunner, extensionRuntime, managedBookWorkflow.active],
  );
  const readingProfile = useMemo(
    () => resolveReadingProfile(settings, view !== 'library' ? selectedNovel?.id : undefined),
    [selectedNovel?.id, settings, view],
  );
  const effectiveReaderSettings = useMemo(
    () => settingsWithResolvedReadingProfile(settings, view !== 'library' ? selectedNovel?.id : undefined),
    [selectedNovel?.id, settings, view],
  );
  const readingBookOverrideEnabled = view !== 'library' && hasBookReadingProfile(settings, selectedNovel?.id);
  const activeReaderFont = useActiveReaderFont(personalizationRepository, readingProfile.fontId);
  useEffect(() => {
    if (activeReaderFont.failed) showToast('사용자 글꼴을 불러오지 못해 기본 글꼴로 표시합니다.', 'warning');
  }, [activeReaderFont.failed, showToast]);
  const changeReadingProfile = (patch: Parameters<typeof updateGlobalReadingProfile>[1]) => {
    updateSettings((previous) =>
      view !== 'library' && selectedNovel && hasBookReadingProfile(previous, selectedNovel.id)
        ? updateBookReadingProfile(previous, selectedNovel.id, patch)
        : updateGlobalReadingProfile(previous, patch),
    );
  };
  const setReadingBookOverrideEnabled = (enabled: boolean) => {
    if (!selectedNovel || view === 'library') return;
    updateSettings((previous) =>
      enabled
        ? updateBookReadingProfile(previous, selectedNovel.id, {})
        : resetBookReadingProfile(previous, selectedNovel.id),
    );
  };
  const ttsPlaybackSettings = useMemo(
    () => resolveTTSPlaybackSettings(settings, selectedNovel?.id),
    [selectedNovel?.id, settings],
  );
  const ttsAudioSession = useMemo(() => new BrowserAudioSession(undefined, true), []);
  const fixedDocumentTextRepository = useMemo(
    () => new (createDocumentTextStore(readerRuntime.auxiliaryDatabase).IndexedDbDocumentTextRepository)(),
    [readerRuntime.auxiliaryDatabase],
  );
  const hostedTTSOfflineCache = useMemo(
    () => new (createHostedTTSOfflineStore(readerRuntime.auxiliaryDatabase).IndexedDbHostedTTSOfflineCache)(),
    [readerRuntime.auxiliaryDatabase],
  );
  const ttsControllerChapterId =
    view === 'document' && selectedNovel ? `fixed_document_${selectedNovel.id}` : currentChapter?.id;
  const ttsAccountScope = readerRuntime.session?.storageScope ?? selfHostAuth?.account.username;
  const ttsContentIdentity = useRef(new TTSContentIdentity());
  const ttsContentOwner = ttsContentIdentity.current.update(selectedNovel, currentChapter);
  const ttsSessionOwner = useMemo(
    () => ({
      runtime: readerRuntime,
      account: ttsAccountScope,
      revision: ttsContentOwner,
      gateway: ttsCacheGateway,
      client: providerApiClient,
    }),
    [readerRuntime, ttsAccountScope, ttsContentOwner, ttsCacheGateway, providerApiClient],
  );
  const ttsPositionWriter = useRef<ReturnType<typeof createTTSPositionWriter>>();
  useEffect(() => {
    const writer = createTTSPositionWriter();
    ttsPositionWriter.current = writer;
    return () => writer.close();
  }, [ttsSessionOwner]);
  const [preparedChoice, setPreparedChoice] = useState<{ owner: object; id: string; label: string }>();
  const preparedChoiceRef = useRef(preparedChoice);
  preparedChoiceRef.current = preparedChoice;
  useEffect(() => {
    if (!addonOpen || addonTab !== 'tts' || view !== 'reader') setSpokenPreviewRequest(undefined);
  }, [addonOpen, addonTab, view]);
  const activePrepared = preparedChoice?.owner === ttsSessionOwner ? preparedChoice : undefined;
  const preparedPlanRef = useRef<{ owner: object; plan: PreparedNarration }>();
  const clearPreparedChoice = () => {
    preparedChoiceRef.current = undefined;
    preparedPlanRef.current = undefined;
    setPreparedChoice(undefined);
  };
  const listeningMode = activePrepared ? 'plain' : (ttsPlaybackSettings.mode ?? 'plain');
  const plainMode = listeningMode === 'plain';
  const plainServerSelected = !!activePrepared || (plainMode && ttsPlaybackSettings.voiceSource === 'server');
  const ttsExecutionController = useTTSExecutionController({
    sessionOwner: ttsSessionOwner,
    systemTTS,
    audioSession: ttsAudioSession,
    providerClient: providerApiClient,
    bookId: selectedNovel?.id,
    chapterId: ttsControllerChapterId,
    volume: ttsPlaybackSettings.volume,
    playbackRate: plainServerSelected ? ttsPlaybackSettings.rate : 1,
    sleepTimerPreset: ttsPlaybackSettings.sleepTimerDefault,
    preserveSystemPlaybackOnUnmount: platformRuntime.kind === 'tauri-mobile',
  });
  const syncExternalTTSPlayback = ttsExecutionController.syncExternalPlayback;
  const ttsIndex = ttsExecutionController.index;
  const ttsPlaying = ttsExecutionController.playing;
  const ttsPaused = ttsExecutionController.paused;
  const activeTTSPlayback = ttsExecutionController.activePlayback;
  useListeningSession({
    repository: personalizationRepository,
    bookId: selectedNovel?.id,
    active: ttsExecutionController.itemActive && !ttsPaused,
  });
  const hostedTTSJob = ttsExecutionController.hostedJob;
  const hostedTTSBusy = ttsExecutionController.hostedBusy;
  const hostedTTSStatus = ttsExecutionController.hostedStatus;
  const bookPlaybackCoordinator = useMemo(() => new BookPlaybackCoordinator(), []);
  const mediaSession = useMemo(() => new BrowserMediaSessionAdapter(), []);
  const [ttsResumeRecord, setTTSResumeRecord] = useState<TTSPlaybackResumeRecord>();
  const [ttsListeningPosition, setTTSListeningPosition] = useState<ListeningPosition>();
  const restoredNativeUtteranceRef = useRef<string>();
  const {
    job: offlineTTSDownloadJob,
    error: offlineTTSDownloadError,
    cacheStatus: hostedOfflineCacheStatus,
    policy: offlineTTSRecoveryPolicy,
    setPolicy: setOfflineTTSRecoveryPolicy,
    refresh: refreshOfflineTTSDownloadJob,
    requestStorage: requestHostedOfflineStorage,
    removeStaleAudio: removeStaleHostedOfflineAudio,
  } = useOfflineTTSDownloads({
    bookId: selectedNovel?.id,
    contentRevision: selectedNovel?.activeContentRevisionId,
    runtime: readerRuntime,
    accountKey: readerRuntime.session?.storageScope ?? selfHostAuth?.account.username,
    mobile: platformRuntime.kind === 'tauri-mobile',
    cache: hostedTTSOfflineCache,
    gateway: ttsCacheGateway,
    notify: showToast,
  });
  const hostedTtsPrefetchMetricsRef = useRef({
    targetKey: '',
    averageResolveLatencyMs: 0,
    consecutiveFailures: 0,
  });
  const voiceProfileStateRevision = useMemo(
    () => (ttsPlaybackSettings.mode === 'cast' ? voiceProfilesRevision(voiceProfiles) : undefined),
    [ttsPlaybackSettings.mode, voiceProfiles],
  );
  const ttsResumeFingerprint = useMemo(
    () =>
      ttsPlaybackSettingsFingerprint({
        settings: ttsPlaybackSettings,
        voiceRevision: voiceProfileStateRevision ?? settings.ttsVoiceURI ?? '',
      }),
    [ttsPlaybackSettings, voiceProfileStateRevision, settings.ttsVoiceURI],
  );
  useEffect(() => {
    if (platformRuntime.kind !== 'tauri-mobile') return;
    let cancelled = false;
    const applyNativePlayback = (playback: TTSStatus['playback']) => {
      if (cancelled) return;
      setTTSStatus((current) => (current ? { ...current, playback } : current));
      syncExternalTTSPlayback(playback);
    };
    const refreshNativePlayback = async () => {
      try {
        const status = await systemTTS.getStatus();
        if (cancelled) return;
        setTTSStatus(status);
        syncExternalTTSPlayback(status.playback);
      } catch {
        // Explicit voice checks report availability in the listening controls.
      }
    };
    const unsubscribe = systemTTS.subscribePlaybackState?.(applyNativePlayback);
    void refreshNativePlayback();
    const interval = window.setInterval(() => void refreshNativePlayback(), 5_000);
    return () => {
      cancelled = true;
      unsubscribe?.();
      window.clearInterval(interval);
    };
  }, [platformRuntime.kind, syncExternalTTSPlayback, systemTTS]);

  useEffect(() => {
    const playback = ttsStatus?.playback;
    const anchor = playback?.anchor;
    const utteranceId = playback?.utteranceId;
    if (
      !playback?.active ||
      !anchor ||
      !utteranceId ||
      restoredNativeUtteranceRef.current === utteranceId ||
      !selectedNovel?.activeContentRevisionId ||
      anchor.bookId !== selectedNovel.id
    )
      return;
    let cancelled = false;
    const restoreExactListeningAnchor = async () => {
      const common = {
        bookId: selectedNovel.id,
        chapterId: anchor.chapterId,
        contentRevisionId: selectedNovel.activeContentRevisionId!,
        queueItemFingerprint: anchor.queueItemFingerprint ?? `android:${utteranceId}`,
        settingsFingerprint: ttsResumeFingerprint,
      };
      const position =
        anchor.kind === 'reflowable_text'
          ? await saveListeningPosition({
              ...common,
              anchor: {
                kind: 'reflowable_text',
                paragraphId: anchor.blockId,
                startOffset: anchor.startOffset,
                endOffset: anchor.endOffset,
                reader: {
                  bookId: selectedNovel.id,
                  contentRevisionId: selectedNovel.activeContentRevisionId!,
                  sectionId: anchor.chapterId,
                  blockId: anchor.blockId,
                  blockIndex: anchor.blockIndex,
                  offset: anchor.startOffset,
                },
              },
            })
          : await (async () => {
              const block = (await fixedDocumentTextRepository.getBlocks(anchor.textRevisionId)).find(
                (candidate) => candidate.id === anchor.blockId,
              );
              if (!block) return undefined;
              return saveListeningPosition({
                ...common,
                anchor: {
                  kind: 'fixed_text',
                  bookId: selectedNovel.id,
                  pageIndex: anchor.pageIndex,
                  textRevisionId: anchor.textRevisionId,
                  blockId: anchor.blockId,
                  startOffset: anchor.startOffset,
                  endOffset: anchor.endOffset,
                  quads: fixedDocumentTtsRangeQuads(block, anchor.startOffset, anchor.endOffset),
                },
              });
            })();
      if (cancelled || !position) return;
      restoredNativeUtteranceRef.current = utteranceId;
      setTTSListeningPosition(position);
      await readerMutationCommittedRef.current('progress');
    };
    void restoreExactListeningAnchor().catch(() => {
      // Media playback remains controllable if a best-effort cursor write fails.
    });
    return () => {
      cancelled = true;
    };
  }, [fixedDocumentTextRepository, selectedNovel, ttsResumeFingerprint, ttsStatus?.playback]);
  useEffect(() => {
    const bookId = selectedNovel?.id;
    const contentRevisionId = selectedNovel?.activeContentRevisionId;
    if (!bookId) {
      setTTSResumeRecord(undefined);
      setTTSListeningPosition(undefined);
      return;
    }
    let cancelled = false;
    void loadTTSResumeSettingsFingerprint(ttsPlaybackSettings, settings.ttsVoiceURI, () =>
      readerRepository.listVoiceProfiles(bookId),
    )
      .then(async (settingsFingerprint) => {
        if (cancelled) return;
        const durable = await getListeningPosition(bookId);
        if (cancelled) return;
        if (durable && durable.contentRevisionId === contentRevisionId && durable.anchor.kind === 'reflowable_text') {
          setTTSListeningPosition(durable);
          setTTSResumeRecord({
            schemaVersion: 1,
            bookId,
            chapterId: durable.chapterId,
            paragraphIndex: durable.anchor.reader.blockIndex ?? 0,
            contentRevisionId,
            settingsFingerprint,
            updatedAt: durable.updatedAt,
          });
          return;
        }
        const loaded = loadTTSPlaybackResume(bookId);
        if (validTTSPlaybackResume(loaded, { contentRevisionId, settingsFingerprint })) {
          let paragraph: Paragraph | undefined;
          const signal = new AbortController().signal;
          for await (const page of readerRepository.iterateParagraphPages({ chapterId: loaded.chapterId, signal })) {
            paragraph = page.paragraphs.find((item) => item.index === loaded.paragraphIndex);
            if (paragraph) break;
          }
          if (cancelled) return;
          if (paragraph && contentRevisionId) {
            const migrated = await saveListeningPosition({
              bookId,
              chapterId: loaded.chapterId,
              contentRevisionId,
              queueItemFingerprint: `legacy:${paragraph.id}:0`,
              settingsFingerprint,
              updatedAt: loaded.updatedAt,
              anchor: {
                kind: 'reflowable_text',
                paragraphId: paragraph.id,
                startOffset: 0,
                endOffset: 0,
                reader: {
                  bookId,
                  contentRevisionId,
                  sectionId: loaded.chapterId,
                  blockId: paragraph.id,
                  blockIndex: loaded.paragraphIndex,
                  offset: 0,
                },
              },
            });
            if (cancelled) return;
            setTTSListeningPosition(migrated);
            await readerMutationCommittedRef.current('progress');
            clearTTSPlaybackResume(bookId);
          }
          setTTSResumeRecord(loaded);
          return;
        }
        if (loaded) clearTTSPlaybackResume(bookId);
        if (durable && durable.contentRevisionId !== contentRevisionId) {
          await clearListeningPosition(bookId);
          await readerMutationCommittedRef.current('progress');
        }
        setTTSListeningPosition(undefined);
        setTTSResumeRecord(undefined);
      })
      .catch(() => {
        if (!cancelled) setTTSResumeRecord(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [
    readerRepository,
    selectedNovel?.activeContentRevisionId,
    selectedNovel?.id,
    ttsPlaybackSettings,
    voiceProfileStateRevision,
    settings.ttsVoiceURI,
  ]);
  const providerSettings = useProviderSettingsController({
    apiClient: providerApiClient,
    controlClient: providerControlClient,
    desktopMode: isDesktopProviderRuntime,
    platformKind: platformRuntime.kind,
    analysisRunning: remoteAnalysisRunning,
    ttsPlaybackBusy: ttsPlaying || hostedTTSBusy,
    notify: showToast,
  });
  const providerSettingsBundle = providerSettings.bundle;
  const providerCatalog = providerSettings.catalog;
  const providerSettingsDrafts = providerSettings.drafts;
  const providerSecretStatuses = providerSettings.secretStatuses;
  const hostedTTSVoicesByProvider = providerSettings.voicesByProvider;
  const hostedTTSVoicesLoadingProvider = providerSettings.voicesLoadingProvider;
  const refreshHostedTTSVoices = providerSettings.refreshVoices;
  const voiceProfileSample = useMemo(() => new VoiceSamplePlayback(), []);
  const stopSettingsSamples = providerSettings.stopSamples;
  const stopProviderSamples = useCallback(() => {
    stopSettingsSamples();
    voiceProfileSample.stop();
  }, [voiceProfileSample, stopSettingsSamples]);
  useEffect(() => () => voiceProfileSample.stop(), [voiceProfileSample, ttsSessionOwner, ttsControllerChapterId]);
  const providerSettingsPanelController = providerSettings.panelController;
  const providerSettingsLoading = providerSettingsPanelController.loading;
  const refreshProviderSettings = providerSettings.refresh;
  const {
    bookmarks,
    highlights,
    notes,
    setBookmarks,
    setHighlights,
    setNotes,
    view: annotationView,
    toggleBookmark,
    setHighlight: addHighlight,
  } = annotationsController;
  const chapterAnnotationCounts = annotationView.chapterCounts;
  const bookWorkspaceProjection = useBookWorkspaceProjection(bookWorkspaceState, chapterAnnotationCounts);
  const connectedSyncSelection = useMemo(
    () => ({
      view,
      bookId: selectedNovel?.id,
      chapterId: currentChapter?.id,
      chapterProgress: readerProgress,
      book: selectedNovel,
      chapter: currentChapter,
    }),
    [currentChapter, readerProgress, selectedNovel, view],
  );

  const readerThemeColors = resolveReaderThemeColors(readingProfile);

  const styleVars = {
    '--reading-font-size': `${readingProfile.fontSize}px`,
    '--reading-font-weight': String(readingProfile.fontWeight),
    '--reading-line-height': String(readingProfile.lineHeight),
    '--reading-letter-spacing': `${readingProfile.letterSpacing}em`,
    '--reading-word-spacing': `${readingProfile.wordSpacing}em`,
    '--reading-paragraph-spacing': `${readingProfile.paragraphSpacing}em`,
    '--reading-first-line-indent': `${readingProfile.firstLineIndent}em`,
    '--reading-text-align': readingProfile.textAlign,
    '--reading-word-break':
      readingProfile.lineBreak === 'anywhere'
        ? 'break-all'
        : readingProfile.lineBreak === 'keep_words'
          ? 'keep-all'
          : 'keep-all',
    '--reading-overflow-wrap': readingProfile.lineBreak === 'keep_words' ? 'break-word' : 'anywhere',
    '--reading-font-style': readingProfile.fontStyle,
    '--reading-text-decoration': readingProfile.textDecoration,
    '--reading-margin-x': `${readingProfile.marginX}vw`,
    '--reading-margin-y': `${readingProfile.marginY}vh`,
    '--reading-width': `${readingProfile.contentWidth}px`,
    '--reading-foreground': readerThemeColors.foreground,
    '--reading-background': readerThemeColors.background,
    '--reading-brightness': String(readingProfile.brightness),
    '--reading-font-family': activeReaderFont.family,
  } as CSSProperties;

  const completeServerAttach = useCallback((novel: Novel) => serverAttachCompletionRef.current(novel), []);
  const serverAttach = useServerAttachController({
    service: serverAttachService,
    novel: selectedNovel,
    onAttached: completeServerAttach,
    notify: showToast,
  });
  const serverAttachProgress = serverAttach.progress;
  const serverAttachPercent = serverAttach.percent;
  const serverAttachBusy = serverAttach.busy;

  useEffect(() => {
    voiceProfilesRef.current = voiceProfiles;
  }, [voiceProfiles]);

  const revealChrome = useCallback(() => readerScreenHandle.revealChrome(), [readerScreenHandle]);
  const setReaderMode = useCallback((mode: ReaderMode) => readerScreenHandle.setMode(mode), [readerScreenHandle]);
  const cachedParagraphById = useCallback(
    (paragraphId: string) => readerScreenHandle.getCachedParagraphById(paragraphId),
    [readerScreenHandle],
  );
  const scrollToParagraph = useCallback(
    (paragraphId: string) => readerScreenHandle.scrollToParagraph(paragraphId),
    [readerScreenHandle],
  );

  const resetParagraphCache = useCallback(() => readerScreenHandle.resetContent(), [readerScreenHandle]);

  const {
    connectedSyncController,
    flushSyncState,
    refreshAfterLocalMutation: refreshConnectedAfterLocalMutation,
    refreshNovels,
    refreshRemoteServerState,
    refreshSyncState,
  } = useConnectedReaderSync({
    runtime: readerRuntime,
    selection: connectedSyncSelection,
    serverAttachBusy,
    resetParagraphCache,
    bindings: {
      setReaderSettings,
      setNovels,
      replaceSelection,
      setBookmarks,
      setHighlights,
      setNotes,
      setSegments: setSegmentsState,
      setCharacters,
      setVoiceProfiles,
      setSyncState,
      setSyncFlushing,
      setActiveChapterId: (id) => {
        activeChapterIdRef.current = id;
      },
    },
  });
  const refreshAfterLocalMutation = useCallback(
    async (kind: CloudVaultMutationKind = 'library') => {
      const result = await refreshConnectedAfterLocalMutation(kind);
      setCloudVaultMutationRevisions((current) => ({ ...current, [kind]: current[kind] + 1 }));
      return result;
    },
    [refreshConnectedAfterLocalMutation],
  );
  const bookEnrichmentService = useMemo(
    () =>
      libraryCatalogRepository && bookAssetRepository
        ? new BookEnrichmentService({
            registry: extensionRuntime.trustedExtensions,
            repository: bookEnrichmentRepository,
            books: readerRepository,
            catalog: libraryCatalogRepository,
            assets: bookAssetRepository,
          })
        : undefined,
    [bookAssetRepository, bookEnrichmentRepository, extensionRuntime, libraryCatalogRepository, readerRepository],
  );
  const bookEnrichment = useBookEnrichmentController({
    service: bookEnrichmentService,
    refreshNovels,
    refreshAfterMutation: refreshAfterLocalMutation,
    notify: showToast,
  });
  const webNovelMetadataCollector = extensionRuntime.webNovelMetadataCollector;
  const waitForSourceReadingHistory = useSelfHostIntegrationSettings({
    allowLegacyImport: !readerRuntime.session || readerRuntime.session.context.legacyDataOwner,
    signal: readerRuntime.session?.signal,
    enabled: readerRuntime.mode === 'remote',
    client: remoteApiClient,
    extensionManager: extensionRuntime.manager,
    metadataCollector: webNovelMetadataCollector,
    externalSourceState,
    sourceBrokers: allowSharedSourceIntegrations ? [suwayomiExternalSourceBroker, textServerExternalSourceBroker] : [],
    onApplied: () => setExternalSourceBrokerRevision((value) => value + 1),
    notify: showToast,
  });
  const webNovelMetadataCollectorSnapshot = useSyncExternalStore(
    webNovelMetadataCollector.subscribe,
    webNovelMetadataCollector.getSnapshot,
    webNovelMetadataCollector.getSnapshot,
  );
  const webNovelMetadataExtensionEnabled =
    extensionSnapshots.find((extension) => extension.id === WEBNOVEL_METADATA_ENRICHMENT_EXTENSION_ID)?.enabled ===
    true;
  useEffect(() => {
    if (!webNovelMetadataExtensionEnabled) {
      webNovelMetadataCollector.disconnect();
      void webNovelMetadataCollector.stopManagedRuntime();
    }
  }, [webNovelMetadataCollector, webNovelMetadataExtensionEnabled]);
  useEffect(() => {
    if (webNovelMetadataExtensionEnabled && webNovelMetadataCollectorSnapshot.connectionState === 'disconnected') {
      void webNovelMetadataCollector.connect();
    }
  }, [webNovelMetadataCollector, webNovelMetadataCollectorSnapshot.connectionState, webNovelMetadataExtensionEnabled]);
  const bookEnrichmentAutomation = useBookEnrichmentAutomation({
    ready: bootstrapState.status === 'ready',
    enabled: webNovelMetadataExtensionEnabled,
    books: novels,
    runner: bookEnrichmentService,
    providerId: WEBNOVEL_METADATA_ENRICHMENT_PROVIDER_ID,
    automaticLookup: webNovelMetadataCollectorSnapshot.settings.automaticLookup,
    automaticApply: webNovelMetadataCollectorSnapshot.settings.automaticApply,
    refreshLibrary: async () => {
      await Promise.all([refreshNovels(), refreshAfterLocalMutation()]);
    },
    notify: showToast,
  });
  const libraryManagement = useLibraryManagementController({
    catalog: libraryCatalogRepository,
    assets: bookAssetRepository,
    getNovel: (bookId) => readerRepository.getNovel(bookId),
    refreshNovels,
    refreshAfterMutation: refreshAfterLocalMutation,
    notify: showToast,
    confirm: (message) => window.confirm(message),
  });
  serverAttachCompletionRef.current = async (attachedNovel) => {
    const state = syncService ? await flushSyncState() : await refreshSyncState();
    if (!state) return undefined;
    await refreshNovels();
    if (activeNovelIdRef.current !== attachedNovel.id) return state;

    const freshNovel = await readerRepository.getNovel(attachedNovel.id);
    if (!freshNovel) return state;
    const expectedChapterId = activeChapterIdRef.current;
    const [freshChapters, freshBookmarks, freshHighlights, freshNotes] = await Promise.all([
      readerRepository.listChapters(freshNovel.id),
      readerRepository.listBookmarks(freshNovel.id),
      readerRepository.listHighlights(freshNovel.id),
      readerRepository.listNotes(freshNovel.id),
    ]);
    if (activeNovelIdRef.current !== attachedNovel.id) return state;
    const shouldRefreshCurrentChapter = Boolean(expectedChapterId && activeChapterIdRef.current === expectedChapterId);
    let freshCurrentChapter: Chapter | undefined;
    if (shouldRefreshCurrentChapter && expectedChapterId) {
      freshCurrentChapter = (await readerRepository.getChapter(expectedChapterId)) ?? freshChapters[0];
      if (activeNovelIdRef.current !== attachedNovel.id) return state;
    }
    const currentChapterStillExpected = Boolean(
      shouldRefreshCurrentChapter && expectedChapterId && activeChapterIdRef.current === expectedChapterId,
    );
    replaceSelection({
      selectedNovel: freshNovel,
      chapters: freshChapters,
      ...(currentChapterStillExpected ? { currentChapter: freshCurrentChapter } : undefined),
    });
    setBookmarks(freshBookmarks);
    setHighlights(freshHighlights);
    setNotes(freshNotes);
    if (currentChapterStillExpected) resetParagraphCache();
    return state;
  };
  readerMutationCommittedRef.current = refreshAfterLocalMutation;
  readerPersistenceErrorRef.current = async (error) => {
    if (!(error instanceof RemoteMutationConflictError)) return false;
    showToast('서버에 더 최신 변경이 있어 저장하지 못했습니다. 서버 상태를 새로고침합니다.', 'warning');
    if (readerRuntime.mode === 'remote') void refreshRemoteServerState({ silent: true });
    else void refreshSyncState();
    return true;
  };

  const backupFeature = useBackupController({
    repository: backupRepository,
    onExported: product?.onBackupExported,
    documentIo,
    refreshLibrary: async () => {
      await refreshNovels();
    },
    notify: showToast,
  });
  const cloudVault = useCloudVaultController({
    repository: readerRepository,
    assets: bookAssetRepository,
    importService,
    catalog: libraryCatalogRepository,
    personalization: personalizationRepository,
    deviceId: localDeviceId,
    serverSyncConnected: Boolean(syncService),
    refreshLibrary: async () => {
      await Promise.all([refreshNovels(), libraryManagement.refresh()]);
    },
    notify: showToast,
    confirm: (message) => window.confirm(message),
    dropboxAppKey: dropboxCloudVaultAppKey,
    externalProvider: readerRuntime.session ? undefined : (product?.cloudVaultProvider ?? platformCloudVaultProvider),
    localMutationRevisions: cloudVaultMutationRevisions,
  });

  const chapterStructureFeature = useChapterStructureController({
    repository: chapterStructureRepository,
    onApplied: async (bookId) => {
      await refreshNovels();
      await refreshAfterLocalMutation();
      const fresh = await readerRepository.getNovel(bookId);
      if (fresh) await bookWorkspace.openNovel(fresh);
    },
    notify: showToast,
  });

  const openImportedSeriesRef = useRef<(novel: Novel) => Promise<void>>();
  const importFeature = useImportController({
    importService,
    documentIo,
    assets: bookAssetRepository,
    getNovel: (id) => readerRepository.getNovel(id),
    listNovels: () => readerRepository.listNovels(),
    listChapters: (novelId) => readerRepository.listChapters(novelId),
    onImportCommitted: async () => {
      await refreshNovels();
    },
    onImportSettled: async () => {
      await refreshAfterLocalMutation();
    },
    onOpenRequested: async (novel) => {
      const fresh = (await readerRepository.getNovel(novel.id)) ?? novel;
      if (fresh.format === 'image_archive' && (fresh.documentSectionCount ?? 0) > 0) {
        await openImportedSeriesRef.current?.(fresh);
      } else {
        await bookWorkspace.openNovel(fresh);
      }
    },
    notify: showToast,
  });
  const libraryFolderFeature = useLibraryFolderController({
    io: libraryFolderIo,
    state: libraryFolderState,
    importService,
    getNovel: (id) => readerRepository.getNovel(id),
    listNovels: () => readerRepository.listNovels(),
    onLibraryChanged: async () => {
      await refreshNovels();
      await refreshAfterLocalMutation();
    },
    notify: showToast,
  });
  const externalSourceFeature = useExternalSourceController({
    getReadingPosition: (novelId) => readerRepository.getReadingPosition(novelId),
    getParagraphPage: (chapterId, pageIndex, signal) => readerRepository.getParagraphPage(chapterId, pageIndex, signal),
    saveStreamPosition: (pageIndex, chapter, novel, fraction) =>
      readerRepository.saveReadingPosition({
        novelId: novel.id,
        expectedContentRevisionId: novel.activeContentRevisionId,
        chapterId: chapter.id,
        documentSectionId: chapter.documentSectionId,
        scrollTop: pageIndex,
        chapterProgress: 1,
        paragraphIndex: 1,
        offsetInParagraph: fixedDocumentOffset(fraction),
      }),
    saveTextPosition: (input) => readerRepository.saveReadingPosition(input),
    clearReadingHistory: async (novelId) => {
      await readingSession.flush();
      await readerRepository.clearReadingPosition(novelId);
    },
    downloadPolicy: settings.downloadPolicy ?? legacyDownloads,
    updateDownloadPolicy: (patch) =>
      updateSettings((previous) => ({
        ...previous,
        downloadPolicy: {
          ...legacyDownloads,
          ...previous.downloadPolicy,
          ...patch,
        },
      })),
    readingActive: view === 'reader' || view === 'document',
    settingsScope: downloadSettingsScope,
    waitForReadingHistory: waitForSourceReadingHistory,
    readingTarget:
      (view === 'reader' || view === 'document') && selectedNovel && currentChapter?.documentSectionId
        ? { novelId: selectedNovel.id, sectionId: currentChapter.documentSectionId }
        : undefined,
    registry: externalSourceRegistry,
    hostContext: externalSourceHostContext,
    state: externalSourceState,
    importService,
    assets: bookAssetRepository,
    extensionRevision: extensionRevision + externalSourceBrokerRevision + (installedSnapshot?.revision ?? 0),
    libraryRevision: cloudVaultMutationRevisions.library,
    captureChapterReadBaseline: bookWorkspace.captureChapterReadBaseline,
    getNovel: (id) => readerRepository.getNovel(id),
    listChapters: (novelId) => readerRepository.listChapters(novelId),
    openNovel: (novel, target) =>
      target?.documentSectionId
        ? bookWorkspace.openDocumentSection(
            novel,
            target.documentSectionId,
            target.documentSectionTitle,
            target.chapters,
            target.readerOptions,
            target.readBaseline,
          )
        : bookWorkspace.openNovel(novel),
    listNovels: (options) => readerRepository.listNovels(options),
    prefetchChapter: bookWorkspace.prefetchSourceChapter,
    onLibraryItemCommitted: async (novel) => {
      await bookWorkspace.publishImportedNovel(novel);
    },
    onLibraryChanged: async () => {
      await Promise.all([refreshNovels(), refreshAfterLocalMutation()]);
    },
    notify: showToast,
    confirm: (message) => window.confirm(message),
  });
  useEffect(() => {
    if (settingsOpen || externalSourceFeature.open) void remoteFiles?.refresh().catch(() => undefined);
  }, [remoteFiles, settingsOpen, externalSourceFeature.open]);
  const readingSession = useReaderSession({
    active:
      externalSourceFeature.open && externalSourceFeature.streaming
        ? Boolean(externalSourceFeature.streamingBookId)
        : (view === 'reader' || view === 'document') && Boolean(selectedNovel),
    repository: readerRepository,
    novelId:
      externalSourceFeature.open && externalSourceFeature.streaming
        ? externalSourceFeature.streamingBookId
        : selectedNovel?.id,
    statsVisible: view === 'reader' && addonOpen && addonTab === 'stats',
    onStarted: bookWorkspace.resetReaderSessionTime,
    onCommitted: bookWorkspace.commitSessionTime,
    onFailed: ignoreReaderSessionPersistenceFailure,
    onDisplayChanged: bookWorkspace.setReaderSessionDisplaySeconds,
    personalizationRepository,
  });
  const discovery = useDiscoveryController(
    externalSourceRegistry,
    externalSourceHostContext,
    remoteApiClient?.readerSettingsScope ?? 'local',
    readerRuntime.mode === 'remote' ? remoteApiClient : undefined,
  );
  const startupSettled = useStartupScreen({
    ready: bootstrapState.status === 'ready',
    preference: settings.startupScreen,
    shelvesReady: libraryManagement.shelvesReady === true,
    shelves: libraryManagement.shelves,
    discoveryReady: discovery.ready || Boolean(discovery.error),
    tabs: discovery.config.tabs,
    discoveryScope: discovery.scope,
    atLibraryRoot: view === 'library' && !externalSourceFeature.open && !discovery.active,
    setShelf: libraryManagement.setActiveShelf,
    openDiscovery: () => discovery.setActive(true),
  });
  useSessionExtensionUpdates({
    ready: bootstrapState.status === 'ready' && externalSourceBrokerRevision > 0,
    manager: installedExtensions,
    suwayomi: externalSourceFeature.sources.find((source) => source.id === SUWAYOMI_EXTERNAL_SOURCE_ID)
      ?.extensionManager,
    notify: showToast,
    openUpdates: () => {
      setUpdatesRequest((value) => value + 1);
      setSettingsInitialTab('sources');
      readerSettingsController.openPanel();
    },
  });
  openImportedSeriesRef.current = externalSourceFeature.showLocalSeries;
  const importBusy = importFeature.busy;

  const latestRemoteRefreshRef = useRef(refreshRemoteServerState);

  useEffect(() => {
    latestRemoteRefreshRef.current = refreshRemoteServerState;
  }, [refreshRemoteServerState]);

  useEffect(() => {
    remoteAutoRefreshGenerationRef.current += 1;
    remoteAutoRefreshBusyRef.current = false;
    return () => {
      remoteAutoRefreshGenerationRef.current += 1;
      remoteAutoRefreshBusyRef.current = false;
    };
  }, [connectedSyncController]);

  useLayoutEffect(() => {
    bookWorkspaceTransitionRef.current = {
      flushReaderSession: () => flushReaderBoundary(() => readerScreenHandle.flushSession(), readingSession.flush),
      resetAnalysis: analysisExecutionController.reset,
      stopChapterTTS: ttsExecutionController.stopAll,
      stopReaderTTS: () => {
        ttsExecutionController.stopAll();
        stopProviderSamples();
      },
      activateChapter: (chapterId) => {
        activeChapterIdRef.current = chapterId;
      },
      prepareReaderOpen: (chapterId, options) => readerScreenHandle.prepareOpen(chapterId, options),
    };
    bookWorkspaceAdjacentRef.current = {
      loadBookAnnotations: async (novelId) => {
        const [bookmarks, highlights, notes] = await Promise.all([
          readerRepository.listBookmarks(novelId),
          readerRepository.listHighlights(novelId),
          readerRepository.listNotes(novelId),
        ]);
        return { bookmarks, highlights, notes };
      },
      applyBookAnnotations: ({ bookmarks, highlights, notes }, expected) => {
        setBookmarks(publishReaderSnapshot(bookmarks, expected?.bookmarks));
        setHighlights(publishReaderSnapshot(highlights, expected?.highlights));
        setNotes(publishReaderSnapshot(notes, expected?.notes));
      },
      loadReaderArtifacts: (chapterId, novelId, preparation) =>
        loadBookWorkspaceReaderArtifacts(readerRepository, chapterId, novelId, preparation),
      preloadReaderBody: (novel, chapter, options) =>
        preloadBookWorkspaceReaderBody(readerRepository, novel, chapter, options),
      applyReaderArtifacts: ({ segments, characters, voiceProfiles }, expected) => {
        // A sync refresh or completed edit may have published fresher data during hydration.
        setSegmentsState(publishReaderSnapshot(segments, expected?.segments));
        setCharacters(publishReaderSnapshot(characters, expected?.characters));
        setVoiceProfiles(publishReaderSnapshot(voiceProfiles, expected?.voiceProfiles));
      },
      resetCorrection: () => setCorrectionTarget(undefined),
      resetAnnotationEditor: annotationsController.resetEditor,
      refreshNovels,
      refreshAfterLocalMutation,
      refreshSyncState,
      refreshAfterLocationConflict: () => void latestRemoteRefreshRef.current({ silent: true }),
    };
  });

  const syncConnectedProviderState = useCallback(
    async (phase: 'before_job' | 'after_job') => {
      if (!syncService) return true;
      const state = await flushSyncState();
      if (state?.status === 'idle') return true;

      const label = state ? syncStatusLabel(state) : '동기화 상태 없음';
      showToast(
        phase === 'before_job'
          ? `서버 provider 작업 전에 로컬 변경을 동기화하지 못했습니다: ${label}`
          : `서버 provider 결과를 로컬에 반영하지 못했습니다: ${label}`,
        phase === 'before_job' ? 'warning' : 'danger',
      );
      return false;
    },
    [flushSyncState, showToast, syncService],
  );

  const connectedProviderTargetStillActive = useCallback(
    (bookId: string, chapterId?: string) => {
      const bookStillActive = activeNovelIdRef.current === bookId;
      const chapterStillActive = !chapterId || activeChapterIdRef.current === chapterId;
      if (bookStillActive && chapterStillActive) return true;
      showToast('동기화 후 현재 선택이 바뀌어 서버 provider 작업을 중단했습니다.', 'warning');
      return false;
    },
    [showToast],
  );

  const ensureConnectedProviderServerBookAttached = useCallback(
    async (bookId: string, chapterIds: string[] = [], options: { silent?: boolean } = {}) => {
      if (!syncApiClient || remoteApiClient) return true;
      const localBook = selectedNovel?.id === bookId ? selectedNovel : novels.find((novel) => novel.id === bookId);
      const chapterTextHashById = Object.fromEntries(
        chapters
          .filter((chapter) => chapter.novelId === bookId && chapterIds.includes(chapter.id))
          .map((chapter) => [chapter.id, chapter.textHash]),
      );
      const check = await verifyConnectedProviderServerBookAttached(syncApiClient, bookId, chapterIds, {
        normalizedTextHash: localBook?.normalizedTextHash,
        chapterTextHashById,
      });
      if (check.ok) return true;
      if (!options.silent) {
        setSyncPanelOpen(true);
        showToast(
          check.reason === 'missing_chapter' || check.reason === 'stale_chapter' || check.reason === 'stale_book'
            ? '서버 provider 작업 전에 이 책의 최신 본문을 self-host 서버에 다시 연결해야 합니다. 동기화 패널에서 "서버 본문 연결"을 실행하세요.'
            : '서버 provider 작업 전에 이 책의 본문을 self-host 서버에 먼저 연결해야 합니다. 동기화 패널에서 "서버 본문 연결"을 실행하세요.',
          'warning',
        );
      }
      return false;
    },
    [chapters, novels, remoteApiClient, selectedNovel, showToast, syncApiClient],
  );

  const bookAIWorkflowChapterIds = useMemo(
    () => chapters.filter((chapter) => chapter.novelId === selectedNovel?.id).map((chapter) => chapter.id),
    [chapters, selectedNovel?.id],
  );
  const bookAIWorkflowController = useBookAIWorkflowSession({
    sessionOwner: ttsSessionOwner,
    runner: bookAITTSPreparationRunner,
    bookId: selectedNovel?.id,
    chapterIds: bookAIWorkflowChapterIds,
    repository: readerRepository,
    activeChapterId: () => activeChapterIdRef.current,
    sync: syncConnectedProviderState,
    attach: ensureConnectedProviderServerBookAttached,
    publish: ({ novel, characters: loadedCharacters, voiceProfiles: loadedProfiles, segments: loadedSegments }) => {
      if (novel) {
        setSelectedNovel(novel);
        setNovels((previous) => previous.map((entry) => (entry.id === novel.id ? novel : entry)));
      }
      if (loadedCharacters) setCharacters(loadedCharacters);
      if (loadedProfiles) setVoiceProfiles(loadedProfiles);
      if (loadedSegments) setSegmentsState(loadedSegments);
    },
    openAIAddon: () => {
      setAddonOpen(true);
      setAddonTab(BOAA_AI_ADDON_ID);
    },
    notify: showToast,
  });
  const bookAIWorkflow = bookAIWorkflowController.workflow;
  const bookAIWorkflowPlan = bookAIWorkflowController.plan;
  const bookAIWorkflowLoading = bookAIWorkflowController.loading;
  const bookAIWorkflowRunning = bookAIWorkflowController.running;
  const bookAIWorkflowError = bookAIWorkflowController.error;
  const analysisReviewController = useAnalysisReviewController({
    gateway: bookAnalysisWorkflowGateway,
    workflow: bookAIWorkflow,
    bookId: selectedNovel?.id,
    resumeWorkflow: bookAIWorkflowController.resumeMonitoring,
    onReviewPromoted: async (workflow) => {
      await bookAIWorkflowController.refreshArtifacts(workflow.novelId);
    },
    notify: showToast,
  });

  const retrySyncNow = useCallback(async () => {
    if (readerRuntime.mode === 'remote') {
      const state = await refreshRemoteServerState();
      if (!state) return;
      // A successful refresh is visible in the sync status itself; only failures need a toast.
      if (state.status !== 'idle') showToast('서버 상태를 새로고침하지 못했습니다.', 'danger');
      return;
    }
    if (!syncService) {
      await refreshSyncState();
      showToast('현재 빌드는 로컬 전용입니다. 서버 동기화 주소가 설정되지 않았습니다.', 'info');
      return;
    }
    const state = await flushSyncState();
    if (!state) return;
    if (state.status === 'idle') {
      showToast('서버와 동기화했습니다.', 'success');
    } else if (state.status === 'offline' || state.status === 'conflict' || state.status === 'failed') {
      showToast(syncStatusLabel(state), state.status === 'offline' ? 'warning' : 'danger');
    }
  }, [flushSyncState, readerRuntime.mode, refreshRemoteServerState, refreshSyncState, showToast, syncService]);

  const acceptRemoteSyncState = useCallback(async () => {
    if (!syncService) return;
    const expectedNovelId = activeNovelIdRef.current;
    const expectedChapterId = activeChapterIdRef.current;
    setSyncFlushing(true);
    try {
      const result = await acceptRemoteSyncStateMutation({
        repository: readerRepository,
        remoteState: syncService,
        selectedNovelId: expectedNovelId,
        currentChapterId: expectedChapterId,
      });
      setSyncState(result.state);
      setNovels(result.novels);
      const selectionStillCurrent =
        activeNovelIdRef.current === expectedNovelId && activeChapterIdRef.current === expectedChapterId;
      if (selectionStillCurrent && result.selection.status === 'missing') {
        replaceSelection({
          selectedNovel: undefined,
          currentChapter: undefined,
          chapters: [],
          localReadingPosition: undefined,
          remoteReadingPosition: undefined,
          view: 'library',
        });
        resetParagraphCache();
        setBookmarks([]);
        setHighlights([]);
        setNotes([]);
      } else if (selectionStillCurrent && result.selection.status === 'loaded') {
        replaceSelection({
          selectedNovel: result.selection.novel,
          chapters: result.selection.chapters,
          currentChapter: result.selection.currentChapter,
          localReadingPosition: result.selection.readingPosition,
        });
        setBookmarks(result.selection.bookmarks);
        setHighlights(result.selection.highlights);
        setNotes(result.selection.notes);
        setCharacters(result.selection.characters);
        setVoiceProfiles(result.selection.voiceProfiles);
        setSegmentsState(result.selection.segments);
        if (expectedChapterId && !result.selection.currentChapter) resetParagraphCache();
      }
      const settled = result.state.status === 'idle';
      showToast(
        settled
          ? '서버 상태를 기준으로 동기화 대기열을 정리했습니다.'
          : `서버 상태를 적용했지만 동기화가 완료되지 않았습니다. ${syncStatusLabel(result.state)}`,
        settled ? 'success' : result.state.status === 'offline' ? 'warning' : 'danger',
      );
    } finally {
      setSyncFlushing(false);
    }
  }, [
    readerRepository,
    replaceSelection,
    resetParagraphCache,
    setBookmarks,
    setHighlights,
    setNotes,
    setNovels,
    showToast,
    syncService,
  ]);

  const discardSyncOutboxItem = useCallback(
    async (item: SyncOutboxItem) => {
      if (item.status === 'sending') return;
      const confirmed = window.confirm(
        '이 로컬 변경을 서버로 보내지 않고 대기열에서 폐기할까요?\n\n본문/메모 자체를 되돌리지는 않고, 해당 동기화 요청만 완료 처리합니다.',
      );
      if (!confirmed) return;

      const result = await discardSyncOutboxIds({ repository: readerRepository, ids: [item.id] });
      setSyncState(result.state);
      showToast('로컬 동기화 변경 1개를 폐기했습니다.', 'info');
    },
    [readerRepository, showToast],
  );

  const discardSyncOutboxGroup = useCallback(
    async (items: SyncOutboxItem[], label: string) => {
      const discardableItems = items.filter((item) => item.status !== 'sending');
      if (!discardableItems.length) return;
      const confirmed = window.confirm(
        `${label} 동기화 변경 ${formatCount(discardableItems.length)}개를 서버로 보내지 않고 대기열에서 지울까요?\n\n원본 AI/TTS 데이터 자체를 되돌리지는 않고, 해당 동기화 요청만 완료 처리합니다.`,
      );
      if (!confirmed) return;

      const result = await discardSyncOutboxIds({
        repository: readerRepository,
        ids: discardableItems.map((item) => item.id),
      });
      setSyncState(result.state);
      showToast(`${label} 동기화 변경 ${formatCount(discardableItems.length)}개를 지웠습니다.`, 'info');
    },
    [readerRepository, showToast],
  );

  const commitAiTtsSyncMutation = useCallback(
    (result: AiTtsSyncMutationResult, expectedNovelId: string | undefined, expectedChapterId: string | undefined) => {
      setSyncState(result.state);
      if (result.artifactReload.status === 'loaded' && activeNovelIdRef.current === expectedNovelId) {
        setCharacters(result.artifactReload.characters);
        setVoiceProfiles(result.artifactReload.voiceProfiles);
        if (activeChapterIdRef.current === expectedChapterId) setSegmentsState(result.artifactReload.segments);
      }
      return result.artifactReload.status === 'failed' ? result.artifactReload.error : undefined;
    },
    [],
  );

  const applyAiTtsSelectedLocalFields = useCallback(
    async (group: AiTtsSyncConflictGroup, remoteSnapshot: AiTtsSyncRemoteSnapshot, selectedKeys: readonly string[]) => {
      if (syncFlushing || !aiTtsRemoteSnapshotApplyAvailable(group)) return false;
      if (!group.novelId) {
        showToast('AI/TTS 동기화 묶음에 책 ID가 없습니다.', 'danger');
        return false;
      }
      if (!selectedKeys.length) {
        showToast('유지할 로컬 AI/TTS 필드를 먼저 선택하세요.', 'warning');
        return false;
      }
      const discardableItems = group.items.filter((item) => item.status !== 'sending');
      if (!discardableItems.length) return false;
      const confirmed = window.confirm(
        `${group.title} 서버 snapshot을 기준으로 적용하되 선택한 로컬 필드 ${formatCount(selectedKeys.length)}개만 유지할까요?\n\n적용 후 기존 충돌 대기열은 완료 처리되고, 병합된 결과가 새 로컬 변경으로 다시 동기화 대기열에 올라갑니다.`,
      );
      if (!confirmed) return false;
      const expectedNovelId = activeNovelIdRef.current;
      const expectedChapterId = activeChapterIdRef.current;

      setSyncFlushing(true);
      try {
        const result = await applyAiTtsSelectedLocalFieldsMutation({
          repository: readerRepository,
          group,
          remoteSnapshot,
          selectedKeys,
          artifactSelection: {
            selectedNovelId: expectedNovelId,
            currentChapterId: expectedChapterId,
            currentSegments: segments,
          },
        });
        const reloadError = commitAiTtsSyncMutation(result, expectedNovelId, expectedChapterId);
        await refreshAfterLocalMutation('aiTts');
        if (reloadError) showToast(`변경은 저장했지만 화면을 새로고치지 못했습니다: ${reloadError}`, 'warning');
        showToast(`${group.title} 선택 병합을 적용했습니다.`, 'success');
        return true;
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), 'danger');
        return false;
      } finally {
        setSyncFlushing(false);
      }
    },
    [commitAiTtsSyncMutation, readerRepository, refreshAfterLocalMutation, segments, showToast, syncFlushing],
  );

  const applyAiTtsRemoteSnapshotGroup = useCallback(
    async (group: AiTtsSyncConflictGroup, remoteSnapshot: AiTtsSyncRemoteSnapshot) => {
      if (syncFlushing || !aiTtsRemoteSnapshotApplyAvailable(group)) return false;
      const discardableItems = group.items.filter((item) => item.status !== 'sending');
      if (!discardableItems.length) return false;
      const confirmed = window.confirm(
        `${group.title} 서버 snapshot을 이 기기 상태에 적용하고 로컬 대기열 ${formatCount(discardableItems.length)}개를 완료 처리할까요?\n\n로컬 AI/TTS 원본 요청은 되돌리지 않고, 현재 기기의 voice/graph/segment 저장 상태만 서버 기준으로 맞춥니다.`,
      );
      if (!confirmed) return false;
      const expectedNovelId = activeNovelIdRef.current;
      const expectedChapterId = activeChapterIdRef.current;

      setSyncFlushing(true);
      try {
        const result = await applyAiTtsRemoteSnapshotMutation({
          repository: readerRepository,
          group,
          remoteSnapshot,
          artifactSelection: {
            selectedNovelId: expectedNovelId,
            currentChapterId: expectedChapterId,
            currentSegments: segments,
          },
        });
        const reloadError = commitAiTtsSyncMutation(result, expectedNovelId, expectedChapterId);
        if (reloadError) showToast(`변경은 저장했지만 화면을 새로고치지 못했습니다: ${reloadError}`, 'warning');
        showToast(`${group.title} 서버 snapshot을 적용했습니다.`, 'success');
        return true;
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), 'danger');
        return false;
      } finally {
        setSyncFlushing(false);
      }
    },
    [commitAiTtsSyncMutation, readerRepository, segments, showToast, syncFlushing],
  );

  const saveSyncApiBaseUrl = useCallback(() => {
    const normalized = saveStoredSyncApiBaseUrl(syncApiBaseUrlDraft);
    setSyncApiBaseUrlDraft(normalized);
    setSyncConnectionTest({ status: 'idle', normalizedBaseUrl: normalized });
    showToast(
      normalized
        ? '서버 API URL을 저장했습니다. 연결 서비스를 다시 구성합니다.'
        : '서버 API URL을 지웠습니다. 로컬 전용으로 다시 구성합니다.',
      'success',
    );
    window.setTimeout(() => {
      window.location.reload();
    }, 250);
  }, [showToast, syncApiBaseUrlDraft]);

  const testSyncConnection = useCallback(async () => {
    const candidateBaseUrl = syncApiBaseUrlDraft || readerRuntime.apiBaseUrl || '';
    const normalizedBaseUrl = normalizeSyncApiBaseUrl(candidateBaseUrl);
    setSyncConnectionTest({ status: 'testing', normalizedBaseUrl });
    const result = await testSyncApiConnection(candidateBaseUrl, apiAuthTokenDraft || resolveApiAuthToken());
    setSyncConnectionTest({
      status: result.ok ? 'ok' : 'failed',
      message: result.message,
      normalizedBaseUrl: result.normalizedBaseUrl,
    });
    showToast(
      result.ok ? '서버 연결 테스트에 성공했습니다.' : `서버 연결 테스트 실패: ${result.message}`,
      result.ok ? 'success' : 'danger',
    );
  }, [apiAuthTokenDraft, readerRuntime.apiBaseUrl, showToast, syncApiBaseUrlDraft]);

  const refreshTTSState = useCallback(async () => {
    const result = await connectedSyncController.runRuntimeTask('system-tts-refresh', {
      load: async () => {
        const [status, voiceList] = await Promise.all([
          systemTTS.getStatus().catch((): TTSStatus => ({
            supported: false,
            canSpeak: false,
            voicesAvailable: false,
            voiceCount: 0,
            message: '기기 목소리를 확인하지 못했어요. 다시 시도해 주세요.',
          })),
          systemTTS.listVoices().catch(() => []),
        ]);
        return { status, voiceList };
      },
      commit: ({ status, voiceList }) => {
        setTTSStatus(status);
        setVoices(voiceList);
      },
    });
    return result?.status;
  }, [connectedSyncController, systemTTS]);

  useEffect(() => {
    // A slow device voice service must not hold the library skeleton open.
    void refreshTTSState();
  }, [refreshTTSState]);

  const retryAppBootstrap = useAppBootstrap(connectedSyncController, async (context) => {
    if (context.isCurrent()) setBootstrapState({ status: 'loading' });
    try {
      await runGuardedAppBootstrap(context, {
        load: async () => {
          const [settings, activeNovels, trashNovels, state] = await Promise.all([
            readerRepository.getSettings(),
            readerRepository.listNovels(),
            libraryCatalogRepository?.listTrash() ?? Promise.resolve([]),
            readerRepository.getSyncState(),
          ]);
          return { settings, novels: [...activeNovels, ...trashNovels], state };
        },
        commit: ({ settings, novels, state }) => {
          setReaderSettings(settings);
          setNovels(novels);
          setSyncState(state);
        },
        afterCommit: async ({ state }, activeContext) => {
          if (state.status !== 'conflict') await flushSyncState();
          if (!activeContext.isCurrent()) return;
        },
      });
      if (context.isCurrent()) setBootstrapState({ status: 'ready' });
    } catch (error) {
      if (!context.isCurrent()) return;
      const message = error instanceof Error ? error.message : String(error);
      if (readerRuntime.mode === 'remote') {
        const failedState = connectedSyncFailureState(message);
        setSyncState(failedState);
        showToast('서버 인증 또는 연결 상태를 확인하세요.', 'warning');
      } else {
        showToast('초기 데이터를 불러오지 못했습니다.', 'danger');
      }
      setBootstrapState({
        status: 'failed',
        message:
          readerRuntime.mode === 'remote'
            ? '서버에서 책장을 불러오지 못했습니다. 연결과 인증 정보를 확인한 뒤 다시 시도하세요.'
            : '이 기기에 저장된 책장을 불러오지 못했습니다. 잠시 후 다시 시도하세요.',
      });
    }
  });

  const saveApiAuthToken = useCallback(async () => {
    const normalized = apiAuthTokenDraft.trim();
    try {
      await saveStoredApiAuthToken(normalized);
      setApiAuthTokenConfigured(Boolean(normalized));
      if (apiAuthTokenUsesNativeSecureStore()) setApiAuthTokenDraft('');
      showToast(normalized ? '서버 인증 토큰을 저장했습니다.' : '서버 인증 토큰을 지웠습니다.', 'success');
      if (readerRuntime.mode === 'remote') {
        retryAppBootstrap();
      } else {
        void retrySyncNow();
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '서버 인증 토큰을 안전하게 저장하지 못했습니다.', 'danger');
    }
  }, [apiAuthTokenDraft, readerRuntime.mode, retryAppBootstrap, retrySyncNow, showToast]);

  useEffect(() => {
    if (!providerApiClient && !isDesktopProviderRuntime) return;
    if (!addonOpen || (addonTab !== BOAA_AI_ADDON_ID && addonTab !== 'tts')) return;
    if (providerSettingsLoading) return;
    if (providerSettingsBundle && !(isDesktopProviderRuntime && providerSecretStatuses.length === 0)) return;
    const autoLoadKey = `${providerExecutionRuntime}:${platformRuntime.kind}`;
    if (providerSettingsAutoLoadKeyRef.current === autoLoadKey) return;
    providerSettingsAutoLoadKeyRef.current = autoLoadKey;
    void refreshProviderSettings({ silent: true });
  }, [
    addonOpen,
    addonTab,
    isDesktopProviderRuntime,
    providerApiClient,
    providerExecutionRuntime,
    providerSecretStatuses.length,
    providerSettingsBundle,
    providerSettingsLoading,
    platformRuntime.kind,
    refreshProviderSettings,
  ]);

  const remoteAutoRefreshEnabled = shouldRunRemoteAutoRefresh({
    backendMode: readerRuntime.mode,
    syncFlushing,
    importBusy,
    state: syncState,
  });

  useEffect(() => {
    if (!remoteAutoRefreshEnabled) return;

    const runSilentRefresh = () => {
      if (document.visibilityState === 'hidden') return;
      if (remoteAutoRefreshBusyRef.current) return;
      remoteAutoRefreshBusyRef.current = true;
      const refreshGeneration = remoteAutoRefreshGenerationRef.current + 1;
      remoteAutoRefreshGenerationRef.current = refreshGeneration;
      void latestRemoteRefreshRef.current({ silent: true }).finally(() => {
        if (remoteAutoRefreshGenerationRef.current === refreshGeneration) {
          remoteAutoRefreshBusyRef.current = false;
        }
      });
    };

    const timer = window.setInterval(runSilentRefresh, REMOTE_AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [remoteAutoRefreshEnabled]);

  useEffect(() => {
    const root = document.documentElement;
    const appTheme = resolveAppTheme(settings.applicationTheme ?? readingProfile.theme);
    const customColors = normalizeApplicationThemeColors(settings.applicationThemeColors);
    root.dataset.theme = appTheme;
    root.toggleAttribute('data-hide-app-logo', settings.hideAppLogo === true);
    root.style.setProperty('--app-custom-background', customColors.background);
    root.style.setProperty('--app-custom-surface', customColors.surface);
    root.style.setProperty('--app-custom-text', customColors.text);
    root.style.setProperty('--app-custom-accent', customColors.accent);
    root.style.setProperty('--app-custom-accent-contrast', accentForeground(customColors.accent));
    root.style.colorScheme = appTheme === 'custom' && !isDarkThemeColor(customColors.background) ? 'light' : 'dark';
    if (appTheme === 'light' || appTheme === 'sepia') root.style.colorScheme = 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appThemeColor(appTheme, customColors));
  }, [readingProfile.theme, settings.applicationTheme, settings.applicationThemeColors, settings.hideAppLogo]);

  useEffect(() => {
    activeNovelIdRef.current = selectedNovel?.id;
  }, [selectedNovel?.id]);

  const addSample = useSampleBookAdder({
    create: createSampleNovel,
    save: (parsed) => readerRepository.saveImportedNovel(parsed),
    getNovel: (id) => readerRepository.getNovel(id),
    refresh: async () => {
      await refreshNovels();
      await refreshAfterLocalMutation();
    },
    open: (novel) => bookWorkspace.openNovel(novel),
    notify: showToast,
  });

  const librarySourceFiles = useLibrarySourceFilesController(
    {
      assets: bookAssetRepository,
      reader: readerRepository,
      workspace: bookWorkspace,
      documentIo,
      browser: platformRuntime.kind === 'browser',
      refresh: refreshNovels,
      notify: showToast,
    },
    {
      runtime: readerRuntime,
      account: ttsAccountScope,
      settingsScope: downloadSettingsScope,
    },
  );

  const correctionReviewItems = useMemo(() => buildLabelCorrectionReviewItems({ segments }), [segments]);
  const correctionReviewSegmentIds = useMemo(
    () => new Set(correctionReviewItems.map((item) => item.segment.id)),
    [correctionReviewItems],
  );
  const correctionSpeakerOptions = useMemo(() => {
    const options = [
      { id: 'narrator', label: '내레이터' },
      { id: 'system', label: '시스템' },
      { id: 'unknown', label: '화자 미정' },
      ...characters.map((character) => ({ id: character.id, label: character.canonicalName })),
    ];
    const extraSpeakerIds = correctionTarget ? [correctionTarget.speakerId, ...correctionTarget.candidateSpeakers] : [];
    for (const speakerId of extraSpeakerIds) {
      if (!options.some((option) => option.id === speakerId)) {
        options.push({ id: speakerId, label: speakerIdLabel(speakerId, characters) });
      }
    }
    return options;
  }, [characters, correctionTarget]);
  const correctionEmotionOptions = useMemo(
    () => buildCorrectionEmotionOptions(correctionTarget?.emotion, correctionEmotionDraft),
    [correctionEmotionDraft, correctionTarget],
  );

  const selectedTTSVoiceMissing = Boolean(
    settings.ttsVoiceURI && voices.length > 0 && !voices.some((voice) => voice.id === settings.ttsVoiceURI),
  );
  const ttsUnavailable = ttsStatus?.canSpeak === false;
  const ttsStatusTone = ttsUnavailable
    ? 'danger'
    : !ttsStatus || !ttsStatus.voicesAvailable || selectedTTSVoiceMissing
      ? 'warning'
      : 'ready';
  const activeSystemVoiceProfiles = voiceProfiles.filter((profile) => profile.providerId === 'system');
  const hostedProviderMode = Boolean(providerApiClient);
  const desktopProviderMode = isDesktopProviderRuntime && Boolean(providerControlClient);
  const providerSettingsMode = hostedProviderMode || desktopProviderMode;
  const llmDraft = providerSettingsDrafts.llm_labeling;
  const ttsSynthesisDraft = providerSettingsDrafts.tts_synthesis;
  const llmProviders = providerCatalogForScope(providerCatalog, 'llm_labeling');
  const ttsSynthesisProviders = providerCatalogForScope(providerCatalog, 'tts_synthesis');
  const savedLLMSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
  const savedTTSSettings = providerSettingsForScope(providerSettingsBundle, 'tts_synthesis');
  const selectedLLMProvider = llmProviders.find(
    (provider) => provider.providerId === savedLLMSettings?.defaultProviderId,
  );
  const selectedHostedTTSProvider = ttsSynthesisProviders.find(
    (provider) =>
      provider.providerId === savedTTSSettings?.defaultProviderId &&
      provider.providerId !== 'system' &&
      catalogProviderReady(provider),
  );
  const selectedLLMLabel = selectedLLMProvider?.displayName ?? savedLLMSettings?.defaultProviderId ?? '서버 기본값';
  const selectedHostedTTSLabel =
    selectedHostedTTSProvider?.displayName ?? savedTTSSettings?.defaultProviderId ?? '서버 기본값';
  const selectedHostedTTSVoices = selectedHostedTTSProvider
    ? (hostedTTSVoicesByProvider[selectedHostedTTSProvider.providerId] ?? [])
    : [];
  const selectedHostedTTSModel = selectedHostedTTSProvider
    ? (selectedHostedTTSProvider.models.find(
        (model) => model.modelId === savedTTSSettings?.modelByProvider[selectedHostedTTSProvider.providerId],
      ) ?? selectedHostedTTSProvider.models.find((model) => model.enabled))
    : undefined;
  const selectedHostedTTSCapability =
    selectedHostedTTSModel?.capabilitySnapshot?.kind === 'tts' ? selectedHostedTTSModel.capabilitySnapshot : undefined;
  const selectedTTSPitchSupported = selectedHostedTTSProvider
    ? Boolean(selectedHostedTTSCapability?.supportedControls.includes('pitch'))
    : true;
  const ttsBookOverrideEnabled = hasBookTTSPlaybackOverride(settings, selectedNovel?.id);
  const changeTTSPlaybackSettings = (patch: TTSPlaybackSettingsOverride) => {
    if (
      'mode' in patch ||
      'voiceSource' in patch ||
      'serverVoiceId' in patch ||
      'plainChunking' in patch ||
      'plainBatchCharacters' in patch
    )
      ttsExecutionController.stopAll();
    updateSettings((previous) =>
      selectedNovel && hasBookTTSPlaybackOverride(previous, selectedNovel.id)
        ? updateBookTTSPlaybackOverride(
            previous,
            selectedNovel.id,
            Object.prototype.hasOwnProperty.call(patch, 'sleepTimerDefault') && patch.sleepTimerDefault === undefined
              ? { ...patch, sleepTimerDefault: null }
              : patch,
          )
        : updateGlobalTTSPlaybackSettings(previous, patch),
    );
  };
  const setTTSBookOverrideEnabled = (enabled: boolean) => {
    if (!selectedNovel) return;
    ttsExecutionController.stopAll();
    updateSettings((previous) =>
      enabled
        ? updateBookTTSPlaybackOverride(previous, selectedNovel.id, {})
        : resetBookTTSPlaybackOverride(previous, selectedNovel.id),
    );
  };
  const llmProviderBlocked = Boolean(selectedLLMProvider && !catalogProviderReady(selectedLLMProvider));
  const remoteAnalysisProviderBlocked = Boolean(hostedProviderMode && llmProviderBlocked);
  const desktopAnalysisProviderBlocked = Boolean(desktopProviderMode && llmProviderBlocked);
  const remoteAnalysisDisabled =
    !hostedProviderMode || remoteAnalysisRunning || !selectedNovel || !currentChapter || remoteAnalysisProviderBlocked;
  const desktopAnalysisDisabled =
    !desktopProviderMode ||
    remoteAnalysisRunning ||
    !selectedNovel ||
    !currentChapter ||
    desktopAnalysisProviderBlocked;
  const providerAnalysisDisabled =
    !providerSettingsMode ||
    remoteAnalysisRunning ||
    !selectedNovel ||
    !currentChapter ||
    (hostedProviderMode ? remoteAnalysisProviderBlocked : desktopAnalysisProviderBlocked);
  const bundleAnalysisChapters = useMemo(
    () => chaptersForBundleAnalysis(chapters, currentChapter),
    [chapters, currentChapter],
  );
  const lastBundleAnalysisSummary = useMemo<BundleAnalysisJobSummary>(
    () =>
      lastBundleAnalysisJob?.novelId === selectedNovel?.id
        ? bundleAnalysisJobSummary(lastBundleAnalysisJob)
        : { sourceChapterIds: [] },
    [lastBundleAnalysisJob, selectedNovel?.id],
  );
  const graphReview = useMemo(
    () =>
      selectedNovel && lastBundleAnalysisSummary.discoveredGraph
        ? buildCharacterGraphReview({
            novelId: selectedNovel.id,
            discoveredGraph: lastBundleAnalysisSummary.discoveredGraph,
            existingCharacters: characters,
            excludedCharacterIds: graphReviewExcludedCharacterIds,
          })
        : undefined,
    [characters, graphReviewExcludedCharacterIds, lastBundleAnalysisSummary.discoveredGraph, selectedNovel],
  );
  const graphReviewCandidates = graphReview?.candidates ?? [];
  const graphKnowledgeData = useMemo(() => {
    const knowledge = graphKnowledgeController.knowledge;
    if (!knowledge) return undefined;
    const names = new Map(characters.map((character) => [character.id, character.canonicalName]));
    const validityLabel = (validity: { fromChapterIndex: number; toChapterIndex?: number; sceneId?: string }) => {
      const chapterRange = validity.toChapterIndex
        ? `${validity.fromChapterIndex}~${validity.toChapterIndex}화`
        : `${validity.fromChapterIndex}화부터`;
      return validity.sceneId ? `${chapterRange} · ${validity.sceneId}` : chapterRange;
    };
    return {
      factCount: knowledge.facts.length,
      genericMentionCount: knowledge.mentions.filter((mention) => mention.kind === 'generic_reference').length,
      addressTermCount: knowledge.addressTerms.length,
      evidenceCount: knowledge.evidence.length,
      busy: graphKnowledgeController.busy,
      error: graphKnowledgeController.error,
      facts: knowledge.facts
        .filter((fact) => fact.status !== 'rejected' || fact.lockedByUser)
        .slice(0, 50)
        .map((fact) => ({
          id: fact.id,
          characterName: names.get(fact.characterId) ?? fact.characterId,
          field: fact.field,
          value: fact.value,
          status: fact.status,
          locked: fact.lockedByUser,
          evidenceCount: fact.evidenceIds.length,
          validityLabel: validityLabel(fact.validity),
        })),
      mergeCandidates: knowledge.mergeCandidates
        .filter((candidate) => candidate.status === 'open')
        .slice(0, 20)
        .map((candidate) => ({
          id: candidate.id,
          sourceName: names.get(candidate.sourceCharacterId) ?? candidate.sourceCharacterId,
          targetName: names.get(candidate.targetCharacterId) ?? candidate.targetCharacterId,
          positiveReasons: candidate.positiveReasons,
          negativeReasons: candidate.negativeReasons,
          confidence: candidate.confidence,
          applicable: names.has(candidate.sourceCharacterId) && names.has(candidate.targetCharacterId),
        })),
    };
  }, [characters, graphKnowledgeController.busy, graphKnowledgeController.error, graphKnowledgeController.knowledge]);
  const bundleAnalysisDisabled = providerAnalysisDisabled || bundleAnalysisChapters.length === 0;
  const labelRepairDisabled = providerAnalysisDisabled || segments.length === 0;
  const graphMergeDisabled =
    !providerSettingsMode ||
    remoteAnalysisRunning ||
    !selectedNovel ||
    (hostedProviderMode ? remoteAnalysisProviderBlocked : desktopAnalysisProviderBlocked) ||
    !graphReview ||
    Boolean(graphReview.parseError) ||
    graphReview.reviewedGraph.characters.length === 0;
  const activeBookAIWorkflow = bookAIWorkflow?.novelId === selectedNovel?.id ? bookAIWorkflow : undefined;
  // The AI tab holds the earlier labeling workflow; speakers are prepared in 듣기 now. It joins the tab bar only while
  // that work is in use for this book (real-time cast, an unfinished workflow, analysis/correction view) or once the
  // tools were opened for this book, so existing work stays reachable without showing it to everyone.
  const [aiToolsOpenedBookId, setAIToolsOpenedBookId] = useState<string>();
  useEffect(() => {
    if (addonOpen && addonTab === BOAA_AI_ADDON_ID) setAIToolsOpenedBookId(selectedNovel?.id);
  }, [addonOpen, addonTab, selectedNovel?.id]);
  const aiToolsInUse =
    (aiToolsOpenedBookId !== undefined && aiToolsOpenedBookId === selectedNovel?.id) ||
    ttsPlaybackSettings.mode === 'cast' ||
    readerMode === 'analysis' ||
    readerMode === 'correction' ||
    Boolean(activeBookAIWorkflow && !['succeeded', 'cancelled'].includes(activeBookAIWorkflow.status));
  const activeBookAIWorkflowPlan = activeBookAIWorkflow?.plan ?? bookAIWorkflowPlan;
  const activeBookAIWorkflowProgress = bookAIWorkflowProgress(activeBookAIWorkflow);
  const activeBookAIWorkflowProgressBody = recordValue(activeBookAIWorkflow?.progress);
  const activeBookAIWorkflowTtsReadiness = recordValue(activeBookAIWorkflowProgressBody?.ttsReadiness);
  const activeBookAIWorkflowTtsReadinessMetrics = recordValue(activeBookAIWorkflowTtsReadiness?.metrics);
  const activeBookAIWorkflowTtsCacheReadiness = recordValue(activeBookAIWorkflowProgressBody?.ttsCacheReadiness);
  const activeBookAIWorkflowTtsCacheReadinessMetrics = recordValue(activeBookAIWorkflowTtsCacheReadiness?.metrics);
  const bookAIWorkflowAvailable = Boolean(bookAITTSPreparationRunner);
  const {
    reviewItems: activeBookAIWorkflowReviewItems,
    busy: bookAIWorkflowBusy,
    retryDisabled: bookAIWorkflowRetryDisabled,
    cancelDisabled: bookAIWorkflowCancelDisabled,
    startDisabled: bookAIWorkflowDisabled,
    labelVoiceReady: bookAIWorkflowLabelVoiceReady,
  } = bookAIWorkflowControlState({
    workflow: activeBookAIWorkflow,
    available: bookAIWorkflowAvailable,
    hasNovel: Boolean(selectedNovel),
    loading: bookAIWorkflowLoading,
    running: bookAIWorkflowRunning,
    anotherAnalysisRunning: remoteAnalysisRunning,
    providerBlocked:
      bookAITTSPreparationRunner?.runtime === 'native' ? desktopAnalysisProviderBlocked : remoteAnalysisProviderBlocked,
  });
  useEffect(() => {
    setGraphReviewExcludedCharacterIds(new Set());
  }, [lastBundleAnalysisJob?.id, selectedNovel?.id]);
  const hostedVoiceProfiles = selectedHostedTTSProvider
    ? voiceProfiles.filter((profile) => profile.providerId === selectedHostedTTSProvider.providerId)
    : [];
  useEffect(() => {
    const stop = () => {
      ttsAudioSession.stop(false);
      voiceProfileSample.stop();
      bookPlaybackCoordinator.cancel();
      mediaSession.clear();
    };
    readerRuntime.session?.signal.addEventListener('abort', stop, { once: true });
    return () => {
      readerRuntime.session?.signal.removeEventListener('abort', stop);
      stop();
    };
  }, [readerRuntime.session, ttsAudioSession, voiceProfileSample, bookPlaybackCoordinator, mediaSession]);

  const voiceProductStateRef = useRef<VoiceProductStateV1 | undefined>(undefined);
  const playVoiceProductSample = useCallback(
    async (profile: VoiceProfile, text: string, kind: 'neutral' | 'in_context'): Promise<boolean> => {
      stopProviderSamples();
      if (profile.providerId === 'system') {
        return voiceProfileSample.play(async (signal) => {
          await playDeviceVoicePreview(
            systemTTS,
            { text, rate: profile.speed, voiceURI: profile.providerVoiceId },
            signal,
          );
          return true;
        });
      }
      if (desktopProviderMode && selectedHostedTTSProvider?.providerId === profile.providerId && ttsSynthesisDraft) {
        return providerSettings.playDesktopVoiceSample(
          selectedHostedTTSProvider,
          ttsSynthesisDraft,
          text,
          profile.providerVoiceId,
        );
      }
      if (
        hostedProviderMode &&
        providerApiClient &&
        selectedNovel &&
        currentChapter &&
        selectedHostedTTSProvider?.providerId === profile.providerId &&
        kind === 'neutral' &&
        text === ttsVoiceSampleText(TTS_NEUTRAL_SAMPLE_KO_V1)
      ) {
        try {
          return await voiceProfileSample.play(async (signal, playBlob) => {
            const { buildHostedNeutralVoiceSampleRequest } = await import('./providers/hosted-tts-playback');
            signal.throwIfAborted();
            const sample = buildHostedNeutralVoiceSampleRequest({
              novelId: selectedNovel.id,
              chapterId: currentChapter.id,
              voiceProfile: profile,
              providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
              modelByProvider: savedTTSSettings?.modelByProvider,
              pronunciationRevisionId: voiceProductStateRef.current?.pronunciationProfile.revisionId,
              capability: selectedHostedTTSCapability,
              voiceEntryFingerprint: voiceProductStateRef.current?.catalogSnapshots
                .flatMap((snapshot) => snapshot.entries)
                .find(
                  (entry) =>
                    entry.providerId === profile.providerId &&
                    entry.voiceId === profile.providerVoiceId &&
                    entry.available,
                )?.fingerprint,
            });
            if (!sample) return false;
            const resolved = await providerApiClient.resolveTTSCache(currentChapter.id, sample.request, signal);
            if (resolved.job) await ttsExecutionController.pollHostedJob(resolved.job.id, signal, { silent: true });
            signal.throwIfAborted();
            const audio = await providerApiClient.fetchTTSCacheAudio(currentChapter.id, resolved.cacheKey, signal);
            return playBlob(audio);
          });
        } catch (error) {
          if (isAbortError(error)) throw error;
          showToast(error instanceof Error ? error.message : 'Hosted 음성 샘플을 재생하지 못했습니다.', 'warning');
          return false;
        }
      }
      showToast('Hosted 문맥 샘플은 현재 문단 재생으로 확인하세요.', 'info');
      return false;
    },
    [
      desktopProviderMode,
      hostedProviderMode,
      currentChapter,
      providerApiClient,
      providerSettings,
      savedTTSSettings?.modelByProvider,
      savedTTSSettings?.providerOptionsByProvider,
      selectedHostedTTSCapability,
      selectedHostedTTSProvider,
      selectedNovel,
      showToast,
      stopProviderSamples,
      systemTTS,
      ttsExecutionController,
      ttsSynthesisDraft,
      voiceProfileSample,
    ],
  );
  const voiceProductController = useVoiceProductController({
    repository: readerRepository,
    novelId: canUseProviders ? selectedNovel?.id : undefined,
    contentRevisionId: selectedNovel?.activeContentRevisionId,
    characters,
    voiceProfiles,
    systemProvider: { providerId: 'system', voices, source: 'system_discovery' },
    hostedProvider: selectedHostedTTSProvider
      ? {
          providerId: selectedHostedTTSProvider.providerId,
          modelId: selectedHostedTTSModel?.modelId,
          voices: selectedHostedTTSVoices,
          source: 'live_discovery',
          capability: selectedHostedTTSCapability,
        }
      : undefined,
    playSample: playVoiceProductSample,
    onProfilesChanged: (nextProfiles) => {
      voiceProfilesRef.current = nextProfiles;
      setVoiceProfiles(nextProfiles);
      bookAIWorkflowController.invalidateTTSReadiness();
      void refreshAfterLocalMutation('aiTts');
    },
    notify: showToast,
  });
  const pronunciationSpokenTextRules = useMemo<SpokenTextRule[]>(
    () =>
      (voiceProductController.state?.pronunciationProfile.rules ?? [])
        .filter((rule) => rule.enabled && rule.mode === 'literal')
        .map((rule, index) => ({
          id: rule.id,
          scope: 'book',
          bookId: selectedNovel?.id,
          kind: 'replace_literal',
          pattern: rule.sourceTerm,
          replacement: rule.replacement,
          enabled: true,
          priority: index,
          updatedAt: voiceProductController.state?.pronunciationProfile.updatedAt ?? '',
        })),
    [selectedNovel?.id, voiceProductController.state?.pronunciationProfile],
  );
  const spokenFilterDb = useMemo(
    () =>
      readerRuntime.session?.storageScope
        ? createAccountReaderDb(readerRuntime.session.storageScope, readerRuntime.session.signal)
        : undefined,
    [readerRuntime.session],
  );
  const spokenFilters = useSpokenTextFilters({
    bookId: selectedNovel?.id,
    openDb: spokenFilterDb,
    onError: (message) => showToast(message, 'warning'),
    onChanged: () => {
      bookPlaybackCoordinator.cancel();
      ttsExecutionController.stopAll();
      showToast('낭독 필터를 저장했어요. 재생하면 새 규칙으로 읽어요.', 'success');
    },
  });
  const customSpokenTextRules = spokenFilters.rules;
  const spokenTextRules = useMemo(
    () => [...pronunciationSpokenTextRules, ...customSpokenTextRules],
    [customSpokenTextRules, pronunciationSpokenTextRules],
  );
  const saveSpokenTextSkipRule = spokenFilters.saveSkip;
  const removeSpokenTextSkipRule = spokenFilters.remove;
  const previewSpokenTextRuleImpact = useCallback(
    async (signal: AbortSignal) => {
      if (!selectedNovel) throw new Error('책을 먼저 열어주세요.');
      const { inspectSpokenTextRuleImpact } = await import('./features/tts/spoken-text-rule-impact');
      return inspectSpokenTextRuleImpact({
        chapters,
        language: selectedNovel.language,
        rules: spokenTextRules,
        signal,
        iterateParagraphPages: (chapterId, requestSignal) =>
          readerRepository.iterateParagraphPages({ chapterId, signal: requestSignal, batchSize: 20 }),
      });
    },
    [chapters, readerRepository, selectedNovel, spokenTextRules],
  );
  useEffect(() => {
    voiceProductStateRef.current = voiceProductController.state;
  }, [voiceProductController.state]);
  const voiceProductWholeBookReady = useMemo(() => {
    const state = voiceProductController.state;
    if (!state || !selectedHostedTTSProvider) return false;
    const majorSuggestions = state.suggestions.filter(
      (item) => item.providerId === selectedHostedTTSProvider.providerId && item.major,
    );
    return (
      !voiceProductController.castingSummary.stale &&
      voiceProductController.castingSummary.reviews === 0 &&
      majorSuggestions.length > 0 &&
      majorSuggestions.every((suggestion) => {
        const profile = voiceProfiles.find((item) => item.id === suggestion.voiceProfileId);
        if (!profile) return false;
        const approval = voiceApprovalForProfile(state, profile);
        return approval?.decision === 'approved' && !approval.staleReason;
      })
    );
  }, [
    selectedHostedTTSProvider,
    voiceProductController.castingSummary.reviews,
    voiceProductController.castingSummary.stale,
    voiceProductController.state,
    voiceProfiles,
  ]);
  const selectedVoiceEntryFingerprintByVoiceId = useMemo(
    () =>
      Object.fromEntries(
        (voiceProductController.state?.catalogSnapshots ?? [])
          .filter((snapshot) => snapshot.providerId === selectedHostedTTSProvider?.providerId)
          .flatMap((snapshot) => snapshot.entries.map((entry) => [entry.voiceId, entry.fingerprint])),
      ),
    [selectedHostedTTSProvider?.providerId, voiceProductController.state?.catalogSnapshots],
  );
  const ttsConnections = useMemo(() => {
    // A different account must remount the editor and discard any typed credential.
    void ttsAccountScope;
    return canUseProviders && readerRuntime.mode === 'remote' && providerApiClient
      ? createTTSConnectionsPort(providerApiClient)
      : undefined;
  }, [canUseProviders, readerRuntime.mode, providerApiClient, ttsAccountScope]);
  const audiobookPort = useMemo(
    () =>
      canUseProviders && readerRuntime.mode === 'remote' && providerApiClient && selectedNovel?.id
        ? createAudiobookPort(providerApiClient, selectedNovel.id)
        : undefined,
    [canUseProviders, readerRuntime, providerApiClient, selectedNovel?.id],
  );
  const speakerEngines = useMemo(() => {
    void ttsAccountScope;
    return canUseProviders && readerRuntime.mode === 'remote' && providerApiClient
      ? createSpeakerEnginesPort(providerApiClient)
      : undefined;
  }, [canUseProviders, readerRuntime.mode, providerApiClient, ttsAccountScope]);
  const speakerGenerationPort = useMemo(() => {
    void ttsAccountScope;
    return audiobookPort && providerApiClient && selectedNovel?.id
      ? createSpeakerGenerationPort(providerApiClient, selectedNovel.id)
      : undefined;
  }, [audiobookPort, providerApiClient, selectedNovel?.id, ttsAccountScope]);
  const voiceLibrary = useMemo(() => {
    void ttsAccountScope;
    return speakerEngines && providerApiClient ? createVoiceLibraryPort(providerApiClient) : undefined;
  }, [speakerEngines, providerApiClient, ttsAccountScope]);
  const listenPreparedNarration = async (item: SavedAudiobook) => {
    if (!selectedNovel) return;

    const target =
      chapters.find((c) => c.id === currentChapter?.id && item.chapterIds?.includes(c.id)) ??
      chapters.find((c) => c.id === item.chapterIds?.[0]);
    if (!target) throw new Error('미리 만든 음성의 회차를 찾지 못했어요.');
    stopTTS();
    plainTTS.stopPreview();
    stopProviderSamples();
    const selection = { owner: ttsSessionOwner, id: item.id, label: item.voiceLabel };
    preparedChoiceRef.current = selection;
    setPreparedChoice(selection);
    setAddonOpen(false);
    await openChapterForPlayback(
      bookPlaybackCoordinator,
      bookWorkspace,
      { novel: selectedNovel, chapter: target },
      {
        listeningMode: 'plain',
        startIndex:
          target.id === currentChapter?.id ? (ttsIndex ?? readerScreenHandle.getLocation()?.ttsIndex ?? 0) : 0,
      },
    );
  };
  const plainTTS = usePlainTTS({
    prepared: audiobookPort,
    accountScope: ttsAccountScope,
    owner: ttsSessionOwner,
    client: readerRuntime.mode === 'remote' ? providerApiClient : undefined,
    enabled: (addonOpen && addonTab === 'tts') || plainServerSelected,
    settings: ttsPlaybackSettings,
    contentRevision: selectedNovel?.activeContentRevisionId,
    chapterId: currentChapter?.id,
    rules: spokenTextRules,
    controller: ttsExecutionController,
    systemTTS,
    voiceURI: settings.ttsVoiceURI,
    onError: (message) => showToast(message, 'warning'),
  });
  const hostedTTSPlaybackReady =
    (hostedProviderMode || desktopProviderMode) && Boolean(selectedHostedTTSProvider) && hostedVoiceProfiles.length > 0;
  const selectedTTSPlaybackReady = plainMode
    ? plainServerSelected && (plainTTS.ready || !!audiobookPort)
    : hostedTTSPlaybackReady;
  const hostedTTSWarmupDisabled =
    !(hostedProviderMode || (desktopProviderMode && ttsCacheGateway && selectedNovel?.activeContentRevisionId)) ||
    !hostedTTSPlaybackReady ||
    hostedTTSBusy ||
    !currentChapter;
  const bookAIWorkflowWarmupDisabled = !bookAIWorkflowLabelVoiceReady || hostedTTSWarmupDisabled;
  const bookAIWorkflowCacheReady = activeBookAIWorkflowTtsCacheReadiness?.ok === true;
  const nativeTTSCacheAvailable = Boolean(
    desktopProviderMode && ttsCacheGateway && activeBookAIWorkflow && selectedNovel?.activeContentRevisionId,
  );
  const loadNativeTTSCacheContext = async () => {
    const module = await import('./features/tts/native-tts-cache-controller');
    return {
      module,
      input: module.createNativeTTSCacheControllerInput(
        [desktopProviderMode, ttsCacheGateway],
        [selectedNovel, chapters, currentChapter, segments, characters, readerRepository, cachedParagraphById],
        [
          hostedVoiceProfiles,
          settings.ttsVoiceURI,
          ttsPlaybackSettings.rate,
          savedTTSSettings?.providerOptionsByProvider,
          savedTTSSettings?.modelByProvider,
          voiceProductController.state?.pronunciationProfile.revisionId,
          selectedHostedTTSCapability,
          selectedVoiceEntryFingerprintByVoiceId,
          (chapterId: string) =>
            voiceProductController.loadVoiceBindings(chapterId, selectedHostedTTSProvider?.providerId),
          spokenTextRules,
        ],
        [activeBookAIWorkflow, bookAIWorkflowLabelVoiceReady, bookAIWorkflowController.adoptWorkflow, showToast],
      ),
    };
  };
  const bookAIWorkflowCacheRefreshDisabled =
    !(bookAITTSPreparationRunner?.supportsTTSCacheReadiness || nativeTTSCacheAvailable) ||
    !activeBookAIWorkflow ||
    !bookAIWorkflowLabelVoiceReady ||
    bookAIWorkflowLoading;
  const syncPendingProviderMetadata = async (): Promise<boolean> =>
    !syncService ||
    !(await mayHaveQueuedProviderMetadata(readerRepository)) ||
    (await syncConnectedProviderState('before_job'));
  const syncUiState = readerRuntime.mode === 'remote' || syncService ? syncState : undefined;
  const cloudVaultProviderName =
    cloudVault.providerKind === 'google-drive'
      ? 'Google Drive'
      : cloudVault.providerKind === 'dropbox'
        ? 'Dropbox'
        : '로컬 폴더';
  const syncLabel =
    cloudVault.activity === 'syncing'
      ? '동기화 중'
      : cloudVault.activity !== 'idle'
        ? '확인 중'
        : cloudVault.connected && (cloudVault.config?.lastError || cloudVault.connectionReady === false)
          ? `${cloudVaultProviderName} 확인 필요`
          : cloudVault.connected
            ? `${cloudVaultProviderName} · ${cloudVault.config?.autoSync === false ? '수동' : '자동'}`
            : syncUiState
              ? syncStatusLabel(syncUiState)
              : '연결 안 됨';
  const syncTone =
    cloudVault.activity !== 'idle'
      ? 'syncing'
      : cloudVault.connected && (cloudVault.config?.lastError || cloudVault.connectionReady === false)
        ? 'danger'
        : cloudVault.connected
          ? 'ready'
          : syncStatusTone(syncUiState);
  const loadSyncRemoteSnapshot = useCallback(
    (group: AiTtsSyncConflictGroup) => {
      if (!syncApiClient) return Promise.reject(new Error('동기화 서버가 연결되지 않았습니다.'));
      return loadAiTtsRemoteSnapshot(syncApiClient, group);
    },
    [syncApiClient],
  );

  const remoteReadingPositionChapter = remoteReadingPosition
    ? chapters.find((chapter) => chapter.id === remoteReadingPosition.chapterId)
    : undefined;

  const goToRemoteReadingPosition = async () => {
    const position = remoteReadingPosition;
    if (!position || !selectedNovel || position.novelId !== selectedNovel.id) return;
    if (!(await readerScreenHandle.goToReadingPosition(position))) {
      setRemoteReadingPosition(undefined);
      showToast('서버 읽기 위치의 화를 찾지 못했습니다.', 'warning');
      return;
    }
    setRemoteReadingPosition(undefined);
    setSyncPanelOpen(false);
  };

  const openSelectionNote = (selection: ReaderSelection) => {
    annotationsController.composeSelectionNote(selection);
    setAddonTab('notes');
    setAddonOpen(true);
    revealChrome();
  };

  const startBookAIWorkflow = () => {
    const llmSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
    const providerId = llmSettings?.defaultProviderId;
    const modelId = providerId ? llmSettings?.modelByProvider[providerId] : undefined;
    const providerOptions = providerId ? llmSettings?.providerOptionsByProvider[providerId] : undefined;
    return bookAIWorkflowController.start({ providerId, modelId, providerOptions });
  };

  const retryBookAIWorkflow = bookAIWorkflowController.retry;
  const cancelBookAIWorkflow = bookAIWorkflowController.cancel;
  const refreshBookAIWorkflowStatus = bookAIWorkflowController.refreshStatus;
  const refreshBookAIWorkflowTTSCacheReadiness = desktopProviderMode
    ? async (silent = false) => {
        const { module, input } = await loadNativeTTSCacheContext();
        return module.refreshNativeTTSCacheReadiness(input, { silent });
      }
    : bookAIWorkflowController.refreshCacheReadiness;

  const resolveDesktopAIProvider = async () => {
    if (!desktopProviderMode) return undefined;
    const llmSettings =
      providerSettingsForScope(providerSettingsBundle, 'llm_labeling') ??
      loadDesktopLocalProviderSettings(platformRuntime.kind).llmLabeling;
    const providerId = llmSettings.defaultProviderId || 'openai';
    const catalogProvider =
      llmProviders.find((provider) => provider.providerId === providerId) ??
      desktopProviderCatalog(providerSecretStatuses, platformRuntime.kind).aiProviders.find(
        (provider) => provider.providerId === providerId,
      );
    if (!catalogProvider || !catalogProviderReady(catalogProvider)) {
      showToast(
        catalogProvider ? `${catalogProvider.displayName} 키를 먼저 저장하세요.` : '기기 로컬 provider를 선택하세요.',
        'warning',
      );
      return undefined;
    }
    if (!desktopLocalLLMProviderIds.has(providerId)) {
      const supported =
        platformRuntime.kind === 'tauri-mobile'
          ? 'OpenAI, Gemini API, Claude API'
          : 'OpenAI, Gemini API, Gemini Vertex, Claude API';
      showToast(
        `기기 로컬 실행은 현재 ${supported}를 지원합니다. Gemini Agent Platform과 Android Vertex 파일 인증은 connected 서버 모드를 사용하세요.`,
        'warning',
      );
      return undefined;
    }
    const modelId = (
      llmSettings.modelByProvider[providerId] ||
      catalogProvider.models.find((model) => model.enabled)?.modelId ||
      ''
    ).trim();
    if (!modelId) {
      showToast(`${catalogProvider.displayName} 모델을 입력하세요.`, 'warning');
      return undefined;
    }
    const providerOptions = llmSettings.providerOptionsByProvider[providerId] ?? {};
    const { DesktopStructuredJsonAIProvider, desktopStructuredJsonProviderName } =
      await import('./providers/desktop-structured-json-provider');
    return {
      providerId,
      modelId,
      providerOptions,
      catalogProvider,
      provider: new DesktopStructuredJsonAIProvider({
        providerId,
        displayName: desktopStructuredJsonProviderName(providerId),
        modelId,
        providerOptions,
      }),
    };
  };

  const createDesktopAnalysisJobState = async (
    type: RemoteProviderJob['type'],
    input: {
      bookId: string;
      chapterId?: string;
      providerId: string;
      modelId: string;
      inputHashMaterial: string;
      progress?: Record<string, unknown>;
    },
  ): Promise<RemoteProviderJob> => {
    const { providerJobId, providerRequestIntegrityHash } = await import('./domain/identity/provider-identities');
    const startedAt = new Date().toISOString();
    const inputHash = providerRequestIntegrityHash(input.inputHashMaterial);
    return {
      id: providerJobId({
        userId: `desktop:${platformRuntime.kind}`,
        novelId: input.bookId,
        chapterId: input.chapterId,
        jobType: type,
        providerId: input.providerId,
        modelId: input.modelId,
        inputHash,
      }),
      novelId: input.bookId,
      chapterId: input.chapterId,
      type,
      providerId: input.providerId,
      modelId: input.modelId,
      inputHash,
      status: 'running',
      stage: 'desktop_local',
      progress: jsonValue({
        source: platformRuntime.kind === 'tauri-mobile' ? 'android_secure_store' : 'desktop_secure_store',
        ...input.progress,
      }),
      createdAt: startedAt,
      updatedAt: startedAt,
      startedAt,
    };
  };

  const completeDesktopAnalysisJobState = (
    execution: AnalysisExecutionToken,
    job: RemoteProviderJob,
    progress?: Record<string, unknown>,
  ): void => {
    const finishedAt = new Date().toISOString();
    analysisExecutionController.publishJob(execution, {
      ...job,
      status: 'succeeded',
      stage: 'completed',
      updatedAt: finishedAt,
      finishedAt,
      progress: jsonValue({
        ...(recordValue(job.progress) ?? {}),
        ...progress,
      }),
    });
  };

  const failDesktopAnalysisJobState = (
    execution: AnalysisExecutionToken,
    job: RemoteProviderJob,
    message: string,
  ): void => {
    const failedAt = new Date().toISOString();
    analysisExecutionController.publishJob(execution, {
      ...job,
      status: 'failed',
      stage: 'failed',
      updatedAt: failedAt,
      finishedAt: failedAt,
      errorMessage: message,
    });
  };

  const runRemoteAnalysisJob = async () => {
    if (!providerApiClient || !selectedNovel || !currentChapter) return;
    const bookId = selectedNovel.id;
    const chapterId = currentChapter.id;
    const llmSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
    const providerId = llmSettings?.defaultProviderId;
    const modelId = providerId ? llmSettings?.modelByProvider[providerId] : undefined;
    if (
      !(await runConnectedProviderPreflight({
        syncBeforeJob: () => syncConnectedProviderState('before_job'),
        targetStillActive: () => connectedProviderTargetStillActive(bookId, chapterId),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(bookId, [chapterId]),
      }))
    )
      return;
    const execution = analysisExecutionController.begin(bookId, chapterId, { clearJob: true });
    if (!execution) return;
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const { job } = await providerApiClient.enqueueAnalysisJob({ bookId, chapterId, providerId, modelId });
      if (!(await analysisExecutionController.publishRemoteJob(execution, job))) return;
      const finalJob = await analysisExecutionController.pollRemoteJob(execution, job.id);
      if (finalJob.status !== 'succeeded') return;
      if (!(await syncConnectedProviderState('after_job'))) return;
      const [loadedSegments, loadedCharacters, loadedVoiceProfiles, freshNovel] = await Promise.all([
        readerRepository.listSegments(chapterId),
        readerRepository.listCharacters(bookId),
        readerRepository.listVoiceProfiles(bookId),
        readerRepository.getNovel(bookId),
      ]);
      if (activeNovelIdRef.current === bookId && activeChapterIdRef.current === chapterId) {
        setSegmentsState(loadedSegments);
        setCharacters(loadedCharacters);
        setVoiceProfiles(loadedVoiceProfiles);
        if (freshNovel) setSelectedNovel(freshNovel);
        setReaderMode('analysis');
        showToast('서버 AI 분석 결과를 반영했습니다.', 'success');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      showToast(`서버 AI 분석 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runDesktopAnalysisJob = async () => {
    if (!desktopProviderMode || !selectedNovel || !currentChapter) return;
    const bookId = selectedNovel.id;
    const chapterId = currentChapter.id;
    const resolvedProvider = await resolveDesktopAIProvider();
    if (!resolvedProvider) return;
    const { providerId, modelId, providerOptions, provider } = resolvedProvider;
    const job = await createDesktopAnalysisJobState('chapter_segment_labeling', {
      bookId,
      chapterId,
      providerId,
      modelId,
      inputHashMaterial: `${chapterId}:${currentChapter.textHash}:${providerId}:${modelId}:${JSON.stringify(providerOptions)}`,
    });
    const execution = analysisExecutionController.begin(bookId, chapterId, { clearJob: true });
    if (!execution) return;
    analysisExecutionController.publishJob(execution, job);
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const [validationRuntime, analysisContext] = await Promise.all([
        import('./features/ai/chapter-labeling-validation-runtime'),
        import('./features/ai/analysis-paragraph-source').then((module) =>
          module.loadChapterAnalysisContext(readerRepository, bookId, chapterId, execution.controller.signal),
        ),
      ]);
      const { paragraphs: analysisParagraphs, knownCharacters, characterRelations, userCorrections } = analysisContext;
      const characterGraph = { novelId: bookId, characters: knownCharacters, relations: characterRelations };
      const validationPolicy = validationRuntime.resolveChapterLabelingRequestProfile(providerOptions).validationPolicy;
      const expectedSegmentsRevision = chapterSegmentsRevision(segments);
      const expectedGraphRevision = characterGraphRevision(knownCharacters, characterRelations);
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      let result = await provider.labelChapterSegments({
        novelId: bookId,
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        knownCharacters,
        characterGraph,
        userCorrections,
        signal: execution.controller.signal,
      });
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      let validation = validationRuntime.validateChapterLabelingResult({
        novelId: bookId,
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        knownCharacters,
        characterGraph,
        userCorrections,
        validationPolicy,
        result,
      });
      let quality = validationRuntime.validateChapterLabelingQuality({
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        result,
      });
      const autoRepairValue = providerOptions.autoRepairOnValidationFailure;
      const autoRepairEnabled =
        autoRepairValue === true ||
        (typeof autoRepairValue === 'string' &&
          ['1', 'true', 'yes', 'on'].includes(autoRepairValue.trim().toLowerCase()));
      if ((!validation.ok || !quality.ok) && autoRepairEnabled && provider.repairChapterLabels) {
        result = await provider.repairChapterLabels({
          novelId: bookId,
          chapter: currentChapter,
          paragraphs: analysisParagraphs,
          knownCharacters,
          characterGraph,
          userCorrections,
          existingResult: result,
          validationIssues: [...validation.issues, ...quality.issues],
          signal: execution.controller.signal,
        });
        if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        validation = validationRuntime.validateChapterLabelingResult({
          novelId: bookId,
          chapter: currentChapter,
          paragraphs: analysisParagraphs,
          knownCharacters,
          characterGraph,
          userCorrections,
          validationPolicy,
          result,
        });
        quality = validationRuntime.validateChapterLabelingQuality({
          chapter: currentChapter,
          paragraphs: analysisParagraphs,
          result,
        });
      }
      if (!validation.ok) {
        throw new Error(validationRuntime.chapterLabelingValidationErrorMessage(validation));
      }
      if (!quality.ok) {
        throw new Error(validationRuntime.chapterLabelingQualityErrorMessage(quality));
      }
      await readerRepository.saveSegments(chapterId, result.segments, {
        expectedRevision: expectedSegmentsRevision,
      });
      if (result.characters.length > 0) {
        await readerRepository.saveCharacters(bookId, result.characters, { expectedRevision: expectedGraphRevision });
      }
      const nextCharacters = result.characters.length > 0 ? result.characters : knownCharacters;
      const nextNovel = { ...selectedNovel, analysisStatus: 'ready' as const, updatedAt: new Date().toISOString() };
      await readerRepository.patchNovelMetadata(bookId, { analysisStatus: nextNovel.analysisStatus });
      await refreshAfterLocalMutation('aiTts');
      if (activeNovelIdRef.current === bookId && activeChapterIdRef.current === chapterId) {
        setSegmentsState(result.segments);
        setCharacters(nextCharacters);
        setSelectedNovel(nextNovel);
        setReaderMode('analysis');
        completeDesktopAnalysisJobState(execution, job, {
          segmentCount: result.segments.length,
          characterCount: result.characters.length,
          validation: validation.summary,
          quality: quality.summary,
          relationCount: characterRelations.length,
          correctionCount: userCorrections.length,
        });
        showToast('Desktop AI 라벨링 결과를 반영했습니다.', 'success');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      failDesktopAnalysisJobState(execution, job, message);
      showToast(`Desktop AI 분석 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runDesktopLabelRepairJob = async () => {
    if (!desktopProviderMode || !selectedNovel || !currentChapter || segments.length === 0) return;
    const bookId = selectedNovel.id;
    const chapterId = currentChapter.id;
    const resolvedProvider = await resolveDesktopAIProvider();
    if (!resolvedProvider) return;
    const { providerId, modelId, providerOptions, provider } = resolvedProvider;
    if (!provider.repairChapterLabels) {
      showToast(
        `${resolvedProvider.catalogProvider.displayName}는 Desktop 라벨 repair를 지원하지 않습니다.`,
        'warning',
      );
      return;
    }
    const job = await createDesktopAnalysisJobState('chapter_label_repair', {
      bookId,
      chapterId,
      providerId,
      modelId,
      inputHashMaterial: `${chapterId}:${currentChapter.textHash}:${segments.map((segment) => segment.id).join(':')}:${providerId}:${modelId}:${JSON.stringify(providerOptions)}`,
    });
    const execution = analysisExecutionController.begin(bookId, chapterId, { clearJob: true });
    if (!execution) return;
    analysisExecutionController.publishJob(execution, job);
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const [validationRuntime, analysisContext] = await Promise.all([
        import('./features/ai/chapter-labeling-validation-runtime'),
        import('./features/ai/analysis-paragraph-source').then((module) =>
          module.loadChapterAnalysisContext(readerRepository, bookId, chapterId, execution.controller.signal),
        ),
      ]);
      const { paragraphs: analysisParagraphs, knownCharacters, characterRelations, userCorrections } = analysisContext;
      const characterGraph = { novelId: bookId, characters: knownCharacters, relations: characterRelations };
      const expectedSegmentsRevision = chapterSegmentsRevision(segments);
      const expectedGraphRevision = characterGraphRevision(knownCharacters, characterRelations);
      const existingResult = { characters: knownCharacters, segments };
      const inputValidation = validationRuntime.validateChapterLabelingResult({
        novelId: bookId,
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        knownCharacters,
        characterGraph,
        userCorrections,
        validationPolicy: 'strict_tts',
        result: existingResult,
      });
      const inputQuality = validationRuntime.validateChapterLabelingQuality({
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        result: existingResult,
      });
      let result = existingResult;
      if (!inputValidation.ok || !inputQuality.ok) {
        result = await provider.repairChapterLabels({
          novelId: bookId,
          chapter: currentChapter,
          paragraphs: analysisParagraphs,
          knownCharacters,
          characterGraph,
          userCorrections,
          existingResult,
          validationIssues: [...inputValidation.issues, ...inputQuality.issues],
          signal: execution.controller.signal,
        });
      }
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const validation = validationRuntime.validateChapterLabelingResult({
        novelId: bookId,
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        knownCharacters,
        characterGraph,
        userCorrections,
        validationPolicy: 'strict_tts',
        result,
      });
      const quality = validationRuntime.validateChapterLabelingQuality({
        chapter: currentChapter,
        paragraphs: analysisParagraphs,
        result,
      });
      if (!validation.ok) {
        throw new Error(validationRuntime.chapterLabelingValidationErrorMessage(validation));
      }
      if (!quality.ok) {
        throw new Error(validationRuntime.chapterLabelingQualityErrorMessage(quality));
      }
      await readerRepository.saveSegments(chapterId, result.segments, {
        expectedRevision: expectedSegmentsRevision,
      });
      if (result.characters.length > 0) {
        await readerRepository.saveCharacters(bookId, result.characters, { expectedRevision: expectedGraphRevision });
      }
      await refreshAfterLocalMutation('aiTts');
      const freshNovel = await readerRepository.getNovel(bookId);
      if (activeNovelIdRef.current === bookId && activeChapterIdRef.current === chapterId) {
        setSegmentsState(result.segments);
        setCharacters(result.characters.length > 0 ? result.characters : knownCharacters);
        if (freshNovel) setSelectedNovel(freshNovel);
        setReaderMode('analysis');
        completeDesktopAnalysisJobState(execution, job, {
          segmentCount: result.segments.length,
          characterCount: result.characters.length,
          inputValidation: inputValidation.summary,
          inputQuality: inputQuality.summary,
          validation: validation.summary,
          quality: quality.summary,
          relationCount: characterRelations.length,
          correctionCount: userCorrections.length,
          repaired: !inputValidation.ok || !inputQuality.ok,
        });
        showToast(
          !inputValidation.ok || !inputQuality.ok
            ? 'Desktop 라벨 repair 결과를 반영했습니다.'
            : '현재 라벨은 repair가 필요한 오류 없이 검증됐습니다.',
          'success',
        );
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      failDesktopAnalysisJobState(execution, job, message);
      showToast(`Desktop 라벨 repair 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runDesktopBundleAnalysisJob = async () => {
    if (!desktopProviderMode || !selectedNovel || !currentChapter || bundleAnalysisChapters.length === 0) return;
    const bookId = selectedNovel.id;
    const chapterIds = bundleAnalysisChapters.map((chapter) => chapter.id);
    const resolvedProvider = await resolveDesktopAIProvider();
    if (!resolvedProvider) return;
    const { providerId, modelId, providerOptions, provider } = resolvedProvider;
    if (!provider.analyzeCharacterBundle) {
      showToast(
        `${resolvedProvider.catalogProvider.displayName}는 Desktop 묶음 인물 분석을 지원하지 않습니다.`,
        'warning',
      );
      return;
    }
    const bundleId = characterAnalysisBundleId(bookId, chapterIds);
    const job = await createDesktopAnalysisJobState('character_bundle_analysis', {
      bookId,
      providerId,
      modelId,
      inputHashMaterial: `${bookId}:${chapterIds.join(':')}:${providerId}:${modelId}:${JSON.stringify(providerOptions)}`,
      progress: {
        bundleId,
        sourceChapterIds: chapterIds,
      },
    });
    const execution = analysisExecutionController.begin(bookId, currentChapter.id, {
      clearJob: true,
      clearBundleJob: true,
    });
    if (!execution) return;
    analysisExecutionController.publishJob(execution, job);
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const { existingCharacters, existingRelations, userCorrections, chapterSources } =
        await import('./features/ai/analysis-paragraph-source').then((module) =>
          module.loadBundleAnalysisContext(
            readerRepository,
            bookId,
            bundleAnalysisChapters,
            execution.controller.signal,
          ),
        );
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const result = await provider.analyzeCharacterBundle({
        novelId: bookId,
        bundleId,
        chapters: chapterSources,
        existingGraph: {
          novelId: bookId,
          characters: existingCharacters,
          relations: existingRelations,
        },
        previousBundleSummary: lastBundleAnalysisSummary.bundleSummaryForNext,
        userCorrections,
        signal: execution.controller.signal,
      });
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const finishedJob: RemoteProviderJob = {
        ...job,
        status: 'succeeded',
        stage: 'completed',
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        progress: jsonValue({
          ...(recordValue(job.progress) ?? {}),
          sourceContext: {
            bundleId,
            sourceChapterIds: result.sourceChapterIds,
            entryChapterId: currentChapter.id,
          },
          discoveredGraph: result.discoveredGraph,
          discoveredCharacterCount: result.discoveredGraph.characters.length,
          discoveredRelationCount: result.discoveredGraph.relations.length,
          bundleSummaryForNext: result.bundleSummaryForNext,
          correctionCount: userCorrections.length,
        }),
      };
      analysisExecutionController.publishJob(execution, finishedJob);
      analysisExecutionController.publishBundleJob(execution, finishedJob);
      showToast(
        `Desktop 묶음 분석 완료: 후보 ${result.discoveredGraph.characters.length}명, 관계 ${result.discoveredGraph.relations.length}개`,
        'success',
      );
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      failDesktopAnalysisJobState(execution, job, message);
      showToast(`Desktop 묶음 인물 분석 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runDesktopGraphMergeJob = async () => {
    if (!desktopProviderMode || !selectedNovel || !lastBundleAnalysisJob) return;
    const bookId = selectedNovel.id;
    const summary = bundleAnalysisJobSummary(lastBundleAnalysisJob);
    if (!summary.discoveredGraph) {
      showToast('병합할 후보 그래프가 없습니다. 먼저 묶음 인물 분석을 완료하세요.', 'warning');
      return;
    }
    if (!graphReview || graphReview.parseError) {
      showToast(
        `후보 그래프를 읽을 수 없습니다${graphReview?.parseError ? `: ${graphReview.parseError}` : '.'}`,
        'warning',
      );
      return;
    }
    if (graphReview.reviewedGraph.characters.length === 0) {
      showToast('병합할 후보가 모두 제외되었습니다.', 'warning');
      return;
    }
    const resolvedProvider = await resolveDesktopAIProvider();
    if (!resolvedProvider) return;
    const { providerId, modelId, providerOptions, provider } = resolvedProvider;
    if (!provider.mergeCharacterGraph) {
      showToast(`${resolvedProvider.catalogProvider.displayName}는 Desktop 후보 병합을 지원하지 않습니다.`, 'warning');
      return;
    }
    const job = await createDesktopAnalysisJobState('character_graph_merge', {
      bookId,
      providerId,
      modelId,
      inputHashMaterial: `${bookId}:${lastBundleAnalysisJob.id}:${providerId}:${modelId}:${JSON.stringify(providerOptions)}:${JSON.stringify(graphReview.reviewedGraph)}`,
    });
    const execution = analysisExecutionController.begin(bookId, currentChapter?.id, { clearJob: true });
    if (!execution) return;
    analysisExecutionController.publishJob(execution, job);
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const [existingCharacters, existingRelations, userCorrections] = await Promise.all([
        readerRepository.listCharacters(bookId),
        readerRepository.listCharacterRelations(bookId),
        readerRepository.listCorrections(bookId),
      ]);
      const sourceBundleId =
        summary.bundleId ??
        (typeof summary.sourceContext?.bundleId === 'string' ? summary.sourceContext.bundleId : undefined) ??
        lastBundleAnalysisJob.id;
      const sourceContext = {
        bundleId: sourceBundleId,
        chapterIds: summary.sourceChapterIds,
        summary: summary.bundleSummaryForNext,
      };
      const existingGraph: CharacterGraph = {
        novelId: bookId,
        characters: existingCharacters,
        relations: existingRelations,
      };
      const expectedGraphRevision = characterGraphRevision(existingCharacters, existingRelations);
      const graph = await provider.mergeCharacterGraph({
        novelId: bookId,
        existingGraph,
        discoveredGraph: graphReview.reviewedGraph,
        sourceContext,
        userCorrections,
        signal: execution.controller.signal,
      });
      if (execution.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      await readerRepository.saveCharacterGraph(bookId, graph, { expectedRevision: expectedGraphRevision });
      await refreshAfterLocalMutation('aiTts');
      if (activeNovelIdRef.current === bookId) {
        setCharacters(graph.characters);
        const loadedVoiceProfiles = await readerRepository.listVoiceProfiles(bookId);
        setVoiceProfiles(loadedVoiceProfiles);
        const freshNovel = await readerRepository.getNovel(bookId);
        if (freshNovel) setSelectedNovel(freshNovel);
        completeDesktopAnalysisJobState(execution, job, {
          characterCount: graph.characters.length,
          relationCount: graph.relations.length,
          correctionCount: userCorrections.length,
          sourceContext,
        });
        showToast('Desktop 후보 그래프를 등장인물 목록에 병합했습니다.', 'success');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      failDesktopAnalysisJobState(execution, job, message);
      showToast(`Desktop 등장인물 그래프 병합 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runRemoteLabelRepairJob = async () => {
    if (!providerApiClient || !selectedNovel || !currentChapter || segments.length === 0) return;
    const bookId = selectedNovel.id;
    const chapterId = currentChapter.id;
    const llmSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
    const providerId = llmSettings?.defaultProviderId;
    const modelId = providerId ? llmSettings?.modelByProvider[providerId] : undefined;
    if (
      !(await runConnectedProviderPreflight({
        syncBeforeJob: () => syncConnectedProviderState('before_job'),
        targetStillActive: () => connectedProviderTargetStillActive(bookId, chapterId),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(bookId, [chapterId]),
      }))
    )
      return;
    const execution = analysisExecutionController.begin(bookId, chapterId, { clearJob: true });
    if (!execution) return;
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const { job } = await providerApiClient.enqueueAnalysisJob({
        bookId,
        chapterId,
        providerId,
        modelId,
        jobType: 'chapter_label_repair',
      });
      if (!(await analysisExecutionController.publishRemoteJob(execution, job))) return;
      const finalJob = await analysisExecutionController.pollRemoteJob(execution, job.id);
      if (finalJob.status !== 'succeeded') return;
      if (!(await syncConnectedProviderState('after_job'))) return;
      const [loadedSegments, loadedCharacters, loadedVoiceProfiles, freshNovel] = await Promise.all([
        readerRepository.listSegments(chapterId),
        readerRepository.listCharacters(bookId),
        readerRepository.listVoiceProfiles(bookId),
        readerRepository.getNovel(bookId),
      ]);
      if (activeNovelIdRef.current === bookId && activeChapterIdRef.current === chapterId) {
        setSegmentsState(loadedSegments);
        setCharacters(loadedCharacters);
        setVoiceProfiles(loadedVoiceProfiles);
        if (freshNovel) setSelectedNovel(freshNovel);
        setReaderMode('analysis');
        showToast('현재 화 라벨을 재검증하고 repair 결과를 반영했습니다.', 'success');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      showToast(`라벨 repair 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runRemoteBundleAnalysisJob = async () => {
    if (!providerApiClient || !selectedNovel || !currentChapter || bundleAnalysisChapters.length === 0) return;
    const bookId = selectedNovel.id;
    const chapterIds = bundleAnalysisChapters.map((chapter) => chapter.id);
    const llmSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
    const providerId = llmSettings?.defaultProviderId;
    const modelId = providerId ? llmSettings?.modelByProvider[providerId] : undefined;
    const bundleId = characterAnalysisBundleId(bookId, chapterIds);
    if (
      !(await runConnectedProviderPreflight({
        syncBeforeJob: () => syncConnectedProviderState('before_job'),
        targetStillActive: () => connectedProviderTargetStillActive(bookId, currentChapter.id),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(bookId, chapterIds),
      }))
    )
      return;
    const execution = analysisExecutionController.begin(bookId, currentChapter.id, {
      clearJob: true,
      clearBundleJob: true,
    });
    if (!execution) return;
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const { job } = await providerApiClient.enqueueAnalysisJob({
        bookId,
        chapterIds,
        providerId,
        modelId,
        jobType: 'character_bundle_analysis',
        sourceContext: {
          bundleId,
          sourceChapterIds: chapterIds,
          entryChapterId: currentChapter.id,
        },
      });
      if (!(await analysisExecutionController.publishRemoteJob(execution, job))) return;
      const finalJob = await analysisExecutionController.pollRemoteJob(execution, job.id);
      if (finalJob.status !== 'succeeded') return;
      if (!(await syncConnectedProviderState('after_job'))) return;
      const summary = bundleAnalysisJobSummary(finalJob);
      analysisExecutionController.publishBundleJob(execution, finalJob);
      const freshNovel = await readerRepository.getNovel(bookId);
      if (activeNovelIdRef.current === bookId && freshNovel) setSelectedNovel(freshNovel);
      showToast(
        `묶음 분석 완료: 후보 ${summary.discoveredCharacterCount ?? 0}명, 관계 ${summary.discoveredRelationCount ?? 0}개`,
        'success',
      );
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      showToast(`묶음 인물 분석 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runRemoteGraphMergeJob = async () => {
    if (!providerApiClient || !selectedNovel || !lastBundleAnalysisJob) return;
    const bookId = selectedNovel.id;
    const summary = bundleAnalysisJobSummary(lastBundleAnalysisJob);
    if (!summary.discoveredGraph) {
      showToast('병합할 후보 그래프가 없습니다. 먼저 묶음 인물 분석을 완료하세요.', 'warning');
      return;
    }
    if (!graphReview || graphReview.parseError) {
      showToast(
        `후보 그래프를 읽을 수 없습니다${graphReview?.parseError ? `: ${graphReview.parseError}` : '.'}`,
        'warning',
      );
      return;
    }
    if (graphReview.reviewedGraph.characters.length === 0) {
      showToast('병합할 후보가 모두 제외되었습니다.', 'warning');
      return;
    }
    const llmSettings = providerSettingsForScope(providerSettingsBundle, 'llm_labeling');
    const providerId = llmSettings?.defaultProviderId;
    const modelId = providerId ? llmSettings?.modelByProvider[providerId] : undefined;
    if (
      !(await runConnectedProviderPreflight({
        syncBeforeJob: () => syncConnectedProviderState('before_job'),
        targetStillActive: () => connectedProviderTargetStillActive(bookId),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(bookId),
      }))
    )
      return;
    const execution = analysisExecutionController.begin(bookId, currentChapter?.id, { clearJob: true });
    if (!execution) return;
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    try {
      const { job } = await providerApiClient.enqueueAnalysisJob({
        bookId,
        providerId,
        modelId,
        jobType: 'character_graph_merge',
        discoveredGraph: graphReview.reviewedGraph,
        sourceContext: {
          ...summary.sourceContext,
          bundleId: summary.bundleId ?? summary.sourceContext?.bundleId ?? lastBundleAnalysisJob.id,
          chapterIds: summary.sourceChapterIds,
          sourceChapterIds: summary.sourceChapterIds,
          summary: summary.bundleSummaryForNext,
          bundleSummaryForNext: summary.bundleSummaryForNext,
          sourceJobId: lastBundleAnalysisJob.id,
          graphReview: {
            excludedCharacterIds: [...graphReviewExcludedCharacterIds],
            includedCharacterCount: graphReview.reviewedGraph.characters.length,
            includedRelationCount: graphReview.reviewedGraph.relations.length,
            invalidRelationCount: graphReview.invalidRelationCount,
          },
        },
      });
      if (!(await analysisExecutionController.publishRemoteJob(execution, job))) return;
      const finalJob = await analysisExecutionController.pollRemoteJob(execution, job.id);
      if (finalJob.status !== 'succeeded') return;
      if (!(await syncConnectedProviderState('after_job'))) return;
      const [loadedCharacters, loadedVoiceProfiles, freshNovel] = await Promise.all([
        readerRepository.listCharacters(bookId),
        readerRepository.listVoiceProfiles(bookId),
        readerRepository.getNovel(bookId),
      ]);
      if (activeNovelIdRef.current === bookId) {
        setCharacters(loadedCharacters);
        setVoiceProfiles(loadedVoiceProfiles);
        if (freshNovel) setSelectedNovel(freshNovel);
        showToast('후보 그래프를 등장인물 목록에 병합했습니다.', 'success');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      showToast(`등장인물 그래프 병합 실패: ${message}`, 'danger');
    } finally {
      analysisExecutionController.finish(execution);
    }
  };

  const runMockAnalysis = async () => {
    if (!canUseProviders || !selectedNovel || !currentChapter) return;
    const analysisParagraphs = await import('./features/ai/analysis-paragraph-source').then((module) =>
      module.loadPinnedAnalysisParagraphs(
        readerRepository,
        selectedNovel.id,
        currentChapter.id,
        new AbortController().signal,
      ),
    );
    const expectedSegmentsRevision = chapterSegmentsRevision(segments);
    const existingRelations = await readerRepository.listCharacterRelations(selectedNovel.id);
    const expectedGraphRevision = characterGraphRevision(characters, existingRelations);
    const result = await aiProvider.labelChapterSegments({
      novelId: selectedNovel.id,
      chapter: currentChapter,
      paragraphs: analysisParagraphs,
    });
    await readerRepository.saveSegments(currentChapter.id, result.segments, {
      expectedRevision: expectedSegmentsRevision,
    });
    await readerRepository.saveCharacters(selectedNovel.id, result.characters, {
      expectedRevision: expectedGraphRevision,
    });
    setSegmentsState(result.segments);
    setCharacters(result.characters);
    const nextNovel = { ...selectedNovel, analysisStatus: 'mock_ready' as const };
    await readerRepository.patchNovelMetadata(selectedNovel.id, { analysisStatus: nextNovel.analysisStatus });
    await refreshAfterLocalMutation('aiTts');
    setSelectedNovel(nextNovel);
    setReaderMode('analysis');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    showToast('로컬 Mock 분석 결과를 표시했습니다. 외부 요청은 없습니다.', 'success');
  };

  const selectCorrectionSegment = (segment: LabeledSegment) => {
    setCorrectionTarget(segment);
    setCorrectionSpeakerDraft(segment.speakerId);
    setCorrectionEmotionDraft(segment.emotion || 'neutral');
    setAddonOpen(true);
    setAddonTab(BOAA_AI_ADDON_ID);
    setReaderMode('correction');
  };

  const toggleGraphReviewCandidate = (characterId: string) => {
    setGraphReviewExcludedCharacterIds((previous) => {
      const next = new Set(previous);
      if (next.has(characterId)) {
        next.delete(characterId);
      } else {
        next.add(characterId);
      }
      return next;
    });
  };

  const segmentSnippet = (segment: LabeledSegment): string => {
    const paragraph = cachedParagraphById(segment.paragraphId);
    const text = paragraph?.text.slice(segment.startOffset, segment.endOffset).trim();
    return text || segment.evidence || segment.id;
  };

  const applyCorrectionDraft = async () => {
    if (!selectedNovel || !currentChapter || !correctionTarget) return;
    const nextSpeakerId = correctionSpeakerDraft.trim() || 'unknown';
    const nextEmotion = correctionEmotionDraft.trim() || 'neutral';
    const speakerChanged = nextSpeakerId !== correctionTarget.speakerId;
    const speakerConfirmed = speakerChanged || correctionReviewSegmentIds.has(correctionTarget.id);
    const emotionChanged = nextEmotion !== (correctionTarget.emotion || 'neutral');
    if (!speakerConfirmed && !emotionChanged) {
      showToast('변경된 라벨이 없습니다.', 'warning');
      return;
    }
    const correctedSegment = applyLabelCorrection({
      segment: correctionTarget,
      speakerId: nextSpeakerId,
      emotion: nextEmotion,
      confirmSpeaker: speakerConfirmed,
    });
    const nextSegments = segments.map((segment) => (segment.id === correctionTarget.id ? correctedSegment : segment));
    const createdAt = new Date().toISOString();
    try {
      const currentCorrections = await readerRepository.listCorrections(selectedNovel.id);
      const sourceWindow = activeBookAIWorkflowPlan?.labelingWindows.find((window) =>
        window.paragraphIds.includes(correctionTarget.paragraphId),
      );
      await readerRepository.applyLabelCorrections({
        operationId: persistentId128('label_mutation_operation', [selectedNovel.id, correctionTarget.id, createdAt]),
        bookId: selectedNovel.id,
        chapterId: currentChapter.id,
        createdAt,
        expected: {
          contentRevisionId: selectedNovel.activeContentRevisionId ?? 'legacy',
          correctionRevisionId: correctionsRevision(currentCorrections),
          segmentCollectionRevision: chapterSegmentsRevision(segments),
        },
        edits: [
          {
            segmentId: correctionTarget.id,
            expectedSegmentHash: labelMutationSegmentHash(correctionTarget),
            patch: {
              ...(speakerConfirmed ? { speakerId: nextSpeakerId } : {}),
              ...(emotionChanged ? { emotion: nextEmotion } : {}),
            },
            intent:
              correctionScope === 'future_pattern'
                ? {
                    kind: 'relabel_from_window',
                    windowId: sourceWindow?.id ?? `chapter:${currentChapter.id}`,
                  }
                : { kind: 'segment_only' },
          },
        ],
      });
      await refreshAfterLocalMutation('aiTts');
    } catch (error) {
      console.error(error);
      showToast('라벨 교정 저장에 실패했습니다.', 'danger');
      return;
    }
    setSegmentsState(nextSegments);
    const remainingReviewItems = buildLabelCorrectionReviewItems({ segments: nextSegments });
    const nextTarget =
      remainingReviewItems.find((item) => item.segment.segmentIndex > correctionTarget.segmentIndex)?.segment ??
      remainingReviewItems[0]?.segment;
    if (nextTarget) {
      selectCorrectionSegment(nextTarget);
    } else {
      setCorrectionTarget(undefined);
    }
    showToast('라벨 교정을 저장했습니다.', 'success');
  };

  const {
    saveSystemVoice: saveSystemVoiceProfile,
    saveHostedVoice: saveHostedVoiceProfile,
    saveHostedOption: saveHostedVoiceProfileOption,
  } = useVoiceProfileEditor({
    bookId: selectedNovel?.id,
    contentRevision: selectedNovel?.activeContentRevisionId,
    repository: readerRepository,
    profiles: voiceProfilesRef,
    setProfiles: setVoiceProfiles,
    voices,
    hostedProvider: selectedHostedTTSProvider,
    settings: savedTTSSettings,
    refreshAfterSave: () => refreshAfterLocalMutation('aiTts'),
    reconcile: voiceProductController.reconcileUserVoiceProfiles,
    invalidateReadiness: bookAIWorkflowController.invalidateTTSReadiness,
    notify: showToast,
  });

  const playDesktopTtsSegment = async (
    playable: PlayableTtsSegment,
    paragraph: Paragraph,
    sessionId: number,
    sourceSegments: LabeledSegment[] = segments,
  ): Promise<boolean> => {
    const contentRevision = selectedNovel?.activeContentRevisionId;
    if (
      !desktopProviderMode ||
      !ttsCacheGateway ||
      !contentRevision ||
      !selectedHostedTTSProvider ||
      !hostedTTSPlaybackReady
    )
      return false;
    const { buildHostedTTSCacheRequest } = await import('./providers/hosted-tts-playback');
    const cacheRequest = buildHostedTTSCacheRequest({
      paragraph,
      playable,
      segments: sourceSegments,
      voiceProfiles: hostedVoiceProfiles,
      contentRevision,
      chapterTextHash: currentChapter?.id === paragraph.chapterId ? currentChapter.textHash : undefined,
      providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
      modelByProvider: savedTTSSettings?.modelByProvider,
      pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
      pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
      capability: selectedHostedTTSCapability,
      voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
      pitchOverride: ttsPlaybackSettings.pitch,
    });
    if (!cacheRequest) return false;

    const operation = ttsExecutionController.beginHostedPlayback(sessionId, '데스크톱 합성 중');
    if (!operation) return true;
    try {
      const { nativeTTSCacheRenderInput } = await import('./features/tts/native-tts-cache-request');
      const result = await ttsCacheGateway.render(
        {
          ...nativeTTSCacheRenderInput(cacheRequest, contentRevision),
          cacheOnly: ttsPlaybackSettings.offlineOnly,
        },
        operation.controller.signal,
      );
      if (operation.controller.signal.aborted || !ttsExecutionController.isSessionCurrent(sessionId)) return true;
      if (!(await ttsExecutionController.waitForResume(sessionId))) return true;
      ttsExecutionController.setHostedStatus(operation, result.cacheHit ? 'native_cache_hit' : 'native_cache_rendered');
      return ttsExecutionController.playAudio(
        new Blob([result.synthesis.audio], { type: result.synthesis.contentType }),
        sessionId,
      );
    } catch (error) {
      if (operation.controller.signal.aborted) return true;
      const message = error instanceof Error ? error.message : String(error);
      if (ttsPlaybackSettings.offlineOnly && message.includes('cache miss')) {
        ttsExecutionController.setHostedStatus(operation, 'offline_cache_miss');
        return false;
      }
      ttsExecutionController.setHostedStatus(operation, '시스템 TTS 대체');
      showToast(`데스크톱 TTS 실패, 시스템 TTS로 이어갑니다: ${message}`, 'warning');
      return false;
    } finally {
      ttsExecutionController.finishOperation(operation);
    }
  };

  const prefetchHostedTtsSegment = async (
    playable: PlayableTtsSegment | undefined,
    paragraph: Paragraph | undefined,
    sessionId: number,
  ): Promise<void> => {
    if (ttsPlaybackSettings.offlineOnly) return;
    if (desktopProviderMode && playable && paragraph) {
      const contentRevision = selectedNovel?.activeContentRevisionId;
      if (!ttsCacheGateway || !contentRevision || !selectedHostedTTSProvider || !currentChapter) return;
      const { buildHostedTTSCacheRequest } = await import('./providers/hosted-tts-playback');
      const cacheRequest = buildHostedTTSCacheRequest({
        paragraph,
        playable,
        segments,
        voiceProfiles: hostedVoiceProfiles,
        contentRevision,
        chapterTextHash: currentChapter.id === paragraph.chapterId ? currentChapter.textHash : undefined,
        providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
        modelByProvider: savedTTSSettings?.modelByProvider,
        pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
        pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
        capability: selectedHostedTTSCapability,
        voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
        pitchOverride: ttsPlaybackSettings.pitch,
      });
      if (!cacheRequest) return;
      const requestKey = hostedTTSCacheRequestKey(paragraph.chapterId, cacheRequest.request);
      const metricsTargetKey = `${selectedHostedTTSProvider.providerId}:${paragraph.novelId}`;
      if (hostedTtsPrefetchMetricsRef.current.targetKey !== metricsTargetKey) {
        hostedTtsPrefetchMetricsRef.current = {
          targetKey: metricsTargetKey,
          averageResolveLatencyMs: 0,
          consecutiveFailures: 0,
        };
      }
      const controller = ttsExecutionController.beginPrefetch(sessionId, requestKey);
      if (!controller) return;
      const startedAt = Date.now();
      try {
        const { nativeTTSCacheRenderInput } = await import('./features/tts/native-tts-cache-request');
        await ttsCacheGateway.render(nativeTTSCacheRenderInput(cacheRequest, contentRevision), controller.signal);
        const elapsed = Math.max(1, Date.now() - startedAt);
        const metrics = hostedTtsPrefetchMetricsRef.current;
        metrics.averageResolveLatencyMs = metrics.averageResolveLatencyMs
          ? Math.round(metrics.averageResolveLatencyMs * 0.7 + elapsed * 0.3)
          : elapsed;
        metrics.consecutiveFailures = 0;
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) {
          const metrics = hostedTtsPrefetchMetricsRef.current;
          metrics.consecutiveFailures = Math.min(10, metrics.consecutiveFailures + 1);
        }
      } finally {
        ttsExecutionController.finishPrefetch(requestKey, controller);
      }
      return;
    }
    if (!playable || !paragraph || !providerApiClient || !currentChapter || !hostedTTSPlaybackReady) return;
    if (syncService && (await mayHaveQueuedProviderMetadata(readerRepository))) return;
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
    const { buildHostedTTSCacheRequest } = await import('./providers/hosted-tts-playback');
    const cacheRequest = buildHostedTTSCacheRequest({
      paragraph,
      playable,
      segments,
      voiceProfiles: hostedVoiceProfiles,
      contentRevision: selectedNovel?.activeContentRevisionId,
      chapterTextHash: currentChapter.id === paragraph.chapterId ? currentChapter.textHash : undefined,
      providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
      modelByProvider: savedTTSSettings?.modelByProvider,
      pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
      pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
      capability: selectedHostedTTSCapability,
      voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
      pitchOverride: ttsPlaybackSettings.pitch,
    });
    if (!cacheRequest?.request.renderSpec) return;
    const renderSpecHash = ttsRenderSpecHash(cacheRequest.request.renderSpec);
    const contentRevisionId = selectedNovel?.activeContentRevisionId ?? 'legacy';
    const requestKey = hostedTTSCacheRequestKey(currentChapter.id, cacheRequest.request);
    const metricsTargetKey = `${selectedHostedTTSProvider?.providerId ?? 'hosted'}:${currentChapter.novelId}`;
    if (hostedTtsPrefetchMetricsRef.current.targetKey !== metricsTargetKey) {
      hostedTtsPrefetchMetricsRef.current = {
        targetKey: metricsTargetKey,
        averageResolveLatencyMs: 0,
        consecutiveFailures: 0,
      };
    }
    const controller = ttsExecutionController.beginPrefetch(sessionId, requestKey);
    if (!controller) return;
    const startedAt = Date.now();
    try {
      const { runHostedTTSPrefetch } = await import('./providers/hosted-tts-playback-runner');
      const result = await runHostedTTSPrefetch({
        chapterId: currentChapter.id,
        requestKey,
        request: cacheRequest.request,
        signal: controller.signal,
        shouldContinue: () =>
          ttsExecutionController.isSessionCurrent(sessionId) && activeChapterIdRef.current === currentChapter.id,
        resolveCache: (chapterId, request, signal) => providerApiClient.resolveTTSCache(chapterId, request, signal),
        pollJob: (job, signal) => ttsExecutionController.pollHostedJob(job.id, signal, { silent: true }),
        fetchAudio: async (chapterId, cacheKey, signal) => {
          const cached = await hostedTTSOfflineCache.getByCacheKey(paragraph.novelId, cacheKey).catch(() => undefined);
          if (cached) return cached.blob;
          const audio = await providerApiClient.fetchTTSCacheAudio(chapterId, cacheKey, signal);
          await hostedTTSOfflineCache
            .put({
              bookId: paragraph.novelId,
              chapterId: paragraph.chapterId,
              cacheKey,
              renderSpecHash,
              contentRevisionId,
              blob: audio,
            })
            .catch(() => undefined);
          return audio;
        },
        rememberPrefetched: (key, audio) => {
          ttsExecutionController.rememberPrefetched(sessionId, key, audio);
        },
        isAbortError,
      });
      if (!result.aborted) {
        const metrics = hostedTtsPrefetchMetricsRef.current;
        if (result.stored) {
          const elapsed = Math.max(1, Date.now() - startedAt);
          metrics.averageResolveLatencyMs = metrics.averageResolveLatencyMs
            ? Math.round(metrics.averageResolveLatencyMs * 0.7 + elapsed * 0.3)
            : elapsed;
          metrics.consecutiveFailures = 0;
        } else if (result.failed) {
          metrics.consecutiveFailures = Math.min(10, metrics.consecutiveFailures + 1);
        }
      }
    } finally {
      ttsExecutionController.finishPrefetch(requestKey, controller);
    }
  };

  const playHostedTtsSegment = async (
    playable: PlayableTtsSegment,
    paragraph: Paragraph,
    sessionId: number,
    sourceSegments: LabeledSegment[] = segments,
    options: { skipConnectedPreflight?: boolean } = {},
  ): Promise<boolean> => {
    if (desktopProviderMode) return playDesktopTtsSegment(playable, paragraph, sessionId);
    if (!currentChapter || !hostedTTSPlaybackReady) return false;
    const paragraphChapter = chapters.find((chapter) => chapter.id === paragraph.chapterId);
    const { buildHostedTTSCacheRequest } = await import('./providers/hosted-tts-playback');
    const cacheRequest = buildHostedTTSCacheRequest({
      paragraph,
      playable,
      segments: sourceSegments,
      voiceProfiles: hostedVoiceProfiles,
      contentRevision: selectedNovel?.activeContentRevisionId,
      chapterTextHash: paragraphChapter?.textHash,
      providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
      modelByProvider: savedTTSSettings?.modelByProvider,
      pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
      pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
      capability: selectedHostedTTSCapability,
      voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
      pitchOverride: ttsPlaybackSettings.pitch,
    });
    if (!cacheRequest?.request.renderSpec) return false;
    const renderSpecHash = ttsRenderSpecHash(cacheRequest.request.renderSpec);
    const contentRevisionId = selectedNovel?.activeContentRevisionId ?? 'legacy';
    const requestKey = hostedTTSCacheRequestKey(paragraph.chapterId, cacheRequest.request);
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return true;
    const persisted = await hostedTTSOfflineCache
      .getByRenderSpecHash(paragraph.novelId, renderSpecHash)
      .catch(() => undefined);
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return true;
    if (persisted) {
      const operation = ttsExecutionController.beginHostedPlayback(sessionId, 'indexeddb_cache_hit');
      if (!operation) return true;
      try {
        return await ttsExecutionController.playAudio(persisted.blob, sessionId);
      } finally {
        ttsExecutionController.finishOperation(operation);
      }
    }
    if (ttsPlaybackSettings.offlineOnly) {
      const operation = ttsExecutionController.beginHostedPlayback(sessionId, 'offline_cache_miss');
      if (operation) ttsExecutionController.finishOperation(operation);
      return false;
    }
    if (!providerApiClient) return false;
    if (
      !options.skipConnectedPreflight &&
      !(await runConnectedProviderPreflight({
        syncBeforeJob: syncPendingProviderMetadata,
        targetStillActive: () => connectedProviderTargetStillActive(paragraph.novelId, paragraph.chapterId),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(paragraph.novelId, [paragraph.chapterId]),
      }))
    )
      return false;
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return true;
    const prefetched = ttsExecutionController.takePrefetched(requestKey);
    if (prefetched) {
      const operation = ttsExecutionController.beginHostedPlayback(sessionId, 'prefetch_hit');
      if (!operation) return true;
      try {
        return await ttsExecutionController.playAudio(prefetched.blob, sessionId);
      } finally {
        ttsExecutionController.finishOperation(operation);
      }
    }

    const operation = ttsExecutionController.beginHostedPlayback(sessionId);
    if (!operation) return true;
    try {
      const { runHostedTTSPlayback } = await import('./providers/hosted-tts-playback-runner');
      const result = await runHostedTTSPlayback({
        chapterId: paragraph.chapterId,
        requestKey,
        request: cacheRequest.request,
        signal: operation.controller.signal,
        takePrefetched: ttsExecutionController.takePrefetched,
        shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
        waitForResume: () => ttsExecutionController.waitForResume(sessionId),
        resolveCache: (chapterId, request, signal) => providerApiClient.resolveTTSCache(chapterId, request, signal),
        pollJob: (job, signal) => ttsExecutionController.pollHostedJob(job.id, signal, { operation }),
        fetchAudio: async (chapterId, cacheKey, signal) => {
          const cached = await hostedTTSOfflineCache.getByCacheKey(paragraph.novelId, cacheKey).catch(() => undefined);
          if (cached) return cached.blob;
          const audio = await providerApiClient.fetchTTSCacheAudio(chapterId, cacheKey, signal);
          await hostedTTSOfflineCache
            .put({
              bookId: paragraph.novelId,
              chapterId: paragraph.chapterId,
              cacheKey,
              renderSpecHash,
              contentRevisionId,
              blob: audio,
            })
            .catch(() => undefined);
          return audio;
        },
        playAudio: (blob) => ttsExecutionController.playAudio(blob, sessionId),
        onStatus: (status) => {
          ttsExecutionController.setHostedStatus(operation, status);
        },
        onJob: (job) => {
          ttsExecutionController.setHostedJob(operation, job);
        },
        isAbortError,
      });
      if (result.fallback && result.errorMessage) {
        showToast(`서버 TTS 실패, 시스템 TTS로 이어갑니다: ${result.errorMessage}`, 'warning');
      }
      return result.played;
    } finally {
      ttsExecutionController.finishOperation(operation);
    }
  };

  const { warmup: warmupHostedTTSCache } = useTTSWarmupController({
    owner: ttsSessionOwner,
    novel: selectedNovel,
    currentChapter,
    chapters,
    ready: hostedTTSPlaybackReady && (!desktopProviderMode || Boolean(ttsCacheGateway)),
    wholeBookReady: voiceProductWholeBookReady,
    native: desktopProviderMode,
    loadNativeContext: loadNativeTTSCacheContext,
    transport: providerApiClient ? { client: providerApiClient, cache: hostedTTSOfflineCache } : undefined,
    voices: {
      characters,
      voiceProfiles: hostedVoiceProfiles,
      fallbackVoiceURI: settings.ttsVoiceURI,
      baseRate: ttsPlaybackSettings.rate,
      contentRevision: selectedNovel?.activeContentRevisionId,
      providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
      modelByProvider: savedTTSSettings?.modelByProvider,
      pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
      pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
      capability: selectedHostedTTSCapability,
      voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
      language: selectedNovel?.language,
      spokenTextRules,
      rubyPolicy: 'reading',
      footnotePolicy: 'skip_marker',
    },
    source: {
      repository: readerRepository,
      currentChapterId: currentChapter?.id,
      currentSegments: segments,
      cachedParagraph: cachedParagraphById,
      loadVoiceBindings: (chapterId) =>
        voiceProductController.loadVoiceBindings(chapterId, selectedHostedTTSProvider?.providerId),
    },
    execution: ttsExecutionController,
    policy: offlineTTSRecoveryPolicy,
    prepareHosted: (sourceChapters, isCurrent) =>
      runConnectedProviderPreflight({
        syncBeforeJob: syncPendingProviderMetadata,
        targetStillActive: () =>
          isCurrent() &&
          Boolean(currentChapter) &&
          connectedProviderTargetStillActive(currentChapter!.novelId, currentChapter!.id),
        ensureAttached: () =>
          ensureConnectedProviderServerBookAttached(
            currentChapter!.novelId,
            sourceChapters.map((chapter) => chapter.id),
          ),
      }),
    refreshDownloads: refreshOfflineTTSDownloadJob,
    workflow: {
      value: activeBookAIWorkflow,
      runner: bookAITTSPreparationRunner,
      adopt: bookAIWorkflowController.adoptWorkflow,
    },
    notify: showToast,
  });

  const navigateBookAIWorkflowReviewTarget = async (
    item: BookAIWorkflowReviewItem,
    initialMode: ReaderMode,
  ): Promise<{ chapterChanged: boolean; paragraphId?: string }> => {
    const paragraphId = item.paragraphIds?.[0];
    const paragraph = paragraphId ? await readerRepository.getParagraph(paragraphId) : undefined;
    const targetChapterId = item.chapterId ?? paragraph?.chapterId;
    const targetChapter = targetChapterId
      ? (chapters.find((chapter) => chapter.id === targetChapterId) ??
        (await readerRepository.getChapter(targetChapterId)))
      : undefined;

    if (targetChapter && targetChapter.id !== currentChapter?.id) {
      await bookWorkspace.openChapter(targetChapter, {
        novel: selectedNovel,
        targetParagraphId: paragraphId,
        initialMode,
      });
      return { chapterChanged: true, paragraphId };
    }

    setReaderMode(initialMode);
    if (paragraphId) await scrollToParagraph(paragraphId);
    return { chapterChanged: false, paragraphId };
  };

  const runBookAIWorkflowReviewAction = async (item: BookAIWorkflowReviewItem): Promise<void> => {
    setAddonOpen(true);
    if (item.recommendedAction === 'assign_voice_profiles') {
      setAddonTab('tts');
      if (selectedHostedTTSProvider && selectedHostedTTSVoices.length === 0) {
        void refreshHostedTTSVoices(selectedHostedTTSProvider.providerId);
      }
      showToast('TTS 탭에서 누락된 캐릭터 음성을 지정한 뒤 workflow를 다시 실행하세요.', 'warning');
      return;
    }
    if (item.recommendedAction === 'review_labels') {
      setAddonTab(BOAA_AI_ADDON_ID);
      const navigation = await navigateBookAIWorkflowReviewTarget(item, 'correction');
      const target = navigation.chapterChanged
        ? undefined
        : (correctionReviewItems.find((candidate) => candidate.segment.paragraphId === navigation.paragraphId) ??
          correctionReviewItems[0]);
      if (target) {
        selectCorrectionSegment(target.segment);
        await scrollToParagraph(target.segment.paragraphId);
        showToast('라벨 검토 큐에서 unknown/저신뢰 라벨을 먼저 확인하세요.', 'warning');
      } else if (navigation.chapterChanged) {
        showToast('문제가 보고된 화와 문단을 열었습니다. 해당 화의 라벨을 검토하세요.', 'warning');
      } else {
        showToast('현재 화에는 표시할 라벨 검토 항목이 없습니다. 문제 window를 열어 확인해야 합니다.', 'warning');
      }
      return;
    }
    if (item.recommendedAction === 'inspect_failed_job') {
      setAddonTab(BOAA_AI_ADDON_ID);
      await navigateBookAIWorkflowReviewTarget(item, 'analysis');
      const failedJob = activeBookAIWorkflow?.jobs.find((link) => link.providerJobId === item.providerJobId)?.job;
      if (failedJob) analysisExecutionController.showJob(failedJob);
      showToast('실패한 provider job 정보를 AI 패널에 표시했습니다. 원인 확인 후 workflow를 재시도하세요.', 'warning');
      return;
    }
    if (
      item.recommendedAction === 'retry_workflow' ||
      item.recommendedAction === 'retry_same_request' ||
      item.recommendedAction === 'resume_after_fix'
    ) {
      setAddonTab(BOAA_AI_ADDON_ID);
      void retryBookAIWorkflow();
    }
  };

  const playVoiceProfileSample = async (profile: VoiceProfile, kind: 'neutral' | 'in_context'): Promise<void> => {
    plainTTS.stopPreview();
    if (kind === 'neutral') {
      await voiceProductController.playAndRecordSample(
        profile,
        kind,
        ttsVoiceSampleText(TTS_NEUTRAL_SAMPLE_KO_V1) ?? '',
      );
      return;
    }
    const speakerId = profile.characterId ?? profile.role;
    const segment = segments.find((item) => item.speakerId === speakerId);
    const paragraph = segment ? cachedParagraphById(segment.paragraphId) : undefined;
    const text =
      segment && paragraph
        ? paragraph.text.slice(segment.startOffset, segment.endOffset).trim() || paragraph.text.trim()
        : undefined;
    if (!text) {
      showToast('현재 불러온 화에서 이 화자의 문맥 샘플을 찾지 못했습니다.', 'warning');
      return;
    }
    await voiceProductController.playAndRecordSample(profile, kind, text.slice(0, 240), segment?.id);
  };

  const ttsSourceReaderRef = useRef(externalSourceFeature.libraryReader);
  ttsSourceReaderRef.current = externalSourceFeature.libraryReader;
  const [retryAudioBusy, setRetryAudioBusy] = useState(false);
  const retryAudioToken = useRef<object>();
  useEffect(() => {
    retryAudioToken.current = undefined;
    setRetryAudioBusy(false);
  }, [ttsSessionOwner, ttsControllerChapterId]);

  const runTTSAt = async (
    index: number,
    sessionId: number,
    startQueueItemFingerprint?: string,
    regeneration?: { prepared(): void },
  ) => {
    let retryFirstAudio = regeneration;
    const chapter = currentChapter;
    const sessionSignal = ttsExecutionController.sessionSignal(sessionId);
    if (!sessionSignal) return;
    const prepareNext = async () => {
      if (!chapter || !selectedNovel || !ttsExecutionController.isSessionCurrent(sessionId)) return;
      const source = ttsSourceReaderRef.current;
      const prepared = await prepareNextTTSChapter({
        novel: selectedNovel,
        current: chapter,
        listChapters: (bookId) => readerRepository.listChapters(bookId),
        source: source
          ? {
              novelId: source.novelId,
              items: source.items.map((item) => ({
                sectionId: externalItemSectionId(item),
                prepare: () => source.prepare?.(item) ?? Promise.resolve(undefined),
              })),
            }
          : undefined,
      });
      return ttsExecutionController.isSessionCurrent(sessionId) ? prepared : undefined;
    };
    let paragraphCount = chapter?.paragraphCount ?? 0;
    // Audio must not depend on mounting/measuring the visual viewport in a background tab.
    const getPlaybackParagraph = async (paragraphIndex: number) => {
      if (!chapter || !selectedNovel || !ttsExecutionController.isSessionCurrent(sessionId)) return;
      const page = await tracePlaybackWait(
        'paragraph',
        () =>
          loadSharedParagraphPage(
            readerRepository,
            selectedNovel.activeContentRevisionId ??
              `${selectedNovel.id}:${chapter.id}:${chapter.textHash}:${chapter.paragraphCount}`,
            chapter.id,
            Math.floor(paragraphIndex / PARAGRAPHS_PER_PAGE),
          ),
        { index: paragraphIndex },
      );
      if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
      return paragraphAtPlaybackIndex(page, paragraphIndex);
    };
    const [playbackSession, playbackRunner, playbackBuilder, footnotePlanner] = await Promise.all([
      import('./providers/tts-playback-session'),
      import('./providers/tts-playback-session-runner'),
      import('./providers/tts-playback'),
      import('./providers/epub-footnote-playback'),
    ]);
    const choice = preparedChoiceRef.current?.owner === ttsSessionOwner ? preparedChoiceRef.current : undefined;
    const preparedForChapter = (chapterId: string) =>
      audiobookPort &&
      loadPreparedNarration(
        audiobookPort,
        chapterId,
        choice ? { id: choice.id } : { voiceId: plainTTS.voiceId },
        plainTTS.cacheOnly,
        sessionSignal,
      );
    const prepared =
      plainServerSelected && audiobookPort && chapter
        ? await tracePlaybackWait('manifest', async () => preparedForChapter(chapter.id))
        : undefined;
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
    if (prepared?.contentRevision !== undefined && prepared.contentRevision !== selectedNovel?.activeContentRevisionId)
      throw new Error('본문이 변경되어 미리 만든 음성을 연결하지 못했어요.');
    if (choice && !prepared)
      throw new Error('선택한 음성의 생성 범위를 벗어났어요. 미리 생성하기에서 이 회차를 선택해 주세요.');
    if (plainServerSelected && !prepared && !plainTTS.ready)
      throw new Error('미리 만든 음성이 없는 범위입니다. 서버 목소리를 연결해 주세요.');
    if ((prepared?.skippedItems ?? 0) > 0)
      showToast(`이 회차는 콘텐츠 제한으로 ${prepared!.skippedItems}개 구간의 음성이 빠져 있어요.`, 'info');
    preparedPlanRef.current = prepared ? { owner: ttsSessionOwner, plan: prepared } : undefined;
    playbackDiagnostics.record('session', {
      prepared: Boolean(prepared),
      plainServer: plainServerSelected,
      sentenceGap: ttsPlaybackSettings.sentencePauseMs,
      paragraphGap: ttsPlaybackSettings.paragraphPauseMs,
      chapterGap: ttsPlaybackSettings.chapterPauseMs,
    });
    const preparedQueue = prepared ? preparedNarrationSession(prepared, index, getPlaybackParagraph) : undefined;
    let playbackStartIndex = index;
    let plannedParagraphs: readonly Paragraph[] | undefined;
    let sourceIndexByParagraphId: ReadonlyMap<string, number> | undefined;
    if (!preparedQueue && chapter && selectedNovel?.format === 'epub') {
      const sourceParagraphs: Paragraph[] = [];
      for await (const page of readerRepository.iterateParagraphPages({
        chapterId: chapter.id,
        signal: sessionSignal,
      })) {
        sourceParagraphs.push(...page.paragraphs);
      }
      const plan = footnotePlanner.planEpubFootnotePlayback({
        paragraphs: sourceParagraphs,
        startIndex: index,
        policy: ttsPlaybackSettings.footnotePlayback,
      });
      plannedParagraphs = plan.paragraphs;
      sourceIndexByParagraphId = plan.sourceIndexByParagraphId;
      playbackStartIndex = 0;
      paragraphCount = plannedParagraphs.length;
    }
    if (preparedQueue) {
      playbackStartIndex = preparedQueue.startIndex;
      paragraphCount = preparedQueue.paragraphCount;
    }
    const playbackVoiceProfiles = plainMode
      ? []
      : playbackSession.playbackVoiceProfilesForSession({
          hostedReady: hostedTTSPlaybackReady,
          hostedVoiceProfiles,
          systemVoiceProfiles: plainMode ? [] : activeSystemVoiceProfiles,
        });
    let liveVoiceBindings = [] as Awaited<ReturnType<typeof voiceProductController.loadVoiceBindings>>;
    try {
      const playbackProviderId = hostedTTSPlaybackReady ? selectedHostedTTSProvider?.providerId : 'system';
      liveVoiceBindings =
        !plainMode && chapter ? await voiceProductController.loadVoiceBindings(chapter.id, playbackProviderId) : [];
    } catch (error) {
      showToast(error instanceof Error ? error.message : '최신 화자 음성 배정을 불러오지 못했습니다.', 'warning');
    }
    if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
    const result = await playbackRunner.runTTSPlaybackSession({
      startIndex: playbackStartIndex,
      startQueueItemFingerprint,
      queueItemFingerprint: ttsQueueItemFingerprint,
      paragraphCount,
      getParagraph: preparedQueue
        ? preparedQueue.getParagraph
        : plannedParagraphs
          ? async (playbackIndex) => plannedParagraphs?.[playbackIndex]
          : getPlaybackParagraph,
      sourceParagraphIndex: preparedQueue
        ? preparedQueue.sourceParagraphIndex
        : sourceIndexByParagraphId
          ? (paragraph, playbackIndex) => sourceIndexByParagraphId?.get(paragraph.id) ?? playbackIndex
          : undefined,
      prepareParagraph: preparedQueue
        ? preparedQueue.prepareParagraph
        : plainServerSelected && ttsPlaybackSettings.plainChunking === 'batch'
          ? (index, paragraph) =>
              preparePlainTTSBatch({
                batchCharacters: ttsPlaybackSettings.plainBatchCharacters,
                index,
                paragraph,
                paragraphCount,
                getParagraph: plannedParagraphs ? async (i) => plannedParagraphs?.[i] : getPlaybackParagraph,
                language: selectedNovel?.language,
                rules: spokenTextRules,
                rate: ttsPlaybackSettings.rate,
                shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
              })
          : undefined,
      buildPlayableSegments: (paragraph) => {
        if (plainMode)
          return buildPlainTTSItems({
            paragraph,
            language: selectedNovel?.language,
            rules: spokenTextRules,
            chunking: ttsPlaybackSettings.voiceSource === 'server' ? ttsPlaybackSettings.plainChunking : 'sentence',
            batchCharacters: ttsPlaybackSettings.plainBatchCharacters,
            rate: ttsPlaybackSettings.rate,
            voiceURI: settings.ttsVoiceURI,
          });
        const playable = playbackBuilder.buildPlayableTtsSegments({
          paragraph,
          segments,
          characters,
          voiceProfiles: playbackVoiceProfiles,
          fallbackVoiceURI: settings.ttsVoiceURI,
          baseRate: ttsPlaybackSettings.rate,
          voiceBindings: liveVoiceBindings,
          language: selectedNovel?.language,
          spokenTextRules,
          rubyPolicy: 'reading',
          footnotePolicy: 'skip_marker',
        });
        return planTTSParagraphSentences(
          paragraph,
          playable.filter(
            (item) =>
              !item.contentType || !ttsPlaybackSettings.skippedContentTypes.some((type) => type === item.contentType),
          ),
        );
      },
      shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
      signal: sessionSignal,
      waitForResume: () => ttsExecutionController.waitForResume(sessionId),
      allowSystemFallback: !plainServerSelected,
      playHostedSegment: plainServerSelected
        ? (playable, paragraph) => {
            let followedParagraphId = paragraph.id;
            const retry = retryFirstAudio;
            retryFirstAudio = undefined;
            if (retry && ttsQueueItemFingerprint(playable) !== startQueueItemFingerprint)
              throw new Error('낭독 단위가 변경됐습니다. 현재 위치에서 재생한 뒤 다시 시도해 주세요.');
            return plainTTS.play(
              playable,
              paragraph,
              sessionId,
              (fraction) => {
                const target = estimatedPlainTTSParagraph(playable, fraction);
                if (
                  !target ||
                  target.paragraphId === followedParagraphId ||
                  !ttsExecutionController.isSessionCurrent(sessionId)
                )
                  return;
                followedParagraphId = target.paragraphId;
                ttsExecutionController.setFollowedParagraph(sessionId, target.paragraphIndex);
                ttsExecutionController.setActivePlayback(sessionId, {
                  paragraphId: target.paragraphId,
                  speakerLabel: playable.speakerLabel,
                  segmentIds: playable.sourceSegmentIds,
                  ranges: playable.sourceRanges
                    .filter((range) => range.paragraphId === target.paragraphId)
                    .map((range) => ({ start: range.startOffset, end: range.endOffset })),
                });
                void readerScreenHandle.scrollToParagraph(target.paragraphId, 'playback');
              },
              retry,
            );
          }
        : !plainMode && hostedTTSPlaybackReady
          ? (playable, paragraph) => playHostedTtsSegment(playable, paragraph, sessionId)
          : undefined,
      canPrefetchHostedSegment:
        !plainMode && hostedTTSPlaybackReady && !ttsPlaybackSettings.offlineOnly
          ? desktopProviderMode
            ? () => true
            : (_playable, paragraph) =>
                ensureConnectedProviderServerBookAttached(paragraph.novelId, [paragraph.chapterId], { silent: true })
          : undefined,
      prefetchHostedSegment:
        !ttsPlaybackSettings.offlineOnly && selectedTTSPlaybackReady
          ? (playable, paragraph) =>
              plainServerSelected
                ? plainTTS.prefetch(playable, paragraph, sessionId)
                : prefetchHostedTtsSegment(playable, paragraph, sessionId)
          : undefined,
      prefetchNextChapter:
        plainServerSelected && !ttsPlaybackSettings.offlineOnly && ttsPlaybackSettings.chapterEndBehavior === 'continue'
          ? async () => {
              if (!chapter || !selectedNovel || ttsExecutionController.shouldStopAtChapterEnd()) return;
              const preparedNext = await prepareNext();
              const next = preparedNext?.chapter;
              if (!next || !ttsExecutionController.isSessionCurrent(sessionId)) return;
              if (audiobookPort) {
                const nextPlan = await preparedForChapter(next.id);
                if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
                const first = nextPlan?.items[0];
                if (first) {
                  const page = await loadSharedParagraphPage(
                    readerRepository,
                    selectedNovel.activeContentRevisionId ?? selectedNovel.id,
                    next.id,
                    Math.floor(first.paragraphIndex / PARAGRAPHS_PER_PAGE),
                  );
                  const paragraph = paragraphAtPlaybackIndex(page, first.paragraphIndex);
                  if (paragraph)
                    await plainTTS.prefetch(
                      first.playable,
                      paragraph,
                      sessionId,
                      preparedNext?.novel.activeContentRevisionId,
                    );
                  return;
                }
                if (choice) return;
              }
              const openingParagraphs: Paragraph[] = [];
              for await (const page of readerRepository.iterateParagraphPages({
                chapterId: next.id,
                signal: sessionSignal,
                batchSize: selectedNovel.format === 'epub' ? 20 : 1,
              })) {
                if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
                openingParagraphs.push(...page.paragraphs);
                // EPUB's existing footnote planner needs the chapter, other formats only its opening page.
                if (selectedNovel.format !== 'epub') break;
              }
              const opening = await preparePlainTTSChapterOpening({
                paragraphs: openingParagraphs,
                epub: selectedNovel.format === 'epub',
                settings: ttsPlaybackSettings,
                rules: spokenTextRules,
                language: selectedNovel.language,
                shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
              });
              if (
                !opening ||
                !ttsExecutionController.isSessionCurrent(sessionId) ||
                ttsExecutionController.shouldStopAtChapterEnd() ||
                ttsExecutionController.shouldStopAfterItem()
              )
                return;
              await plainTTS.prefetch(
                opening.playable,
                opening.paragraph,
                sessionId,
                preparedNext?.novel.activeContentRevisionId,
              );
            }
          : undefined,
      hostedPrefetchDepth:
        !ttsPlaybackSettings.offlineOnly && selectedTTSPlaybackReady
          ? (playable) =>
              plainServerSelected
                ? playable.preparedAudio?.ready
                  ? 6
                  : 1
                : playbackSession.adaptiveHostedTTSPrefetchDepth({
                    averageResolveLatencyMs: hostedTtsPrefetchMetricsRef.current.averageResolveLatencyMs,
                    consecutiveFailures: hostedTtsPrefetchMetricsRef.current.consecutiveFailures,
                    currentItemDurationMs: playbackSession.estimatePlayableDurationMs(playable),
                    cacheCapacity: 4,
                  })
          : undefined,
      buildSystemFallbackInput: (playable) => ({
        ...playbackSession.buildSystemTTSFallbackInput({
          playable,
          systemVoiceProfiles: plainMode ? [] : activeSystemVoiceProfiles,
          fallbackVoiceURI: settings.ttsVoiceURI,
          baseRate: ttsPlaybackSettings.rate,
          pitch: ttsPlaybackSettings.pitch,
          volume: ttsPlaybackSettings.volume,
        }),
        mediaMetadata: {
          title: currentChapter?.title ?? selectedNovel?.title ?? 'BOAA',
          album: selectedNovel?.title,
          artist: selectedNovel?.author,
        },
      }),
      speakSystem: (input) => systemTTS.speak(input),
      speakSystemSequence: systemTTS.speakSequence ? (items) => systemTTS.speakSequence!(items) : undefined,
      stopSystem: () => systemTTS.stop(),
      sentencePauseMs: ttsPlaybackSettings.sentencePauseMs,
      paragraphPauseMs: ttsPlaybackSettings.paragraphPauseMs,
      shouldStopAfterItem: ttsExecutionController.shouldStopAfterItem,
      onItemActiveChanged: (active) => ttsExecutionController.setItemActive(sessionId, active),
      onParagraphStart: (paragraphIndex, paragraph) => {
        if (!ttsExecutionController.setParagraph(sessionId, paragraphIndex)) return;
        if (selectedNovel) {
          const resumeRecord: TTSPlaybackResumeRecord = {
            schemaVersion: 1,
            bookId: selectedNovel.id,
            chapterId: paragraph.chapterId,
            paragraphIndex,
            contentRevisionId: selectedNovel.activeContentRevisionId,
            settingsFingerprint: ttsResumeFingerprint,
            updatedAt: new Date().toISOString(),
          };
          saveTTSPlaybackResume(resumeRecord);
          setTTSResumeRecord(resumeRecord);
        }
        void readerScreenHandle.scrollToParagraph(paragraph.id, 'playback');
      },
      onPlayableStart: (_playableIndex, playable, paragraphIndex, paragraph) => {
        if (!selectedNovel?.activeContentRevisionId) return;
        const contentRevisionId = selectedNovel.activeContentRevisionId;
        const sourceRange = playable.sourceRanges.find((range) => range.paragraphId === paragraph.id);
        const startOffset = sourceRange?.startOffset ?? 0;
        const endOffset = sourceRange?.endOffset ?? startOffset;
        ttsPositionWriter.current?.enqueue(async () => {
          if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
          const position = await saveListeningPosition({
            bookId: selectedNovel.id,
            chapterId: paragraph.chapterId,
            contentRevisionId,
            queueItemFingerprint: ttsQueueItemFingerprint(playable),
            settingsFingerprint: ttsResumeFingerprint,
            anchor: {
              kind: 'reflowable_text',
              paragraphId: paragraph.id,
              startOffset,
              endOffset,
              reader: {
                bookId: selectedNovel.id,
                contentRevisionId,
                sectionId: paragraph.chapterId,
                blockId: paragraph.id,
                blockIndex: paragraphIndex,
                offset: startOffset,
              },
            },
          });
          if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
          setTTSListeningPosition(position);
          await readerMutationCommittedRef.current('progress');
        });
      },
      onActivePlayback: (playback) => {
        ttsExecutionController.setActivePlayback(sessionId, playback);
      },
      onError: (message) => {
        if (!ttsExecutionController.finishSession(sessionId, { preserveIndex: true, errorMessage: message })) return;
        showToast(`TTS 오류: ${message}`, 'danger');
      },
    });
    playbackDiagnostics.record('runner-end', {
      completed: result.completed,
      timer: result.stopReason === 'timer',
      error: Boolean(result.errorMessage),
    });
    if (!chapter || !ttsExecutionController.isSessionCurrent(sessionId, false)) return;
    if (result.stopReason === 'timer') {
      ttsExecutionController.finishSession(sessionId);
      showToast('수면 타이머에 따라 재생을 마쳤습니다.', 'info');
      return;
    }
    if (!result.completed) {
      if (result.errorMessage) {
        ttsExecutionController.finishSession(sessionId, { preserveIndex: true, errorMessage: result.errorMessage });
        showToast(result.errorMessage, 'warning');
      }
      return;
    }
    const stopAtChapterEnd = ttsExecutionController.shouldStopAtChapterEnd();
    let preparedNext: PreparedTTSChapter | undefined;
    if (!stopAtChapterEnd && ttsPlaybackSettings.chapterEndBehavior === 'continue') {
      try {
        preparedNext = await tracePlaybackWait('chapter', prepareNext);
      } catch (error) {
        if (ttsExecutionController.isSessionCurrent(sessionId)) {
          ttsExecutionController.finishSession(sessionId, { preserveIndex: true });
          showToast(error instanceof Error ? error.message : '다음 화를 준비하지 못했습니다.', 'warning');
        }
        return;
      }
      if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
    }
    if (stopAtChapterEnd || ttsPlaybackSettings.chapterEndBehavior === 'stop' || !preparedNext) {
      ttsExecutionController.finishSession(sessionId);
      clearTTSPlaybackResume(chapter.novelId);
      void clearListeningPosition(chapter.novelId).then(() => readerMutationCommittedRef.current('progress'));
      setTTSListeningPosition(undefined);
      setTTSResumeRecord(undefined);
      if (!preparedNext && ttsPlaybackSettings.chapterEndBehavior === 'continue') {
        showToast('마지막 화 재생을 마쳤습니다.', 'info');
      }
      return;
    }
    const continueAfterPause = await waitForPlaybackDelay({
      durationMs: ttsPlaybackSettings.chapterPauseMs,
      shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
      waitForResume: () => ttsExecutionController.waitForResume(sessionId),
      signal: sessionSignal,
    });
    if (!continueAfterPause || !ttsExecutionController.isSessionCurrent(sessionId, false)) return;
    playbackDiagnostics.record('chapter-open');
    ttsExecutionController.finishSession(sessionId, { preserveSleepTimer: true });
    await openChapterForPlayback(bookPlaybackCoordinator, bookWorkspace, preparedNext, {
      listeningMode,
      startIndex: 0,
      preserveTTS: true,
    });
  };

  const speakAt = async (
    index: number,
    sessionId: number,
    fingerprint?: string,
    regeneration?: { prepared(): void },
  ) => {
    try {
      await runTTSAt(index, sessionId, fingerprint, regeneration);
    } catch (error) {
      if (!ttsExecutionController.isSessionCurrent(sessionId)) return;
      const message = error instanceof Error ? error.message : '낭독을 준비하지 못했습니다. 다시 재생해 주세요.';
      bookPlaybackCoordinator.cancel();
      ttsExecutionController.finishSession(sessionId, { preserveIndex: true, errorMessage: message });
      showToast(message, 'warning');
    }
  };

  const canStartNarration = async (isCurrent: () => boolean) => {
    // Saved and server audio do not need the device's speech service.
    if (plainMode && selectedTTSPlaybackReady) return true;
    try {
      const status = await refreshTTSState();
      if (!isCurrent() || !status) return false;
      if (status.canSpeak || selectedTTSPlaybackReady) return true;
      showToast(status.message, 'warning');
    } catch {
      if (!isCurrent()) return false;
      if (selectedTTSPlaybackReady) return true;
      showToast('기기 목소리를 확인하지 못했어요. 다시 시도해 주세요.', 'warning');
    }
    return false;
  };

  const startTTS = async (
    requestedIndex?: number,
    options: {
      preserveSleepTimer?: boolean;
      revealPanel?: boolean;
      queueItemFingerprint?: string;
      regeneration?: { prepared(): void; isCurrent(): boolean };
    } = {},
  ) => {
    const isCurrent = ttsExecutionController.requestStart();
    if (!options.regeneration) {
      retryAudioToken.current = undefined;
      setRetryAudioBusy(false);
    }
    const chapter = currentChapter;
    if (!chapter?.paragraphCount) return;
    if (bookWorkspace.getSnapshot().readerArtifactsStatus && !plainMode) {
      setAddonOpen(true);
      setAddonTab('tts');
      return;
    }
    if (!spokenFilters.ready) {
      showToast(
        spokenFilters.error ?? '낭독 필터를 불러오는 중이에요. 잠시 후 재생해 주세요.',
        spokenFilters.error ? 'warning' : 'info',
      );
      return;
    }
    plainTTS.stopPreview();
    stopProviderSamples();
    if (plainServerSelected && !plainTTS.ready && !audiobookPort) {
      showToast('서버 목소리를 준비하지 못했습니다. 목소리 목록을 새로고침하거나 기기 목소리를 선택하세요.', 'warning');
      return;
    }
    if (options.revealPanel) {
      setAddonOpen(true);
      setAddonTab('tts');
    }
    if (!(await canStartNarration(isCurrent)) || !isCurrent()) return;
    if (options.regeneration && !options.regeneration.isCurrent()) return;
    const requestedStart = requestedIndex ?? ttsIndex ?? readerScreenHandle.getLocation()?.ttsIndex ?? 0;
    const startIndex =
      plainServerSelected && !activePrepared && !options.regeneration
        ? plainTTS.reusableStart(requestedStart)
        : requestedStart;
    const sessionId = ttsExecutionController.beginSession(chapter.novelId, chapter.id, startIndex, {
      preserveSleepTimer: options.preserveSleepTimer,
    });
    if (sessionId === undefined) return;
    setReaderMode('listen');
    await speakAt(startIndex, sessionId, options.queueItemFingerprint, options.regeneration);
  };

  const retryPlainAudio = () => {
    const target = plainTTS.retryTarget();
    // hostedBusy includes playing/paused audio; only preparation blocks regeneration.
    if (
      !plainServerSelected ||
      ((!plainTTS.ready || plainTTS.cacheOnly) && !preparedPlanRef.current) ||
      !target ||
      ttsIndex === undefined ||
      retryAudioToken.current ||
      ttsExecutionController.playbackWaiting
    )
      return;
    const token = {};
    retryAudioToken.current = token;
    setRetryAudioBusy(true);
    const prepared = () => {
      if (retryAudioToken.current !== token) return;
      retryAudioToken.current = undefined;
      setRetryAudioBusy(false);
    };
    bookPlaybackCoordinator.cancel();
    ttsExecutionController.stopAll({ preserveSleepTimer: true });
    void startTTS(target.index, {
      preserveSleepTimer: true,
      queueItemFingerprint: target.fingerprint,
      regeneration: { prepared, isCurrent: () => retryAudioToken.current === token },
    })
      .catch((error: unknown) => {
        if (retryAudioToken.current === token)
          showToast(error instanceof Error ? error.message : '음성을 다시 만들지 못했습니다.', 'warning');
      })
      .finally(prepared);
  };

  const { prepare: prepareFixedDocumentTTS } = useFixedDocumentTTSPreparation({
    owner: ttsSessionOwner,
    ready: selectedNovel?.format === 'pdf' && view === 'document' && Boolean(currentChapter) && hostedTTSPlaybackReady,
    chapterId: ttsControllerChapterId,
    plan: selectedNovel?.activeContentRevisionId
      ? {
          novel: selectedNovel,
          repository: fixedDocumentTextRepository,
          speech: { rules: spokenTextRules, rate: ttsPlaybackSettings.rate },
          voices: {
            chapters,
            voiceProfiles: hostedVoiceProfiles,
            contentRevision: selectedNovel.activeContentRevisionId,
            providerOptionsByProvider: savedTTSSettings?.providerOptionsByProvider,
            modelByProvider: savedTTSSettings?.modelByProvider,
            pronunciationRevisionId: voiceProductController.state?.pronunciationProfile.revisionId,
            pronunciationFingerprint: voiceProductController.state?.pronunciationProfile.revisionId,
            capability: selectedHostedTTSCapability,
            voiceEntryFingerprintByVoiceId: selectedVoiceEntryFingerprintByVoiceId,
          },
        }
      : undefined,
    backend: desktopProviderMode
      ? { native: true, gateway: ttsCacheGateway }
      : {
          native: false,
          transport: providerApiClient ? { client: providerApiClient, cache: hostedTTSOfflineCache } : undefined,
        },
    policy: offlineTTSRecoveryPolicy,
    execution: ttsExecutionController,
    prepareHosted: (bookId, chapterIds, current) =>
      runConnectedProviderPreflight({
        syncBeforeJob: syncPendingProviderMetadata,
        targetStillActive: current,
        ensureAttached: () => ensureConnectedProviderServerBookAttached(bookId, chapterIds),
      }),
    refreshDownloads: refreshOfflineTTSDownloadJob,
    notify: showToast,
  });

  const startFixedDocumentTTS = async (
    requestedPageIndex: number,
    requestedBlockId?: string,
    requestedStartOffset?: number,
  ) => {
    if (!selectedNovel || view !== 'document' || !currentChapter || !selectedNovel.activeContentRevisionId) return;
    stopProviderSamples();
    const status = await refreshTTSState();
    if (!status?.canSpeak && !hostedTTSPlaybackReady) {
      showToast(status?.message ?? '사용 가능한 TTS 음성이 없습니다.', 'warning');
      return;
    }
    const fixedVoiceProfile = hostedTTSPlaybackReady
      ? hostedVoiceProfiles.find((profile) => profile.role === 'narrator' && !profile.characterId)
      : activeSystemVoiceProfiles.find((profile) => profile.role === 'narrator' && !profile.characterId);
    const revisions = await fixedDocumentTextRepository.listReadyRevisions(selectedNovel.id);
    const selectedRevisions = revisions.filter((revision) => revision.pageIndex >= requestedPageIndex);
    const loadedRevisionBlocks = await Promise.all(
      selectedRevisions.map(async (revision) => ({
        revision,
        blocks: await fixedDocumentTextRepository.getBlocks(revision.id),
      })),
    );
    const { sources: revisionBlocks, skippedOcr } = selectFixedDocumentTtsSources(loadedRevisionBlocks);
    if (skippedOcr.length > 0) {
      showToast(
        `OCR 신뢰도가 낮은 ${skippedOcr.length}페이지는 TTS에서 건너뜁니다. 해당 페이지를 다시 OCR해 주세요.`,
        'warning',
      );
    }
    const blocks = revisionBlocks.flatMap((entry) => entry.blocks);
    const revisionById = new Map(revisionBlocks.map((entry) => [entry.revision.id, entry]));
    const queue = buildFixedDocumentTtsQueue({
      blocks,
      language: selectedNovel.language,
      rules: spokenTextRules,
      rate: ttsPlaybackSettings.rate,
      voiceProfile: fixedVoiceProfile,
    });
    const requestedIndex = requestedBlockId
      ? queue.findIndex((item) => {
          if (item.block.id !== requestedBlockId) return false;
          if (requestedStartOffset === undefined) return true;
          const range = fixedDocumentTtsSourceRange(item.playable, item.block);
          return requestedStartOffset >= range.startOffset && requestedStartOffset < range.endOffset;
        })
      : queue.findIndex((item) => item.block.pageIndex >= requestedPageIndex);
    if (requestedBlockId && requestedIndex < 0) {
      const requestedSource = loadedRevisionBlocks.find((source) =>
        source.blocks.some((block) => block.id === requestedBlockId),
      );
      const rejectedForOcrQuality = skippedOcr.some((source) => source.revisionId === requestedSource?.revision.id);
      showToast(
        rejectedForOcrQuality
          ? '선택한 OCR 텍스트의 신뢰도가 낮습니다. 해당 페이지를 다시 OCR한 뒤 재생해 주세요.'
          : '선택한 위치에서 재생할 문장을 찾지 못했습니다. TTS 건너뛰기 규칙을 확인해 주세요.',
        'warning',
      );
      return;
    }
    const startIndex = Math.max(0, requestedIndex);
    if (!queue[startIndex]) {
      showToast(
        '이 페이지부터 재생할 준비된 PDF 텍스트가 없습니다. 텍스트 준비 또는 OCR을 먼저 실행하세요.',
        'warning',
      );
      return;
    }
    const sortedDocumentChapters = [...chapters].sort((left, right) => left.index - right.index);
    const sessionTarget = `fixed_document_${selectedNovel.id}`;
    const hostedFixedDocumentMode = !desktopProviderMode && hostedTTSPlaybackReady && Boolean(providerApiClient);
    let hostedFixedDocumentReady = hostedFixedDocumentMode;
    if (hostedFixedDocumentMode && !ttsPlaybackSettings.offlineOnly) {
      const chapterIds = [
        ...new Set(
          queue.slice(startIndex).map((item) => sortedDocumentChapters[item.block.pageIndex]?.id ?? currentChapter.id),
        ),
      ];
      hostedFixedDocumentReady = await runConnectedProviderPreflight({
        syncBeforeJob: syncPendingProviderMetadata,
        targetStillActive: () => connectedProviderTargetStillActive(selectedNovel.id, currentChapter.id),
        ensureAttached: () => ensureConnectedProviderServerBookAttached(selectedNovel.id, chapterIds),
      });
    }
    const sessionId = ttsExecutionController.beginSession(selectedNovel.id, sessionTarget, startIndex);
    if (sessionId === undefined) return;
    const signal = ttsExecutionController.sessionSignal(sessionId);
    if (!signal) return;
    const uploadedTextRevisions = new Set<string>();
    try {
      for (let index = startIndex; index < queue.length; index += 1) {
        if (!ttsExecutionController.isSessionCurrent(sessionId) || signal.aborted) return;
        if (!(await ttsExecutionController.waitForResume(sessionId))) return;
        const { block, playable } = queue[index];
        const chapter = sortedDocumentChapters[block.pageIndex] ?? currentChapter;
        const sourceRange = fixedDocumentTtsSourceRange(playable, block);
        const sourceQuads = fixedDocumentTtsRangeQuads(block, sourceRange.startOffset, sourceRange.endOffset);
        const paragraph = fixedDocumentTtsParagraph(block, selectedNovel.id, chapter.id);
        const sourceSegment = fixedDocumentTtsSegment(block, selectedNovel.id, chapter.id, sourceRange);
        ttsExecutionController.setParagraph(sessionId, index);
        ttsExecutionController.setActivePlayback(sessionId, {
          paragraphId: block.id,
          speakerLabel: '내레이터',
          segmentIds: [block.id],
          ranges: [{ start: sourceRange.startOffset, end: sourceRange.endOffset }],
        });
        const position = await saveListeningPosition({
          bookId: selectedNovel.id,
          chapterId: chapter.id,
          contentRevisionId: selectedNovel.activeContentRevisionId,
          queueItemFingerprint: ttsQueueItemFingerprint(playable),
          settingsFingerprint: ttsResumeFingerprint,
          anchor: {
            kind: 'fixed_text',
            bookId: selectedNovel.id,
            pageIndex: block.pageIndex,
            textRevisionId: block.revisionId,
            blockId: block.id,
            startOffset: sourceRange.startOffset,
            endOffset: sourceRange.endOffset,
            quads: sourceQuads,
          },
        });
        setTTSListeningPosition(position);
        await readerMutationCommittedRef.current('progress');
        ttsExecutionController.setItemActive(sessionId, true);
        try {
          let providerPlayed = false;
          if (desktopProviderMode && hostedTTSPlaybackReady) {
            providerPlayed = await playDesktopTtsSegment(playable, paragraph, sessionId, [sourceSegment]);
          } else if (hostedFixedDocumentMode && (ttsPlaybackSettings.offlineOnly || hostedFixedDocumentReady)) {
            if (!ttsPlaybackSettings.offlineOnly && !uploadedTextRevisions.has(block.revisionId)) {
              const source = revisionById.get(block.revisionId);
              if (!source) {
                hostedFixedDocumentReady = false;
              } else {
                try {
                  await providerApiClient!.saveDocumentTextPage(
                    selectedNovel.id,
                    source.revision,
                    source.blocks,
                    signal,
                  );
                  uploadedTextRevisions.add(block.revisionId);
                } catch (error) {
                  hostedFixedDocumentReady = false;
                  showToast(
                    `PDF 텍스트를 서버에 준비하지 못해 시스템 TTS로 전환합니다: ${
                      error instanceof Error ? error.message : String(error)
                    }`,
                    'warning',
                  );
                }
              }
            }
            if (ttsPlaybackSettings.offlineOnly || hostedFixedDocumentReady) {
              providerPlayed = await playHostedTtsSegment(playable, paragraph, sessionId, [sourceSegment], {
                skipConnectedPreflight: true,
              });
            }
          }
          if (!providerPlayed) {
            await new Promise<void>((resolve, reject) => {
              let settled = false;
              const finish = (error?: string) => {
                if (settled) return;
                settled = true;
                signal.removeEventListener('abort', cancelled);
                if (error) reject(new Error(error));
                else resolve();
              };
              const cancelled = () => finish();
              signal.addEventListener('abort', cancelled, { once: true });
              void systemTTS
                .speak({
                  text: playable.text,
                  rate: playable.rate,
                  pitch: ttsPlaybackSettings.pitch,
                  volume: ttsPlaybackSettings.volume,
                  voiceURI: playable.voiceURI ?? settings.ttsVoiceURI,
                  mediaMetadata: {
                    title: `${chapter.title} · ${block.pageIndex + 1}페이지`,
                    album: selectedNovel.title,
                    artist: selectedNovel.author,
                  },
                  playbackAnchor: {
                    kind: 'fixed_text',
                    bookId: selectedNovel.id,
                    chapterId: chapter.id,
                    pageIndex: block.pageIndex,
                    textRevisionId: block.revisionId,
                    blockId: block.id,
                    startOffset: sourceRange.startOffset,
                    endOffset: sourceRange.endOffset,
                    queueItemFingerprint: ttsQueueItemFingerprint(playable),
                  },
                  onEnd: () => finish(),
                  onError: (message) => finish(message),
                })
                .catch((error) => finish(error instanceof Error ? error.message : 'PDF TTS 재생 오류'));
            });
          }
        } finally {
          ttsExecutionController.setItemActive(sessionId, false);
        }
        if (ttsExecutionController.shouldStopAfterItem()) {
          ttsExecutionController.finishSession(sessionId);
          return;
        }
        if (
          !(await waitForPlaybackDelay({
            durationMs: ttsPlaybackSettings.sentencePauseMs,
            shouldContinue: () => ttsExecutionController.isSessionCurrent(sessionId),
            waitForResume: () => ttsExecutionController.waitForResume(sessionId),
            signal,
          }))
        ) {
          return;
        }
      }
      if (ttsExecutionController.finishSession(sessionId)) showToast('준비된 PDF 텍스트 재생을 마쳤습니다.', 'info');
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : 'PDF TTS를 재생하지 못했습니다.';
      ttsExecutionController.finishSession(sessionId, { preserveIndex: true, errorMessage: message });
      showToast(message, 'danger');
    }
  };

  const jumpTTS = async (direction: -1 | 1) => {
    if (view === 'document' && selectedNovel && activeTTSPlayback) {
      const revisions = await fixedDocumentTextRepository.listReadyRevisions(selectedNovel.id);
      const loadedRevisionBlocks = await Promise.all(
        revisions.map(async (revision) => ({
          revision,
          blocks: await fixedDocumentTextRepository.getBlocks(revision.id),
        })),
      );
      const { sources } = selectFixedDocumentTtsSources(loadedRevisionBlocks);
      const blocks = sources.flatMap((source) => source.blocks);
      const queue = buildFixedDocumentTtsQueue({
        blocks,
        language: selectedNovel.language,
        rules: spokenTextRules,
        rate: ttsPlaybackSettings.rate,
      });
      const currentRange = activeTTSPlayback.ranges[0];
      const currentIndex = queue.findIndex((item) => {
        if (item.block.id !== activeTTSPlayback.paragraphId) return false;
        const range = fixedDocumentTtsSourceRange(item.playable, item.block);
        return !currentRange || (range.startOffset === currentRange.start && range.endOffset === currentRange.end);
      });
      const target = queue[clamp(currentIndex + direction, 0, Math.max(0, queue.length - 1))];
      if (target) {
        const range = fixedDocumentTtsSourceRange(target.playable, target.block);
        await startFixedDocumentTTS(target.block.pageIndex, target.block.id, range.startOffset);
      }
      return;
    }
    const chapter = currentChapter;
    const paragraphCount = chapter?.paragraphCount ?? 0;
    if (!paragraphCount) return;
    plainTTS.stopPreview();
    stopProviderSamples();
    const currentIndex = ttsIndex ?? readerScreenHandle.getLocation()?.ttsIndex ?? 0;
    const plan = preparedPlanRef.current;
    const requestedNextIndex = plainServerSelected
      ? plan?.owner === ttsSessionOwner && plan.plan.chapterId === chapter?.id
        ? preparedNarrationJump(plan.plan, currentIndex, direction)
        : plainTTS.jumpIndex(currentIndex, direction)
      : currentIndex + direction;
    // At the final prepared batch, clamping to its last paragraph would synthesize a new tail batch.
    if (plainServerSelected && direction === 1 && requestedNextIndex >= paragraphCount) return;
    const nextIndex = clamp(requestedNextIndex, 0, paragraphCount - 1);
    const isCurrent = ttsExecutionController.requestStart();
    if (!chapter || !(await canStartNarration(isCurrent)) || !isCurrent()) return;
    const sessionId = ttsExecutionController.beginSession(chapter.novelId, chapter.id, nextIndex, {
      preserveSleepTimer: ttsPlaying,
    });
    if (sessionId === undefined) return;
    setReaderMode('listen');
    await speakAt(nextIndex, sessionId);
  };

  const resumeSavedTTS = async () => {
    if (!selectedNovel || !ttsResumeRecord) return;
    const chapter = chapters.find((item) => item.id === ttsResumeRecord.chapterId);
    if (!chapter) {
      clearTTSPlaybackResume(selectedNovel.id);
      await clearListeningPosition(selectedNovel.id);
      await readerMutationCommittedRef.current('progress');
      setTTSListeningPosition(undefined);
      setTTSResumeRecord(undefined);
      showToast('저장된 TTS 위치가 현재 책에 없어 새로 시작합니다.', 'warning');
      return;
    }
    if (chapter.id === currentChapter?.id) {
      await startTTS(ttsResumeRecord.paragraphIndex, {
        queueItemFingerprint: ttsListeningPosition?.queueItemFingerprint,
      });
      return;
    }
    await openChapterForPlayback(
      bookPlaybackCoordinator,
      bookWorkspace,
      { novel: selectedNovel, chapter },
      {
        listeningMode,
        startIndex: Math.min(ttsResumeRecord.paragraphIndex, Math.max(0, chapter.paragraphCount - 1)),
        queueItemFingerprint: ttsListeningPosition?.queueItemFingerprint,
      },
    );
  };

  const pauseTTS = ttsExecutionController.pause;

  const resumeTTS = ttsExecutionController.resume;

  const stopTTS = () => {
    retryAudioToken.current = undefined;
    setRetryAudioBusy(false);
    plainTTS.stopPreview();
    bookPlaybackCoordinator.cancel();
    ttsExecutionController.stopAll();
    stopProviderSamples();
  };
  const startTTSRef = useRef(startTTS);
  const ttsMediaActionsRef = useRef({ pause: pauseTTS, resume: resumeTTS, stop: stopTTS, jump: jumpTTS });
  startTTSRef.current = startTTS;
  ttsMediaActionsRef.current = { pause: pauseTTS, resume: resumeTTS, stop: stopTTS, jump: jumpTTS };

  useEffect(() => {
    if (!selectedNovel || !currentChapter) return;
    return deferChapterPlayback(bookPlaybackCoordinator, selectedNovel.id, currentChapter.id, (pending) => {
      void startTTSRef.current(pending.startIndex, {
        preserveSleepTimer: true,
        queueItemFingerprint: pending.queueItemFingerprint,
      });
    });
  }, [bookPlaybackCoordinator, currentChapter, selectedNovel, preparedChoice]);

  useEffect(() => {
    if (!selectedNovel || !currentChapter) {
      mediaSession.clear();
      return;
    }
    mediaSession.setMetadata({
      title: currentChapter.title,
      artist: selectedNovel.author,
      album: selectedNovel.title,
    });
    mediaSession.setHandlers({
      play: ttsPaused ? ttsMediaActionsRef.current.resume : () => void startTTSRef.current(),
      pause: ttsMediaActionsRef.current.pause,
      stop: ttsMediaActionsRef.current.stop,
      previous: () => void ttsMediaActionsRef.current.jump(-1),
      next: () => void ttsMediaActionsRef.current.jump(1),
    });
    mediaSession.setPlaybackState(ttsPlaying ? (ttsPaused ? 'paused' : 'playing') : 'none');
  }, [currentChapter, mediaSession, selectedNovel, ttsPaused, ttsPlaying]);
  useEffect(() => () => mediaSession.clear(), [mediaSession]);

  const pluginViewRoute = usePluginViewRoute();
  // A plugin asked for BOAA title search (authorized by the view runtime): leave its sheet and any settings
  // surface that hosted it, then open unified search exactly like a home card.
  usePluginSearchRequests((query) => {
    closePluginView();
    if (settingsOpen) readerSettingsController.closePanel();
    if (view !== 'library') bookWorkspace.setView('library');
    openSearch(query);
  });
  const appBackLayers: readonly AppBackLayer[] = [
    // First open layer is the top one; plugin views open above home and settings.
    { id: 'plugin-view', open: Boolean(pluginViewRoute), dismiss: closePluginView },
    { id: 'import', open: importFeature.isOpen, dismiss: importFeature.close },
    { id: 'external-sources', open: externalSourceFeature.open, dismiss: externalSourceFeature.close },
    {
      id: 'chapter-structure',
      open: chapterStructureFeature.open,
      dismiss: chapterStructureFeature.closePanel,
    },
    { id: 'backup', open: backupFeature.open, dismiss: backupFeature.closePanel },
    { id: 'settings', open: settingsOpen, dismiss: readerSettingsController.closePanel },
    { id: 'sync', open: syncPanelOpen, dismiss: () => setSyncPanelOpen(false) },
    {
      id: 'library-management',
      open: Boolean(libraryManagement.panel),
      dismiss: libraryManagement.closePanel,
    },
    { id: 'reader-addon', open: view === 'reader' && addonOpen, dismiss: () => setAddonOpen(false) },
    {
      id: 'library-selection',
      open: view === 'library' && libraryManagement.selectionMode,
      dismiss: libraryManagement.clearSelection,
    },
    {
      id: 'chapter-title-editor',
      open: view === 'chapters' && bookWorkspaceState.bookTitleEditing,
      dismiss: bookWorkspace.cancelBookTitleEdit,
    },
  ];
  const closeActiveAppLayer = () => Boolean(dismissTopAppBackLayer(appBackLayers));

  useAppBrowserNavigation({
    enabled: usesAppHistory(platformRuntime.kind) && startupSettled,
    workspace: bookWorkspace,
    state: bookWorkspaceState,
    sources: externalSourceFeature,
    discovery,
    shelf: libraryManagement,
    getNovel: (id) => readerRepository.getNovel(id),
    layers: appBackLayers,
    notify: (message) => showToast(message, 'warning'),
  });

  useAndroidAppEvents(platformRuntime, {
    onBack: () => {
      if (dispatchAndroidBackEscape()) return true;
      return handleAppBackNavigation({
        layers: appBackLayers,
        view,
        returnToChapters: () => returnToSourceSeriesDetails(bookWorkspace, externalSourceFeature),
        returnToLibrary: () => bookWorkspace.setView('library'),
      }).handled;
    },
    onLifecycle: (phase) => {
      if (phase === 'background') void readerScreenHandle.flushSession();
    },
  });

  const readerScreenModel = useReaderBasicsScreenModel({
    novel: selectedNovel,
    sourceReading: externalSourceFeature.libraryReader,
    chapter: currentChapter,
    chapters,
    settingsController: readerSettingsController,
    annotationsController,
    localReadingPosition,
    addonOpen,
    addonTab,
    overlays: { syncPanelOpen, importOpen: importFeature.isOpen },
    ttsIndex,
    ttsPlaybackState: ttsPlaying
      ? ttsPaused
        ? 'paused'
        : !ttsExecutionController.itemActive
          ? 'preparing'
          : 'playing'
      : undefined,
    openRequestVersion: readerOpenRequestVersion,
    effectiveSettings: effectiveReaderSettings,
  });

  useLayoutEffect(() => {
    readerScreenHandle.updateDecorations({
      segments,
      characters,
      highlights,
      reviewSegmentIds: correctionReviewSegmentIds,
      correctionTargetId: correctionTarget?.id,
      activePlayback: activeTTSPlayback,
    });
  }, [
    activeTTSPlayback,
    characters,
    correctionReviewSegmentIds,
    correctionTarget?.id,
    highlights,
    readerScreenHandle,
    segments,
  ]);

  readerScreenHandle.setActions({
    openChapter: (chapter, options = {}) =>
      openSourceLibraryChapter(
        chapter,
        externalSourceFeature.libraryReader,
        () => bookWorkspace.openChapter(chapter, { ...options, novel: selectedNovel }),
        undefined,
        options,
      ),
    returnToChapters: () => navigateAppBack(() => returnToSourceSeriesDetails(bookWorkspace, externalSourceFeature)),
    openSettings: () => {
      setSettingsInitialTab('layout');
      readerSettingsController.openPanel();
    },
    openSync: () => setSyncPanelOpen(true),
    toggleAddon: () => setAddonOpen((open) => !open),
    openAddon: (tab: AddonTab) => {
      if (tab === 'tts') {
        openListenPlayer();
        revealChrome();
        return;
      }
      setAddonTab(
        tab === 'info'
          ? extensionRuntime.trustedExtensions.getReaderAddon(READER_INFO_ADDON_ID)
            ? READER_INFO_ADDON_ID
            : 'outline'
          : tab,
      );
      setAddonOpen(true);
      revealChrome();
    },
    closeActiveLayer: closeActiveAppLayer,
    adjustFontSize: (delta: number) =>
      changeReadingProfile({ fontSize: clamp(readingProfile.fontSize + delta, 11, 40) }),
    adjustContentWidth: (delta: number) =>
      changeReadingProfile({ contentWidth: clamp(readingProfile.contentWidth + delta, 420, 1280) }),
    toggleNightTheme: () =>
      changeReadingProfile({
        theme: readingProfile.theme === 'dark' || readingProfile.theme === 'midnight' ? 'light' : 'dark',
      }),
    flushReadingSettings: () => {
      void readerSettingsController.flush();
    },
    retryReadingSettings: readerSettingsController.retrySave,
    updateReadingProfile: changeReadingProfile,
    setReadingBookOverride: setReadingBookOverrideEnabled,
    toggleBookmark: (location: ReaderLocationSnapshot) => toggleBookmark(location),
    addHighlight: (location: ReaderLocationSnapshot, selection?: ReaderSelection) =>
      addHighlight('yellow', location, selection),
    highlightSelection: (
      location: ReaderLocationSnapshot,
      selection: ReaderSelection,
      color: ReaderHighlight['color'] | 'remove',
    ) => addHighlight(color, location, selection),
    openSelectionNote,
    previewSelectionTTS: async (selection, signal) => {
      if (!selection.text.trim() || signal.aborted) return;
      if (ttsUnavailable) {
        showToast('선택 문장을 들으려면 기기의 음성 설정을 확인해 주세요.', 'warning');
        return;
      }
      if (ttsPlaying) {
        if (!window.confirm('현재 낭독을 정지하고 선택한 문장만 기기 목소리로 들을까요?')) return;
        stopTTS();
      } else {
        bookPlaybackCoordinator.cancel();
        ttsExecutionController.requestStart();
      }
      stopProviderSamples();
      await plainTTS.preview({ text: selection.text, signal });
    },
    editSelectionPronunciation: (selection: ReaderSelection) => {
      const text = selection.text.trim();
      if (!text) return;
      setSpokenPreviewRequest((current) => ({ id: (current?.id ?? 0) + 1, text }));
      setAddonTab('tts');
      setAddonOpen(true);
      revealChrome();
    },
    selectCorrectionSegment: (segmentId: string) => {
      const segment = segments.find((candidate) => candidate.id === segmentId);
      if (segment) selectCorrectionSegment(segment);
    },
    startTTS: (paragraphIndex: number) => void startTTS(paragraphIndex),
    toggleTTS: (paragraphIndex: number) => (ttsPlaying ? stopTTS() : void startTTS(paragraphIndex)),
    observeChapter: bookWorkspace.observeReaderChapter,
    chapterRead: bookWorkspace.captureChapterReadCommit(),
    modeChanged: bookWorkspace.setReaderMode,
    locationCommitted: (location, bookProgress, updatedAt) => {
      if (!selectedNovel || !currentChapter) return;
      bookWorkspace.commitLocation({
        novelId: selectedNovel.id,
        chapterId: location.chapterId ?? currentChapter.id,
        visibleListeningChapterId:
          ttsPlaying && effectiveReaderSettings.readingProfile.scrollChapterTransition === 'continuous'
            ? readerScreenHandle.getLocation()?.chapterId
            : undefined,
        location,
        bookProgress,
        updatedAt,
      });
    },
    locationPersistenceFailed: bookWorkspace.locationPersistenceFailed,
    sessionTimeCommitted: bookWorkspace.commitSessionTime,
    sessionTimePersistenceFailed: () => undefined,
    sessionDisplayChanged: bookWorkspace.setReaderSessionDisplaySeconds,
    notify: showToast,
  });

  const aiWorkflowPanelData: AIWorkflowPanelData = {
    stageLabel: activeBookAIWorkflow ? bookAIWorkflowStageLabel(activeBookAIWorkflow.stage) : '계획 대기',
    graphBundleCount: activeBookAIWorkflowPlan?.bundleWindows.length ?? activeBookAIWorkflowProgress.totalBundleWindows,
    labelingWindowCount:
      activeBookAIWorkflowPlan?.labelingWindows.length ?? activeBookAIWorkflowProgress.totalLabelingWindows,
    succeededJobCount: activeBookAIWorkflowProgress.childSucceeded,
    pendingJobCount: activeBookAIWorkflowProgress.childPending,
    failedJobCount: activeBookAIWorkflowProgress.childFailed,
    labelingBudget: activeBookAIWorkflowPlan?.labelingBudget
      ? {
          targetCharacters: activeBookAIWorkflowPlan.labelingBudget.targetLabelingCharacters,
          contextWindowTokens: activeBookAIWorkflowPlan.labelingBudget.capability.contextWindowTokens,
          reservedOutputTokens: activeBookAIWorkflowPlan.labelingBudget.capability.maxOutputTokens,
          estimated: activeBookAIWorkflowPlan.labelingBudget.capability.tokenCountMode === 'estimated_characters',
        }
      : undefined,
    workflow: activeBookAIWorkflow
      ? {
          status: activeBookAIWorkflow.status,
          stage: activeBookAIWorkflow.stage,
          jobCount: activeBookAIWorkflow.jobs.length,
          modelId: activeBookAIWorkflow.modelId,
          errorMessage: activeBookAIWorkflow.errorMessage,
        }
      : undefined,
    compactSpeaker: bookAIWorkflowCompactSpeakerView(activeBookAIWorkflow),
    labelVoiceReadiness: activeBookAIWorkflowTtsReadiness
      ? {
          ok: activeBookAIWorkflowTtsReadiness.ok === true,
          segmentCount: progressNumber(activeBookAIWorkflowTtsReadinessMetrics, 'segmentCount') ?? 0,
          missingParagraphCount:
            progressNumber(activeBookAIWorkflowTtsReadinessMetrics, 'missingPlannedParagraphCount') ?? 0,
          missingVoiceCount:
            progressNumber(activeBookAIWorkflowTtsReadinessMetrics, 'missingCharacterVoiceProfileCount') ?? 0,
          unknownPercent: Math.round(
            (progressNumber(activeBookAIWorkflowTtsReadinessMetrics, 'unknownSegmentRatio') ?? 0) * 100,
          ),
        }
      : undefined,
    cacheReadiness: activeBookAIWorkflowTtsCacheReadiness
      ? {
          ok: activeBookAIWorkflowTtsCacheReadiness.ok === true,
          cachedSegmentCount: progressNumber(activeBookAIWorkflowTtsCacheReadinessMetrics, 'cachedSegmentCount') ?? 0,
          cacheableSegmentCount:
            progressNumber(activeBookAIWorkflowTtsCacheReadinessMetrics, 'cacheableSegmentCount') ?? 0,
          missingCachedSegmentCount:
            progressNumber(activeBookAIWorkflowTtsCacheReadinessMetrics, 'missingCachedSegmentCount') ?? 0,
          cacheItemCount: progressNumber(activeBookAIWorkflowTtsCacheReadinessMetrics, 'cacheItemCount') ?? 0,
          cachedByteSizeLabel: formatBytes(
            progressNumber(activeBookAIWorkflowTtsCacheReadinessMetrics, 'cachedByteSize') ?? 0,
          ),
        }
      : undefined,
    labelVoiceReady: bookAIWorkflowLabelVoiceReady,
    cacheReady: bookAIWorkflowCacheReady,
    reviewItems: activeBookAIWorkflowReviewItems,
    reviewWorkspace: {
      available: analysisReviewController.available,
      reviews: analysisReviewController.reviews,
      loading: analysisReviewController.loading,
      busyReviewId: analysisReviewController.busyReviewId,
      error: analysisReviewController.error,
    },
    workflowRuntime: bookAITTSPreparationRunner?.runtime,
    error: bookAIWorkflowError,
    retryDisabled: bookAIWorkflowRetryDisabled,
    cancelDisabled: bookAIWorkflowCancelDisabled,
    startDisabled: bookAIWorkflowDisabled || bookAIWorkflowBusy,
    refreshDisabled: !bookAIWorkflowAvailable || !selectedNovel || bookAIWorkflowLoading,
    warmupDisabled: bookAIWorkflowWarmupDisabled,
    cacheRefreshDisabled: bookAIWorkflowCacheRefreshDisabled,
  };
  const aiWorkflowPanelActions: AIAddonPanelActions['workflow'] = {
    retry: retryBookAIWorkflow,
    cancel: cancelBookAIWorkflow,
    start: startBookAIWorkflow,
    refresh: refreshBookAIWorkflowStatus,
    warmupBookCache: () => {
      setAddonTab('tts');
      return warmupHostedTTSCache('book');
    },
    refreshCacheReadiness: refreshBookAIWorkflowTTSCacheReadiness,
    runReviewAction: runBookAIWorkflowReviewAction,
    refreshReviews: analysisReviewController.refresh,
    saveReviewDraft: analysisReviewController.saveDraft,
    approveReview: analysisReviewController.approve,
    rejectReview: analysisReviewController.reject,
  };
  const trustedAnalysisWorkflowHostContext: TrustedAnalysisWorkflowHostContext = {
    target: selectedNovel
      ? {
          bookId: selectedNovel.id,
          contentRevisionId: selectedNovel.activeContentRevisionId,
          chapterId: currentChapter?.id,
        }
      : undefined,
    bookAITTS: {
      enabled: Boolean(bookAITTSPreparationRunner && selectedNovel),
      data: aiWorkflowPanelData,
      actions: aiWorkflowPanelActions,
    },
    characterBundleAnalysis: {
      enabled: !bundleAnalysisDisabled,
      run: () => (desktopProviderMode ? runDesktopBundleAnalysisJob() : runRemoteBundleAnalysisJob()),
    },
  };
  const managedBookWorkflowSurface =
    managedBookWorkflow.active && managedBookWorkflow.active.isEnabled?.(trustedAnalysisWorkflowHostContext) !== false
      ? extensionRuntime.trustedExtensions.renderAnalysisWorkflow(
          managedBookWorkflow.active.descriptor.id,
          trustedAnalysisWorkflowHostContext,
        )
      : undefined;
  const managedBookWorkflowSwitchDisabled =
    bookAIWorkflowLoading || Boolean(activeBookAIWorkflow && !isTerminalBookAIWorkflow(activeBookAIWorkflow));
  const selectBookAIWorkflow = (workflowId: ExtensionContributionId) => {
    if (!selectedNovel) return;
    if (managedBookWorkflowSwitchDisabled) {
      showToast('진행 중인 AI 분석을 취소하거나 완료한 뒤 분석 방식을 변경해 주세요.', 'warning');
      return;
    }
    updateSettings((previous) => ({
      ...previous,
      aiWorkflows: selectManagedBookWorkflow(previous.aiWorkflows, selectedNovel.id, workflowId),
    }));
  };
  const runTrustedAnalysisWorkflow = async (workflowId: ExtensionContributionId): Promise<void> => {
    try {
      await extensionRuntime.trustedExtensions.executeAnalysisWorkflow(workflowId, trustedAnalysisWorkflowHostContext);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(`AI workflow를 실행하지 못했습니다: ${message}`, 'danger');
    }
  };
  const aiReaderAddonSurface = (
    <Suspense fallback={<div className="panel-body" aria-busy="true" />}>
      <AIAddonPanel
        data={{
          workflow: aiWorkflowPanelData,
          analysis: {
            showDeveloperTools: SHOW_DEVELOPER_AI_TOOLS,
            desktopProviderMode,
            desktopAnalysisDisabled,
            remoteAnalysisDisabled,
            labelRepairDisabled,
            graphMergeDisabled,
            segmentCount: segments.length,
            bundleStatusLabel: lastBundleAnalysisSummary.discoveredGraph
              ? `후보 ${lastBundleAnalysisSummary.discoveredCharacterCount ?? 0}명 · 관계 ${lastBundleAnalysisSummary.discoveredRelationCount ?? 0}개`
              : `현재 화부터 ${bundleAnalysisChapters.length}화`,
            providerStatusLabel: remoteAnalysisRunning
              ? `${remoteAnalysisJob?.stage ?? remoteAnalysisJob?.status ?? 'queued'}`
              : llmProviderBlocked && selectedLLMProvider
                ? providerReadinessLabel(selectedLLMProvider)
                : providerSettingsMode
                  ? selectedLLMLabel
                  : SHOW_DEVELOPER_AI_TOOLS
                    ? 'Mock only'
                    : 'provider 미연결',
            remoteJob: remoteAnalysisJob,
            providers: llmProviders,
            providerDraft: llmDraft,
            workflows: trustedAnalysisWorkflows
              .filter((workflow) => (workflow.descriptor.kind ?? 'action') === 'action')
              .map((workflow) => ({
                ...workflow.descriptor,
                disabled: workflow.isEnabled?.(trustedAnalysisWorkflowHostContext) === false,
              })),
          },
          graphReview:
            graphReview || graphKnowledgeData
              ? {
                  includedCharacterCount: graphReview?.reviewedGraph.characters.length ?? characters.length,
                  candidateCount: graphReview?.candidates.length ?? 0,
                  newCandidateCount: graphReview?.newCandidateCount ?? 0,
                  duplicateCandidateCount: graphReview?.duplicateCandidateCount ?? 0,
                  lowConfidenceCount: graphReview?.lowConfidenceCount ?? 0,
                  relationCount: graphReview?.reviewedGraph.relations.length ?? 0,
                  invalidRelationCount: graphReview?.invalidRelationCount ?? 0,
                  parseError: graphReview?.parseError,
                  candidates: graphReviewCandidates.map((candidate) => ({
                    id: candidate.character.id,
                    name: candidate.character.canonicalName,
                    confidence: candidate.character.confidence,
                    detailLabel: graphCandidateDetailLabel(candidate),
                    excluded: candidate.excluded,
                  })),
                  knowledge: graphKnowledgeData,
                }
              : undefined,
          correction: {
            segmentCount: segments.length,
            reviewItems: correctionReviewItems.map((item) => ({
              segment: item.segment,
              speakerLabel: speakerLabel(item.segment, characters),
              reasons: item.reasons,
              snippet: segmentSnippet(item.segment),
            })),
            readerMode,
            characters,
            target: correctionTarget,
            targetSnippet: correctionTarget ? segmentSnippet(correctionTarget) : undefined,
            speakerDraft: correctionSpeakerDraft,
            speakerOptions: correctionSpeakerOptions,
            candidateSpeakerOptions:
              correctionTarget?.candidateSpeakers.map((speakerId) => ({
                id: speakerId,
                label: speakerIdLabel(speakerId, characters),
              })) ?? [],
            emotionDraft: correctionEmotionDraft,
            emotionOptions: correctionEmotionOptions,
            scope: correctionScope,
          },
        }}
        actions={{
          workflow: aiWorkflowPanelActions,
          analysis: {
            runMock: runMockAnalysis,
            runDesktop: runDesktopAnalysisJob,
            runRemote: runRemoteAnalysisJob,
            repairLabels: () => (desktopProviderMode ? runDesktopLabelRepairJob() : runRemoteLabelRepairJob()),
            runWorkflow: runTrustedAnalysisWorkflow,
            mergeGraph: () => (desktopProviderMode ? runDesktopGraphMergeJob() : runRemoteGraphMergeJob()),
          },
          graphReview: {
            toggleCandidate: toggleGraphReviewCandidate,
            confirmFact: (factId) => graphKnowledgeController.decideFact(factId, 'active'),
            rejectFact: (factId) => graphKnowledgeController.decideFact(factId, 'rejected'),
            mergeCandidate: graphKnowledgeController.mergeCandidate,
            splitFact: graphKnowledgeController.splitFact,
          },
          correction: {
            selectSegment: (segment) => {
              selectCorrectionSegment(segment);
              return scrollToParagraph(segment.paragraphId);
            },
            setReaderMode,
            setSpeakerDraft: setCorrectionSpeakerDraft,
            setEmotionDraft: setCorrectionEmotionDraft,
            setScope: setCorrectionScope,
            apply: applyCorrectionDraft,
            close: () => setCorrectionTarget(undefined),
          },
        }}
        managedWorkflow={{
          active: managedBookWorkflow.active?.descriptor,
          options: managedBookWorkflow.available.map(({ descriptor }) => descriptor),
          surface: managedBookWorkflowSurface,
          usedFallback: managedBookWorkflow.usedFallback,
          switchDisabled: managedBookWorkflowSwitchDisabled,
          switchDisabledReason: managedBookWorkflowSwitchDisabled
            ? '진행 중인 분석을 취소하거나 완료한 뒤 변경할 수 있습니다.'
            : undefined,
          select: selectBookAIWorkflow,
        }}
        controller={{ providerSettings: providerSettingsPanelController }}
      />
    </Suspense>
  );
  const artifactStatus = bookWorkspaceState.readerArtifactsStatus;
  const artifactNotice = artifactStatus && (
    <div className="panel-body" role="status">
      {artifactStatus === 'loading' ? (
        '화자와 목소리 정보를 불러오는 중이에요.'
      ) : (
        <>
          화자와 목소리 정보를 불러오지 못했어요.
          <button type="button" className="un-btn is-ghost" onClick={bookWorkspace.retryReaderArtifacts}>
            다시 시도
          </button>
        </>
      )}
    </div>
  );
  const trustedReaderAddonHostContext: TrustedReaderAddonHostContext | undefined =
    selectedNovel && currentChapter
      ? {
          readerInfo: {
            novel: selectedNovel,
            chapter: currentChapter,
            projection: bookWorkspaceProjection,
            annotationCount: bookmarks.length + highlights.length + notes.length,
            syncLabel,
            returnToChapters: () =>
              navigateAppBack(() => returnToSourceSeriesDetails(bookWorkspace, externalSourceFeature)),
            openSettings: openReaderSettings,
            openSync: () => setSyncPanelOpen(true),
          },
          aiPanel: artifactNotice || aiReaderAddonSurface,
        }
      : undefined;

  const ProductLibraryNotice = product?.LibraryNotice;
  const ProductLifecycle = product?.Lifecycle;
  const productWorkBusy =
    importBusy ||
    backupFeature.busy ||
    libraryFolderFeature.busy ||
    externalSourceFeature.busy ||
    cloudVault.activity === 'syncing' ||
    cloudVault.activity === 'connecting' ||
    cloudVault.activity === 'disconnecting';
  const renderSyncPanel = (embedded: boolean) => (
    <SyncPanel
      embedded={embedded}
      data={{
        cloudVault,
        mode: readerRuntime.mode,
        apiBaseUrl: readerRuntime.apiBaseUrl,
        syncState,
        syncOutbox: syncOutboxDetails.items,
        outboxDetailsTruncated: syncOutboxDetails.truncated,
        outboxDetailsLoading: syncOutboxDetails.loading,
        outboxDetailsError: syncOutboxDetails.error,
        syncFlushing,
        syncServiceConnected: Boolean(syncService),
        remoteReadingPosition,
        remoteReadingPositionChapterTitle: remoteReadingPositionChapter?.title,
        serverAttachAvailable: serverAttach.available,
        serverAttachBusy,
        serverAttachProgress,
        serverAttachPercent,
        importBusy,
        selectedNovel,
        syncApiBaseUrlDraft,
        syncConnectionTest,
        apiAuthTokenDraft,
        apiAuthTokenConfigured,
        apiAuthTokenStorage: apiAuthTokenUsesNativeSecureStore() ? 'native_secure_store' : 'browser_storage',
        mergeSelections: syncMergeSelections.selections,
      }}
      actions={{
        close: () => setSyncPanelOpen(false),
        loadCompleteOutbox: syncOutboxDetails.loadComplete,
        retry: retrySyncNow,
        acceptRemoteState: acceptRemoteSyncState,
        goToRemoteReadingPosition,
        uploadSelectedNovelToServer: serverAttach.upload,
        cancelServerAttach: serverAttach.cancel,
        setSyncApiBaseUrlDraft: (value) => {
          setSyncApiBaseUrlDraft(value);
          setSyncConnectionTest({ status: 'idle' });
        },
        testSyncConnection,
        saveSyncApiBaseUrl,
        setApiAuthTokenDraft,
        saveApiAuthToken,
        discardOutboxItem: discardSyncOutboxItem,
        discardOutboxGroup: discardSyncOutboxGroup,
        setMergeSelection: syncMergeSelections.setSelection,
        clearMergeSelection: syncMergeSelections.clearGroup,
        loadRemoteSnapshot: syncApiClient ? loadSyncRemoteSnapshot : undefined,
        applySelectedLocalFields: applyAiTtsSelectedLocalFields,
        applyRemoteSnapshot: applyAiTtsRemoteSnapshotGroup,
      }}
    />
  );
  return (
    <div className={uiNextAppClass(view)} style={styleVars}>
      <LibrarySourceFilesHost controller={librarySourceFiles} />
      {ProductLifecycle && <ProductLifecycle busy={productWorkBusy} reading={view === 'reader'} />}
      <BookWorkspaceScreens
        homeSettings={{ settings, updateSettings }}
        textReader={{
          settings: effectiveReaderSettings,
          settingsOpen: readerSettingsController.open,
          actions: {
            openSettings: readerScreenHandle.getActions().openSettings,
            flushReadingSettings: readerScreenHandle.getActions().flushReadingSettings,
            retryReadingSettings: readerScreenHandle.getActions().retryReadingSettings,
            adjustFontSize: readerScreenHandle.getActions().adjustFontSize,
            adjustContentWidth: readerScreenHandle.getActions().adjustContentWidth,
            toggleNightTheme: readerScreenHandle.getActions().toggleNightTheme,
            updateReadingProfile: changeReadingProfile,
            setReadingBookOverride: () => showToast('작품별 설정은 서재에 저장한 작품에서 사용할 수 있습니다.', 'info'),
            closeActiveLayer: closeActiveAppLayer,
            notify: showToast,
          },
        }}
        libraryNotice={
          ProductLibraryNotice && (
            <ProductLibraryNotice
              bookCount={novels.filter((novel) => !novel.deletedAt).length}
              busy={productWorkBusy}
              openBackup={backupFeature.openPanel}
              openStorage={() => setSyncPanelOpen(true)}
            />
          )
        }
        controller={bookWorkspace}
        state={bookWorkspaceState}
        projection={bookWorkspaceProjection}
        libraryDrop={{ ...importFeature.libraryDrop, importBusy }}
        importTasks={[...importFeature.tasks, ...externalSourceFeature.tasks]}
        dismissImportTask={(taskId) => {
          importFeature.dismissTask(taskId);
          externalSourceFeature.dismissTask(taskId);
        }}
        bootstrap={{
          ...bootstrapState,
          status: bootstrapState.status === 'ready' && !startupSettled ? 'loading' : bootstrapState.status,
          retry: retryAppBootstrap,
        }}
        sync={{ label: syncLabel, tone: syncTone }}
        annotationTotals={{ bookmarks: bookmarks.length, highlights: highlights.length, notes: notes.length }}
        openSync={() => setSyncPanelOpen(true)}
        openSettings={openReaderSettings}
        openBackup={backupFeature.openPanel}
        openImport={importFeature.open}
        openChapterAppend={importFeature.openChapterAppend}
        openLibraryFolders={libraryFolderFeature.show}
        discovery={discovery}
        externalSources={externalSourceFeature}
        openExternalSourceSettings={openExternalSourceSettings}
        addSample={addSample}
        exportSource={librarySourceFiles.exportSource}
        reselectSource={librarySourceFiles.reselectSource}
        reconstructSource={librarySourceFiles.reconstructSource}
        openChapterStructure={chapterStructureFeature.openPanel}
        libraryManagement={libraryManagement}
        bookEnrichment={bookEnrichment}
      />

      {view === 'reader' && selectedNovel && currentChapter && readerScreenModel && (
        <ReaderFeatureHost
          model={readerScreenModel}
          screenHandle={readerScreenHandle}
          repository={readerRepository}
          setBookmarks={setBookmarks}
          setHighlights={setHighlights}
          setNotes={setNotes}
          notify={showToast}
          addonOpen={addonOpen}
          addonTab={addonTab}
          setAddonTab={setAddonTab}
          closeAddon={() => setAddonOpen(false)}
          theme={settings.theme === 'dark' ? 'dark' : 'light'}
          trustedContext={trustedReaderAddonHostContext}
          hiddenTabIds={aiToolsInUse ? undefined : HIDDEN_AI_TABS}
        >
          {addonTab === 'outline' && (
            <Suspense fallback={null}>
              <ReaderOutlinePanel
                {...sourceLibraryOutline(
                  {
                    chapters,
                    filteredChapters: bookWorkspaceProjection.filteredOutlineChapters,
                    currentChapterId: currentChapter.id,
                    readChapter: bookWorkspaceProjection.readChapter,
                    readChapterProgress: bookWorkspaceProjection.readChapterProgress,
                    annotationCounts: chapterAnnotationCounts,
                    query: outlineQuery,
                    setQuery: bookWorkspace.setOutlineQuery,
                    openChapter: async (chapter, restore) => {
                      await bookWorkspace.openChapterFromList(chapter, restore);
                      const opened = bookWorkspace.getSnapshot();
                      // On phones the outline covers the page; wider screens keep the side panel open.
                      if (
                        opened.view === 'reader' &&
                        opened.currentChapter?.id === chapter.id &&
                        window.matchMedia('(max-width: 699px)').matches
                      )
                        setAddonOpen(false);
                    },
                  },
                  readerScreenModel,
                  externalSourceFeature.libraryReader,
                  () => setAddonOpen(false),
                )}
              />
            </Suspense>
          )}

          {addonTab === 'tts' && (
            <Suspense fallback={<div className="panel-body" aria-busy="true" />}>
              <TTSAddonPanel
                key={listenPlayerRequest}
                castArtifactsNotice={artifactNotice}
                status={ttsStatus}
                statusTone={ttsStatusTone}
                selectedVoiceMissing={selectedTTSVoiceMissing}
                unavailable={ttsUnavailable}
                hostedPlaybackReady={hostedTTSPlaybackReady}
                paragraphCount={currentChapter.paragraphCount}
                bookLanguage={selectedNovel?.language}
                paragraphIndex={ttsIndex}
                playing={ttsPlaying}
                paused={ttsPaused}
                speed={ttsPlaybackSettings.rate}
                playbackSettings={ttsPlaybackSettings}
                realtimeCastAvailable={aiToolsInUse}
                openAITools={
                  extensionRuntime.trustedExtensions.getReaderAddon(BOAA_AI_ADDON_ID)
                    ? () => setAddonTab(BOAA_AI_ADDON_ID)
                    : undefined
                }
                preparedVoiceLabel={activePrepared?.label}
                leavePreparedNarration={() => {
                  stopTTS();
                  clearPreparedChoice();
                }}
                sessionTimer={{
                  preset: ttsExecutionController.sleepTimerPreset,
                  remainingSeconds: ttsExecutionController.sleepTimerRemainingSeconds,
                  set: ttsExecutionController.setSleepTimer,
                }}
                plainVoices={plainTTS.catalog}
                plainPreviewBusy={plainTTS.previewBusy}
                previewPlainVoice={async () => {
                  stopProviderSamples();
                  await plainTTS.preview();
                }}
                refreshPlainVoices={plainTTS.refresh}
                ttsConnections={ttsConnections}
                onTTSConnectionsChanged={() => {
                  void plainTTS.refresh();
                }}
                openServerSettings={openServerSettings}
                speakerGeneration={
                  speakerGenerationPort &&
                  speakerEngines &&
                  spokenFilters.ready &&
                  ['txt', 'markdown', 'epub'].includes(selectedNovel.format ?? 'txt')
                    ? {
                        key: JSON.stringify([readerRuntime.session?.epoch, ttsAccountScope, selectedNovel.id]),
                        port: speakerGenerationPort,
                        engines: speakerEngines,
                        voiceLibrary,
                        beforePreview: () => stopTTS(),
                        previewVoice:
                          readerRuntime.mode === 'remote' && providerApiClient && plainTTS.catalog?.revision
                            ? (voiceId, signal) =>
                                providerApiClient.synthesizePlainTTS(
                                  undefined,
                                  { voiceId, modelRevision: plainTTS.catalog!.revision!, rate: 1 },
                                  signal,
                                )
                            : undefined,
                        chapters: [...chapters]
                          .sort((a, b) => a.index - b.index)
                          .map(({ id, title }) => ({ id, title })),
                        currentChapterId: currentChapter.id,
                        voices: plainTTS.catalog,
                        narratorVoiceId: ttsPlaybackSettings.serverVoiceId || plainTTS.catalog?.defaultVoiceId,
                        rules: spokenTextRules,
                        footnotePlayback: ttsPlaybackSettings.footnotePlayback,
                        refreshVoices: plainTTS.refresh,
                        listen: async (item) => {
                          const ready = item.readyChapterIds;
                          const target = ready.includes(currentChapter.id)
                            ? currentChapter.id
                            : chapters.find((c) => ready.includes(c.id))?.id;
                          if (!target) throw new Error('아직 준비된 음성이 없어요.');
                          await listenPreparedNarration({ ...item, chapterIds: [target] });
                        },
                      }
                    : undefined
                }
                audiobook={
                  audiobookPort && ['txt', 'markdown', 'epub'].includes(selectedNovel.format ?? 'txt')
                    ? {
                        key: JSON.stringify([readerRuntime.session?.epoch, ttsAccountScope, selectedNovel.id]),
                        port: audiobookPort,
                        chapters: [...chapters]
                          .sort((a, b) => a.index - b.index)
                          .map(({ id, title }) => ({ id, title })),
                        currentChapterId: currentChapter.id,
                        generation:
                          plainServerSelected &&
                          plainTTS.ready &&
                          !plainTTS.cacheOnly &&
                          spokenFilters.ready &&
                          plainTTS.catalog
                            ? {
                                voiceId: plainTTS.voiceId!,
                                modelRevision: plainTTS.catalog.revision!,
                                chunking: ttsPlaybackSettings.plainChunking ?? 'sentence',
                                batchCharacters:
                                  ttsPlaybackSettings.plainChunking === 'batch'
                                    ? ttsPlaybackSettings.plainBatchCharacters
                                    : undefined,
                                footnotePlayback: ttsPlaybackSettings.footnotePlayback,
                                rules: spokenTextRules,
                              }
                            : undefined,
                        rate: ttsPlaybackSettings.rate,
                        volume: ttsPlaybackSettings.volume,
                        listen: listenPreparedNarration,
                      }
                    : undefined
                }
                bookOverrideEnabled={ttsBookOverrideEnabled}
                pitchSupported={plainMode ? !plainServerSelected : selectedTTSPitchSupported}
                resumeLabel={
                  ttsResumeRecord
                    ? `${chapters.find((chapter) => chapter.id === ttsResumeRecord.chapterId)?.title ?? '저장 위치'}에서 이어 듣기`
                    : undefined
                }
                selectedSystemVoiceId={settings.ttsVoiceURI}
                voices={voices}
                characters={characters}
                voiceProfiles={voiceProfiles}
                selectedHostedProvider={selectedHostedTTSProvider}
                selectedHostedProviderLabel={selectedHostedTTSLabel}
                selectedHostedVoices={selectedHostedTTSVoices}
                savedTTSSettings={savedTTSSettings}
                hostedBusy={hostedTTSBusy}
                hostedVoicesLoadingProvider={hostedTTSVoicesLoadingProvider}
                hostedWarmupDisabled={hostedTTSWarmupDisabled}
                hostedStatus={hostedTTSStatus}
                hostedJob={hostedTTSJob}
                offlineDownloadJob={offlineTTSDownloadJob}
                offlineDownloadError={offlineTTSDownloadError}
                offlineDownloadPolicy={platformRuntime.kind === 'tauri-mobile' ? offlineTTSRecoveryPolicy : undefined}
                hostedOfflineCacheStatus={hostedProviderMode ? hostedOfflineCacheStatus : undefined}
                currentParagraphText={
                  activeTTSPlayback ? cachedParagraphById(activeTTSPlayback.paragraphId)?.text : undefined
                }
                activePlayback={activeTTSPlayback}
                providers={ttsSynthesisProviders}
                providerDraft={ttsSynthesisDraft}
                providerController={providerSettingsPanelController}
                voiceProductState={voiceProductController.state}
                voiceProductBusy={voiceProductController.busy}
                voiceSampleBusyProfileId={voiceProductController.sampleBusyProfileId}
                voiceProductSummary={voiceProductController.summary}
                spokenTextRules={customSpokenTextRules}
                spokenPreviewRequest={spokenPreviewRequest}
                voiceCastingSummary={voiceProductController.castingSummary}
                voicePoolViews={voiceProductController.voicePoolViews}
                bookCharacterCount={selectedNovel.totalCharacters}
                refreshStatus={refreshTTSState}
                jump={jumpTTS}
                start={startTTS}
                retryAudio={plainServerSelected ? retryPlainAudio : undefined}
                retryAudioAvailable={Boolean(
                  ((plainTTS.ready && !plainTTS.cacheOnly) || preparedPlanRef.current?.owner === ttsSessionOwner) &&
                  ttsIndex !== undefined &&
                  plainTTS.retryTarget() &&
                  !ttsExecutionController.playbackWaiting,
                )}
                retryAudioBusy={retryAudioBusy}
                resume={resumeTTS}
                pause={pauseTTS}
                stop={stopTTS}
                changeSpeed={(value) => changeTTSPlaybackSettings({ rate: value })}
                changePlaybackSettings={(patch) => {
                  if (
                    patch.voiceSource !== undefined ||
                    patch.serverVoiceId !== undefined ||
                    patch.mode !== undefined
                  ) {
                    clearPreparedChoice();
                  }
                  changeTTSPlaybackSettings(patch);
                }}
                setBookOverrideEnabled={setTTSBookOverrideEnabled}
                resetBookOverride={() => selectedNovel && setTTSBookOverrideEnabled(false)}
                resumeSavedPlayback={resumeSavedTTS}
                changeSystemVoice={(value) => {
                  ttsExecutionController.stopAll();
                  updateSettings({ ttsVoiceURI: value });
                }}
                saveSystemVoice={saveSystemVoiceProfile}
                saveHostedVoice={saveHostedVoiceProfile}
                saveHostedVoiceOption={saveHostedVoiceProfileOption}
                refreshHostedVoices={refreshHostedTTSVoices}
                warmup={warmupHostedTTSCache}
                changeOfflineDownloadPolicy={(patch) =>
                  setOfflineTTSRecoveryPolicy((previous) => ({ ...previous, ...patch }))
                }
                requestHostedOfflineStorage={requestHostedOfflineStorage}
                removeStaleHostedOfflineAudio={removeStaleHostedOfflineAudio}
                generateVoiceDraft={voiceProductController.generateDraft}
                saveVoicePool={voiceProductController.saveVoicePool}
                playVoiceSample={playVoiceProfileSample}
                decideVoice={voiceProductController.decide}
                savePronunciationRule={voiceProductController.savePronunciationRule}
                deletePronunciationRule={voiceProductController.deletePronunciationRule}
                spokenFilterError={spokenFilters.error}
                retrySpokenFilters={spokenFilters.retry}
                saveSpokenTextFilter={spokenFilters.save}
                importSpokenTextFilters={spokenFilters.saveMany}
                saveSpokenTextSkipRule={saveSpokenTextSkipRule}
                deleteSpokenTextSkipRule={removeSpokenTextSkipRule}
                previewSpokenTextRuleImpact={previewSpokenTextRuleImpact}
                setMinorFallbackEnabled={voiceProductController.setMinorFallbackEnabled}
                setMajorCharacterLimit={voiceProductController.setMajorCharacterLimit}
              />
            </Suspense>
          )}

          {addonTab === 'notes' && (
            <Suspense fallback={<div className="panel-body" aria-busy="true" />}>
              <AnnotationsPanel controller={annotationsController} />
            </Suspense>
          )}

          {addonTab === 'stats' && (
            <Suspense fallback={null}>
              <BookWorkspaceStatsPanel
                novel={selectedNovel}
                projection={bookWorkspaceProjection}
                sessionSeconds={readerSessionSeconds}
                progress={readerProgress}
                personalizationRepository={personalizationRepository}
              />
            </Suspense>
          )}
        </ReaderFeatureHost>
      )}

      {view === 'document' && selectedNovel && bookAssetRepository && (
        <Suspense fallback={<main className="fixed-doc-screen" aria-busy="true" />}>
          <FixedDocumentScreen
            novel={selectedNovel}
            chapters={chapters}
            readingPosition={localReadingPosition}
            initialChapterId={bookWorkspaceState.fixedDocumentOpenChapterId}
            entryRequestVersion={bookWorkspaceState.fixedDocumentOpenRequestVersion}
            repository={readerRepository}
            assets={bookAssetRepository}
            onBack={() =>
              navigateAppBack(() => {
                bookWorkspace.setView('library');
                if (shouldOpenSourceSeriesDetails(selectedNovel, externalSourceFeature.linkedSeriesBookIds)) {
                  void externalSourceFeature.showLocalSeries(selectedNovel);
                }
              })
            }
            onPageSettled={bookWorkspace.saveFixedDocumentPage}
            onGeneratedCover={(cover) => {
              const applyCover = (current: Novel) =>
                current.id === cover.bookId
                  ? {
                      ...current,
                      coverAssetId: cover.id,
                      coverContentHash: cover.contentHash,
                      coverFit: 'contain' as const,
                      coverPositionX: 50,
                      coverPositionY: 50,
                    }
                  : current;
              setNovels((current) => current.map(applyCover));
              setSelectedNovel((current) => (current ? applyCover(current) : current));
            }}
            onStartListening={startFixedDocumentTTS}
            onPrepareListening={prepareFixedDocumentTTS}
            onCancelListeningPreparation={ttsExecutionController.cancelWarmup}
            listeningPreparationBusy={ttsExecutionController.warmupBusy}
            listeningPosition={ttsPlaying ? ttsListeningPosition : undefined}
            annotationSyncRevision={syncState?.lastSyncedAt}
            documentAnnotationRepository={remoteDocumentAnnotationRepository}
          />
        </Suspense>
      )}

      {(ttsPlaying || ttsExecutionController.errorMessage) && selectedNovel && currentChapter && (
        <Suspense fallback={null}>
          <TTSCompactBar
            bookTitle={selectedNovel.title}
            chapterTitle={currentChapter.title}
            speakerLabel={activeTTSPlayback?.speakerLabel}
            playing={ttsPlaying}
            paused={ttsPaused}
            busy={hostedTTSBusy}
            waiting={ttsExecutionController.playbackWaiting}
            rate={ttsPlaybackSettings.rate}
            timerPreset={ttsExecutionController.sleepTimerPreset}
            timerRemainingSeconds={ttsExecutionController.sleepTimerRemainingSeconds}
            status={ttsExecutionController.errorMessage ?? ttsExecutionController.playbackStatus}
            previous={() => void jumpTTS(-1)}
            next={() => void jumpTTS(1)}
            start={() => {
              const anchor = ttsListeningPosition?.anchor;
              return view === 'document' && anchor?.kind === 'fixed_text'
                ? startFixedDocumentTTS(anchor.pageIndex, anchor.blockId, anchor.startOffset)
                : startTTS();
            }}
            pause={pauseTTS}
            resume={resumeTTS}
            stop={stopTTS}
            openSettings={() => {
              if (view === 'reader') {
                openListenPlayer();
                return;
              }
              void bookWorkspace
                .openChapter(currentChapter, {
                  novel: selectedNovel,
                  listeningMode: view === 'document' ? 'cast' : listeningMode,
                  preserveTTS: true,
                })
                .then(openListenPlayer);
            }}
            setTimer={ttsExecutionController.setSleepTimer}
          />
        </Suspense>
      )}

      {syncPanelOpen && (
        <Suspense
          fallback={
            <div className="settings-layer">
              <button
                className="panel-scrim"
                onClick={() => setSyncPanelOpen(false)}
                aria-label="동기화 패널 배경 닫기"
              />
              <aside className="settings-panel sync-panel" aria-busy="true">
                <header>
                  <h2>동기화</h2>
                  <button className="icon-btn" onClick={() => setSyncPanelOpen(false)} aria-label="동기화 패널 닫기">
                    <X size={18} />
                  </button>
                </header>
                <section>
                  <p className="empty-panel">동기화 상태를 불러오는 중...</p>
                </section>
              </aside>
            </div>
          }
        >
          {renderSyncPanel(false)}
        </Suspense>
      )}

      <PluginViewHost />
      <LayerPresence open={settingsOpen}>
        <Suspense fallback={null}>
          <ReaderSettingsPanel
            serverApiBaseUrl={readerRuntime.mode === 'remote' ? readerRuntime.apiBaseUrl : undefined}
            controller={readerSettingsController}
            profile={readingProfile}
            bookOverrideEnabled={readingBookOverrideEnabled}
            contrastWarning={readingProfileContrastWarning(readingProfile)}
            gestureBindings={settings.gestureBindings}
            personalizationRepository={personalizationRepository}
            platformRuntime={platformRuntime}
            providerExecutionRuntime={providerExecutionRuntime}
            selfHostAccount={selfHostAuth?.account}
            logoutSelfHostAccount={selfHostAuth?.logout}
            extensions={extensionSnapshots}
            installedPackages={
              installedExtensions ? (
                <Suspense fallback={<p role="status">기능 확장을 불러오는 중…</p>}>
                  <InstalledExtensionsPanel
                    key={installedExtensions.target}
                    manager={installedExtensions}
                    updatesRequest={updatesRequest}
                    sourceTarget={canChooseDesktopSourceTarget ? desktopSourceTarget : undefined}
                    onSourceTargetChange={
                      canChooseDesktopSourceTarget
                        ? (target) => {
                            setDesktopSourceTarget(target);
                            try {
                              writeBrandStorage(globalThis.localStorage, 'boaa.desktopSourceTarget.v1', target);
                            } catch {
                              // The current session still uses the selected target.
                            }
                          }
                        : undefined
                    }
                    suwayomi={
                      externalSourceFeature.sources.find((source) => source.id === SUWAYOMI_EXTERNAL_SOURCE_ID)
                        ?.extensionManager
                    }
                  />
                </Suspense>
              ) : undefined
            }
            externalSources={externalSourceFeature}
            remoteFiles={remoteFiles}
            webNovelMetadataCollector={webNovelMetadataCollector}
            bookEnrichmentAutomation={bookEnrichmentAutomation}
            libraryCount={novels.length}
            storage={{
              assets: bookAssetRepository,
              hosted: readerRuntime.mode === 'remote',
              management: {
                catalog: libraryCatalogRepository,
                blocked:
                  productWorkBusy ||
                  libraryManagement.busy ||
                  serverAttachBusy ||
                  view === 'reader' ||
                  view === 'document',
                onChanged: async () => {
                  await Promise.all([refreshNovels(), refreshAfterLocalMutation(), libraryManagement.refresh()]);
                },
              },
            }}
            initialTab={settingsInitialTab}
            updatesRequest={updatesRequest}
            startupShelves={libraryManagement.shelves}
            startupTabs={discovery.config.tabs}
            syncContent={
              <Suspense fallback={<p role="status">동기화 상태를 불러오는 중…</p>}>{renderSyncPanel(true)}</Suspense>
            }
            openSync={() => setSyncPanelOpen(true)}
            openBackup={backupFeature.openPanel}
            updateProfile={changeReadingProfile}
            setBookOverrideEnabled={setReadingBookOverrideEnabled}
            resetProfile={() =>
              updateSettings((previous) =>
                view !== 'library' && selectedNovel && hasBookReadingProfile(previous, selectedNovel.id)
                  ? resetBookReadingProfile(previous, selectedNovel.id)
                  : updateGlobalReadingProfile(previous, DEFAULT_READING_PROFILE),
              )
            }
            updateGestureBindings={(patch) =>
              updateSettings((previous) => ({
                ...previous,
                gestureBindings: { ...previous.gestureBindings, ...patch },
              }))
            }
            setExtensionEnabled={(extensionId, enabled) => {
              if (
                extensionId === BOAA_AI_EXTENSION_ID &&
                !enabled &&
                activeBookAIWorkflow &&
                !isTerminalBookAIWorkflow(activeBookAIWorkflow)
              ) {
                showToast('진행 중인 AI 작업을 취소하거나 완료한 뒤 BOAA AI를 꺼 주세요.', 'warning');
                return;
              }
              if (!extensionRuntime.manager.setEnabled(extensionId, enabled)) {
                showToast('익스텐션 상태를 변경하지 못했습니다.', 'warning');
              }
            }}
          />
        </Suspense>
      </LayerPresence>
      <LayerPresence open={backupFeature.open}>
        <Suspense fallback={null}>
          <BackupPanel controller={backupFeature} />
        </Suspense>
      </LayerPresence>

      <LayerPresence open={chapterStructureFeature.open}>
        <Suspense fallback={null}>
          <ChapterStructurePanel controller={chapterStructureFeature} />
        </Suspense>
      </LayerPresence>

      {toastList.length > 0 && (
        <Suspense fallback={null}>
          <ToastHost
            toasts={toastList}
            readerActive={view === 'reader'}
            addonOpen={view === 'reader' && addonOpen}
            onDismiss={dismissToast}
          />
        </Suspense>
      )}
      <ImportFeatureHost controller={importFeature} showFloatingTrigger={false} />
      <LayerPresence open={libraryFolderFeature.open}>
        <Suspense fallback={null}>
          <LibraryFolderPanel controller={libraryFolderFeature} />
        </Suspense>
      </LayerPresence>
    </div>
  );
}
