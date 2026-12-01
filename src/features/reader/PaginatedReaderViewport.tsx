import { usePageTurn } from './use-page-turn';
import { gestureTargetIsInteractive } from './reader-action-dispatcher';
import { useOptionalAppRuntime } from '../../app/runtime/RuntimeProvider';
import { useReaderSearchInset } from './reader-search-occlusion';
import { readReaderSelection, useReaderSelectionChanges } from './reader-selection';
import { AutoReadingPresentation } from './auto-reading-modes';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import type { Paragraph, ReaderAnchor, ReaderPageBoundary } from '../../domain/types';
import { PARAGRAPHS_PER_PAGE } from '../../repositories/reader-defaults';
import {
  loadReaderPageMap,
  pruneReaderPageMaps,
  saveReaderPageMap,
  type ReaderPageMapIdentity,
} from '../../storage/reader-page-map-store';
import { resolveRestoreReadingPositionTarget } from '../../reader/reading-position';
import { clamp } from '../../utils/format';
import { ReaderParagraphRow } from './ReaderParagraphRow';
import { ReaderChapterHeading, showChapterSequence } from './ReaderChapterHeading';
import type { ReaderViewportApi, ReaderViewportLayerProps, ReaderAnchorPlacement } from './ReaderViewport';
import { scheduleIdleWork } from './idle-work';
import { useReaderGestureHandlers } from './use-reader-gestures';
import { useReaderPositionPersistence } from './use-reader-progress';
import {
  adjacentChapterPrefetchPages,
  sliceParagraphForPage,
  type ReaderPageFragment,
} from './reader-pagination-model';
import { ReaderPageWindow } from './reader-page-window';
import { loadSharedParagraphPage } from './shared-paragraph-pages';
import { measureAdjacentPage, measurePageAnchorOffset } from './pagination-measurement';

const PAGINATION_RENDERER_VERSION = 'reader-pagination-v10-opening';
const PAGE_MAP_CACHE_LIMIT = 24;
const PAGE_TURN_DURATION_MS = 240;

interface CachedPageMap {
  readonly key: string;
  readonly boundaries: readonly ReaderPageBoundary[];
}

const pageMapCache = new Map<string, CachedPageMap>();

function cachePageMap(value: CachedPageMap): void {
  pageMapCache.delete(value.key);
  pageMapCache.set(value.key, value);
  while (pageMapCache.size > PAGE_MAP_CACHE_LIMIT) {
    const oldest = pageMapCache.keys().next().value as string | undefined;
    if (!oldest) break;
    pageMapCache.delete(oldest);
  }
}

function getCachedPageMap(key: string): CachedPageMap | undefined {
  const value = pageMapCache.get(key);
  if (!value) return undefined;
  pageMapCache.delete(key);
  pageMapCache.set(key, value);
  return value;
}

export function PaginatedReaderViewport(
  props: ReaderViewportLayerProps & {
    readonly onPaginationFailure: () => void;
    readonly initialAnchor?: ReaderAnchor;
  },
) {
  const accountRuntime = useOptionalAppRuntime()?.readerRuntime;
  const auxiliaryDatabase = accountRuntime?.auxiliaryDatabase;
  const accountEpoch = accountRuntime?.session?.epoch;
  const {
    repository,
    novel,
    chapter,
    chapters,
    settings,
    mode,
    ttsIndex,
    search,
    screenHandle,
    openRequest,
    apiRef,
    onApiReady,
    onVisualLocation,
    onSelectionChanged,
    onRevealChrome,
    onToggleImmersive,
    onScrollIntent,
    onDocumentLink,
    assetRepository,
    onPaginationFailure,
    isActive,
    positionPersistence,
  } = props;
  const chapterHeading = useMemo(
    () => ({
      index: chapter.index,
      title: chapter.title,
      documentSectionId: chapter.documentSectionId,
      documentSectionTitle: chapter.documentSectionTitle,
    }),
    [chapter.index, chapter.title, chapter.documentSectionId, chapter.documentSectionTitle],
  );
  const pluginLayers = screenHandle.decorations.plugins;
  const pluginLayoutRevision = useSyncExternalStore(
    pluginLayers.subscribeLayout,
    pluginLayers.getLayoutRevision,
    pluginLayers.getLayoutRevision,
  );
  const rootRef = useRef<HTMLElement>(null);
  const acceptsPageInput = useRef(isActive);
  acceptsPageInput.current = isActive;
  const autoOverlayRef = useRef<HTMLDivElement>(null);
  const autoPresentation = useRef(new AutoReadingPresentation());
  const autoGeneration = useRef(0);
  const autoNeighbor = useRef<{ key: string; loading: boolean; boundary?: ReaderPageBoundary; failed?: boolean }>();
  const autoTurning = useRef(false);
  const resetAutoReading = useCallback(() => {
    if (autoTurning.current) navigationRef.current++;
    autoGeneration.current++;
    autoNeighbor.current = undefined;
    autoTurning.current = false;
    autoPresentation.current.reset(autoOverlayRef.current);
  }, []);
  const stageRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const activeChapterIdRef = useRef(chapter.id);
  const paragraphCacheRef = useRef(new Map<number, Paragraph>());
  const paragraphPageLoadsRef = useRef(new Map<number, Promise<void>>());
  const transitionTimerRef = useRef<number>();
  const wheelDeltaRef = useRef(0);
  const pageTurnQueueRef = useRef(Promise.resolve());
  const navigationRef = useRef(0);
  const visibleAnchorRef = useRef<ReaderAnchor>();
  const appliedOpenSequenceRef = useRef<number>();
  const [searchPlacement, setSearchPlacement] = useState(Boolean(openRequest?.preserveSearch));
  const pendingPlacement = useRef<{ anchor: ReaderAnchor; placement: ReaderAnchorPlacement }>();
  const searchInset = useReaderSearchInset(rootRef, searchPlacement && Boolean(search.highlightQuery));
  useEffect(() => {
    if (!search.highlightQuery) {
      pendingPlacement.current = undefined;
      setSearchPlacement(false);
    }
  }, [search.highlightQuery]);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const spreadActive =
    dimensions.width >= 760 &&
    (settings.readingProfile.pageSpread === 'double' ||
      (settings.readingProfile.pageSpread === 'auto' && dimensions.width >= 1100));
  const pageGap = spreadActive ? 24 : 0;
  const availablePageWidth = spreadActive ? Math.floor((dimensions.width - pageGap) / 2) : dimensions.width;
  const pageWidth = Math.min(settings.readingProfile.contentWidth, availablePageWidth);
  const [view, setView] = useState<{
    key: string;
    boundary: ReaderPageBoundary;
    fragments: readonly ReaderPageFragment[];
    secondaryBoundary?: ReaderPageBoundary;
    secondaryFragments?: readonly ReaderPageFragment[];
  }>();
  const viewRef = useRef(view);
  const [preparing, setPreparing] = useState(true);
  const [outgoingFragments, setOutgoingFragments] = useState<readonly ReaderPageFragment[]>([]);
  const [outgoingSecondaryFragments, setOutgoingSecondaryFragments] = useState<readonly ReaderPageFragment[]>([]);
  const [transitionDirection, setTransitionDirection] = useState<-1 | 1>();
  const [transitionSequence, setTransitionSequence] = useState(0);
  const bodyKey = `${novel.id}:${chapter.id}:${chapter.textHash}:${chapter.paragraphCount}`;
  const renderedRevisionRef = useRef({ bodyKey, contentRevisionId: novel.activeContentRevisionId ?? bodyKey });
  if (renderedRevisionRef.current.bodyKey !== bodyKey) {
    renderedRevisionRef.current = { bodyKey, contentRevisionId: novel.activeContentRevisionId ?? bodyKey };
  }
  const contentRevisionId = renderedRevisionRef.current.contentRevisionId;
  activeChapterIdRef.current = `${chapter.id}:${contentRevisionId}`;
  useEffect(() => {
    paragraphCacheRef.current.clear();
    paragraphPageLoadsRef.current.clear();
    visibleAnchorRef.current = undefined;
  }, [bodyKey]);
  const { schedule: schedulePosition, flush: flushPosition } = useReaderPositionPersistence({
    isActive: isActive && !preparing && !props.pageTransitionPending,
    positionPersistence,
    repository,
    novel,
    chapter,
    debounceMs: 250,
    onLocationCommitted: (nextLocation, nextBookProgress, updatedAt) =>
      screenHandle.getActions().locationCommitted(nextLocation, nextBookProgress, updatedAt),
    onSupersededChapterRead: screenHandle.getActions().chapterRead,
    onPersistenceFailed: (error) => screenHandle.getActions().locationPersistenceFailed(error),
  });
  const getParagraphAtIndex = useCallback(
    async (index: number): Promise<Paragraph | undefined> => {
      if (index < 0 || index >= chapter.paragraphCount) return undefined;
      const cached = paragraphCacheRef.current.get(index);
      if (cached) {
        paragraphCacheRef.current.delete(index);
        paragraphCacheRef.current.set(index, cached);
        return cached;
      }
      const pageIndex = Math.floor(index / PARAGRAPHS_PER_PAGE);
      let pending = paragraphPageLoadsRef.current.get(pageIndex);
      if (!pending) {
        const requestedChapterId = `${chapter.id}:${contentRevisionId}`;
        pending = loadSharedParagraphPage(repository, contentRevisionId, chapter.id, pageIndex).then((page) => {
          const paragraphs = page?.paragraphs ?? [];
          if (activeChapterIdRef.current !== requestedChapterId) return;
          for (const paragraph of paragraphs) {
            const logicalIndex = paragraph.index - 1;
            paragraphCacheRef.current.delete(logicalIndex);
            paragraphCacheRef.current.set(logicalIndex, paragraph);
          }
        });
        paragraphPageLoadsRef.current.set(pageIndex, pending);
        void pending.then(
          () => paragraphPageLoadsRef.current.delete(pageIndex),
          () => paragraphPageLoadsRef.current.delete(pageIndex),
        );
      }
      await pending;
      while (paragraphCacheRef.current.size > 256) {
        const oldest = paragraphCacheRef.current.keys().next().value as number | undefined;
        if (oldest === undefined) break;
        paragraphCacheRef.current.delete(oldest);
      }
      return paragraphCacheRef.current.get(index);
    },
    [chapter.id, chapter.paragraphCount, contentRevisionId, repository],
  );

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let resizeFrame: number | undefined;
    const publish = () => {
      const next = { width: Math.floor(stage.clientWidth), height: Math.floor(stage.clientHeight) };
      setDimensions((current) => (current.width === next.width && current.height === next.height ? current : next));
    };
    publish();
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(resizeFrame ?? 0);
      resizeFrame = window.requestAnimationFrame(publish);
    });
    observer.observe(stage);
    return () => {
      window.cancelAnimationFrame(resizeFrame ?? 0);
      observer.disconnect();
    };
  }, [searchInset]);

  const layoutKey = useMemo(
    () =>
      JSON.stringify({
        contentRevisionId,
        ...(pluginLayoutRevision ? { pluginLayout: [pluginLayers.layoutSession, pluginLayoutRevision] } : {}),
        rendererVersion: PAGINATION_RENDERER_VERSION,
        ...(showChapterSequence(chapterHeading) ? {} : { chapterHeading: 'source-title' }),
        viewportWidth: pageWidth,
        viewportHeight: dimensions.height,
        devicePixelRatioBucket: Math.round((globalThis.devicePixelRatio || 1) * 2) / 2,
        fontId: settings.readingProfile.fontId,
        fontSize: settings.readingProfile.fontSize,
        fontWeight: settings.readingProfile.fontWeight,
        lineHeight: settings.readingProfile.lineHeight,
        letterSpacing: settings.readingProfile.letterSpacing,
        wordSpacing: settings.readingProfile.wordSpacing,
        paragraphSpacing: settings.readingProfile.paragraphSpacing,
        firstLineIndent: settings.readingProfile.firstLineIndent,
        textAlign: settings.readingProfile.textAlign,
        lineBreak: settings.readingProfile.lineBreak,
        fontStyle: settings.readingProfile.fontStyle,
        textDecoration: settings.readingProfile.textDecoration,
        marginX: settings.readingProfile.marginX,
        marginY: settings.readingProfile.marginY,
      }),
    [
      chapterHeading,
      contentRevisionId,
      dimensions.height,
      pageWidth,
      settings.readingProfile,
      pluginLayers,
      pluginLayoutRevision,
    ],
  );

  const pageMapIdentity = useMemo<ReaderPageMapIdentity>(
    () => ({
      chapterId: chapter.id,
      contentRevisionId,
      layoutKey,
      rendererVersion: PAGINATION_RENDERER_VERSION,
    }),
    [chapter.id, contentRevisionId, layoutKey],
  );
  const pageMapKey = `${accountEpoch ?? 'local'}:${chapter.id}:${layoutKey}`;

  const session = useMemo(() => {
    const create = () => {
      const controller = new AbortController();
      const window = new ReaderPageWindow(
        async (edge, direction) => {
          if (!measureRef.current || !rootRef.current) throw new Error('Page measurement unavailable');
          return measureAdjacentPage(
            {
              template: measureRef.current,
              host: rootRef.current,
              chapter: chapterHeading,
              paragraphCount: chapter.paragraphCount,
              getParagraph: getParagraphAtIndex,
              getPluginLayers: (id) => pluginLayers.getSnapshot(id),
            },
            edge,
            direction,
            controller.signal,
          );
        },
        getParagraphAtIndex,
        controller.signal,
      );
      let loaded: Promise<void> | undefined;
      return {
        controller,
        window,
        load: () =>
          (loaded ??= (async () => {
            const cached = pluginLayoutRevision ? undefined : getCachedPageMap(pageMapKey);
            const stored = pluginLayoutRevision
              ? undefined
              : (cached ??
                (await loadReaderPageMap(pageMapIdentity, undefined, auxiliaryDatabase).catch(() => undefined)));
            controller.signal.throwIfAborted();
            if (stored) window.seed(stored.boundaries);
          })()),
      };
    };
    let current = create();
    return {
      active: isActive,
      get controller() {
        return current.controller;
      },
      get window() {
        return current.window;
      },
      load: () => current.load(),
      restart: () => {
        if (current.controller.signal.aborted) current = create();
      },
    };
  }, [
    chapter.paragraphCount,
    chapterHeading,
    getParagraphAtIndex,
    isActive,
    pageMapIdentity,
    pageMapKey,
    pluginLayers,
    pluginLayoutRevision,
    auxiliaryDatabase,
  ]);
  useEffect(() => {
    session.restart();
    return () => {
      navigationRef.current += 1;
      session.controller.abort();
      window.clearTimeout(transitionTimerRef.current);
      const boundaries = session.window.snapshot();
      if (!pluginLayoutRevision && boundaries.length) cachePageMap({ key: pageMapKey, boundaries });
    };
  }, [pageMapKey, session, pluginLayoutRevision]);

  const { pageTransitionPending, onPrepareNativeScroll } = props;
  const prepareNativeScroll = useCallback(
    async (anchor: ReaderAnchor, fragments: readonly ReaderPageFragment[], signal?: AbortSignal) => {
      const fragment = fragments[0];
      if (!fragment) return;
      if (pageTransitionPending || !onPrepareNativeScroll || !measureRef.current || !rootRef.current) return;
      const offset = measurePageAnchorOffset(
        {
          template: measureRef.current,
          host: rootRef.current,
          chapter: chapterHeading,
          paragraphCount: chapter.paragraphCount,
          getParagraph: getParagraphAtIndex,
          getPluginLayers: (id) => pluginLayers.getSnapshot(id),
        },
        fragment,
      );
      const breaks: Record<string, number[]> = {};
      for (const part of fragments) breaks[part.paragraph.id] = [part.startOffset, part.endOffset];
      await onPrepareNativeScroll(anchor, offset, breaks, signal);
    },
    [
      pageTransitionPending,
      onPrepareNativeScroll,
      chapterHeading,
      chapter.paragraphCount,
      getParagraphAtIndex,
      pluginLayers,
    ],
  );

  const commitPage = useCallback(
    async (boundary: ReaderPageBoundary, navigation: number, direction?: -1 | 1) => {
      const primaryBoundary = boundary;
      const fragments = await session.window.materialize(primaryBoundary);
      if (navigation !== navigationRef.current || session.controller.signal.aborted) return false;
      const secondaryBoundary = spreadActive ? await session.window.adjacent(primaryBoundary.end, 1) : undefined;
      const secondaryFragments = secondaryBoundary ? await session.window.materialize(secondaryBoundary) : [];
      if (navigation !== navigationRef.current || session.controller.signal.aborted) return false;
      await prepareNativeScroll(primaryBoundary.start, fragments, session.controller.signal);
      if (navigation !== navigationRef.current || session.controller.signal.aborted) return false;
      const previous = viewRef.current;
      window.clearTimeout(transitionTimerRef.current);
      const animate =
        direction &&
        previous?.key === pageMapKey &&
        settings.readingProfile.pageTurnMotion !== 'instant' &&
        !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
      setOutgoingFragments(animate ? previous.fragments : []);
      setOutgoingSecondaryFragments(animate ? (previous.secondaryFragments ?? []) : []);
      setTransitionDirection(animate ? direction : undefined);
      if (animate) {
        setTransitionSequence((value) => value + 1);
        transitionTimerRef.current = window.setTimeout(() => {
          setOutgoingFragments([]);
          setOutgoingSecondaryFragments([]);
          setTransitionDirection(undefined);
        }, PAGE_TURN_DURATION_MS);
      }
      const next = { key: pageMapKey, boundary: primaryBoundary, fragments, secondaryBoundary, secondaryFragments };
      viewRef.current = next;
      visibleAnchorRef.current = primaryBoundary.start;
      setView(next);
      setPreparing(false);
      return true;
    },
    [pageMapKey, session, settings.readingProfile.pageTurnMotion, spreadActive, prepareNativeScroll],
  );

  const seek = useCallback(
    async (anchor: ReaderAnchor, placement: ReaderAnchorPlacement = 'contain') => {
      if (anchor.sectionId !== chapter.id || anchor.bookId !== novel.id || !isActive) return false;
      if ((placement === 'search') !== searchPlacement) {
        navigationRef.current += 1;
        pendingPlacement.current = { anchor, placement };
        setPreparing(true);
        setSearchPlacement(placement === 'search');
        return true;
      }
      const navigation = ++navigationRef.current;
      const openSequence = initialRef.current.openRequest?.sequence;
      pageTurnQueueRef.current = Promise.resolve();
      setPreparing(true);
      try {
        await session.load();
        if (navigation !== navigationRef.current) return false;
        const boundary = await session.window.at(anchor, placement === 'search' ? 'page-start' : placement);
        if (!boundary) {
          if (chapter.paragraphCount === 0) setPreparing(false);
          return false;
        }
        const committed = await commitPage(boundary, navigation);
        if (committed) {
          appliedOpenSequenceRef.current = openSequence;
          pendingPlacement.current = undefined;
        }
        return committed;
      } catch {
        if (navigation === navigationRef.current && !session.controller.signal.aborted) onPaginationFailure();
        return false;
      }
    },
    [chapter.id, chapter.paragraphCount, commitPage, isActive, novel.id, onPaginationFailure, session, searchPlacement],
  );
  const seekRef = useRef(seek);
  seekRef.current = seek;
  const initialRef = useRef({ openRequest, initialAnchor: props.initialAnchor });
  initialRef.current = { openRequest, initialAnchor: props.initialAnchor };

  useEffect(() => {
    if (
      !isActive ||
      dimensions.width < 100 ||
      dimensions.height < (searchPlacement ? 1 : 180) ||
      props.pageTransitionPending
    )
      return;
    let cancelled = false;
    const navigation = navigationRef.current;
    const prepare = async () => {
      await session.load();
      if (cancelled || navigation !== navigationRef.current) return;
      const { openRequest: request, initialAnchor } = initialRef.current;
      const pending = pendingPlacement.current;
      if (
        !pending &&
        viewRef.current?.key === pageMapKey &&
        (!request || appliedOpenSequenceRef.current === request.sequence)
      )
        return;
      const saved = request?.position;
      const explicitId = request?.targetParagraphId;
      const resolved =
        explicitId || (saved?.paragraphIndex === 0 && saved.paragraphId)
          ? await repository.getParagraph(explicitId ?? saved!.paragraphId!)
          : undefined;
      if (cancelled || navigation !== navigationRef.current) return;
      const target = request?.restore ? resolveRestoreReadingPositionTarget(chapter, saved, resolved) : undefined;
      const newRequest = request && appliedOpenSequenceRef.current !== request.sequence;
      const retained =
        !newRequest && visibleAnchorRef.current?.sectionId === chapter.id ? visibleAnchorRef.current : undefined;
      const anchor = pending?.anchor ??
        retained ??
        (!newRequest ? initialAnchor : undefined) ?? {
          bookId: novel.id,
          contentRevisionId,
          sectionId: chapter.id,
          blockId: explicitId ?? target?.paragraphId ?? '',
          blockIndex: resolved?.chapterId === chapter.id ? resolved.index - 1 : (target?.paragraphIndex ?? 0),
          offset: explicitId ? 0 : (saved?.offsetInParagraph ?? 0),
        };
      const paragraph = await getParagraphAtIndex(
        clamp(anchor.blockIndex ?? 0, 0, Math.max(0, chapter.paragraphCount - 1)),
      );
      if (cancelled || navigation !== navigationRef.current) return;
      if (!paragraph) {
        if (chapter.paragraphCount === 0) setPreparing(false);
        else onPaginationFailure();
        return;
      }
      const edge = {
        ...anchor,
        blockId: paragraph.id,
        blockIndex: paragraph.index - 1,
        offset: saved?.chapterProgress === 1 && !retained && !initialAnchor ? paragraph.text.length : anchor.offset,
      };
      await seekRef.current(edge, pending?.placement ?? (searchPlacement ? 'search' : 'contain'));
    };
    void prepare().catch(() => {
      if (!cancelled) onPaginationFailure();
    });
    return () => {
      cancelled = true;
    };
  }, [
    chapter,
    contentRevisionId,
    dimensions.height,
    dimensions.width,
    getParagraphAtIndex,
    isActive,
    novel.id,
    onPaginationFailure,
    openRequest?.sequence,
    pageMapKey,
    props.pageTransitionPending,
    repository,
    session,
    searchPlacement,
  ]);

  const currentBoundary = view?.key === pageMapKey ? view.boundary : undefined;
  const pageFragments = currentBoundary ? view!.fragments : [];
  const secondaryBoundary = currentBoundary ? view?.secondaryBoundary : undefined;
  const secondaryFragments = secondaryBoundary ? (view?.secondaryFragments ?? []) : [];
  const currentParagraph = pageFragments[0]?.paragraph;
  const location = useMemo(
    () =>
      currentBoundary
        ? {
            progress:
              ((secondaryBoundary ?? currentBoundary).end.blockIndex ?? 0) >= chapter.paragraphCount ||
              ((secondaryBoundary ?? currentBoundary).end.blockIndex === chapter.paragraphCount - 1 &&
                (secondaryBoundary ?? currentBoundary).end.offset >=
                  (paragraphCacheRef.current.get(chapter.paragraphCount - 1)?.text.length ?? Infinity))
                ? 1
                : chapter.paragraphCount > 1
                  ? (currentBoundary.start.blockIndex ?? 0) / (chapter.paragraphCount - 1)
                  : 0,
            scrollTop: currentBoundary.index,
            paragraphIndex: currentParagraph?.index ?? (currentBoundary.start.blockIndex ?? 0) + 1,
            paragraph: currentParagraph,
            offsetInParagraph: currentBoundary.start.offset,
            ttsIndex: currentBoundary.start.blockIndex ?? 0,
          }
        : undefined,
    [chapter.paragraphCount, currentBoundary, currentParagraph, secondaryBoundary],
  );
  useEffect(() => {
    if (!isActive || preparing || props.pageTransitionPending || !location) return;
    if (openRequest && appliedOpenSequenceRef.current === openRequest.sequence) {
      screenHandle.acknowledgeOpen(openRequest.sequence);
    }
    onVisualLocation(location);
    schedulePosition(location, location.offsetInParagraph);
  }, [
    isActive,
    location,
    onVisualLocation,
    openRequest,
    preparing,
    props.pageTransitionPending,
    schedulePosition,
    screenHandle,
  ]);

  useEffect(() => {
    // Measuring neighbors can occupy several frames even from an idle callback.
    // Let both the flow entrance and ordinary page animation finish first.
    // requestIdleCallback can run between animation frames, not just afterwards.
    if (!isActive || preparing || props.pageTransitionPending || transitionDirection || !currentBoundary) return;
    let cancelled = false;
    const warm = async () => {
      if (cancelled) return;
      // Fetch the likely next chapter independently of DOM page measurement.
      // At most this request and one current-page measurement/load run together;
      // a navigation to the warmed page joins the same source-page promise.
      const nextChapter = chapters.find((candidate) => candidate.index === chapter.index + 1);
      const revisionForChapter = (targetId: string) => {
        const target = chapters.find((candidate) => candidate.id === targetId);
        return !novel.activeContentRevisionId && target
          ? `${novel.id}:${target.id}:${target.textHash}:${target.paragraphCount}`
          : contentRevisionId;
      };
      const nextOpening =
        nextChapter && nextChapter.paragraphCount > 0
          ? loadSharedParagraphPage(repository, revisionForChapter(nextChapter.id), nextChapter.id, 0).catch(
              () => undefined,
            )
          : Promise.resolve(undefined);
      for (const direction of [-1, 1] as const) {
        let edge = direction > 0 ? (secondaryBoundary ?? currentBoundary).end : currentBoundary.start;
        for (let distance = 0; distance < 2 && !cancelled; distance += 1) {
          const page = await session.window.adjacent(edge, direction);
          if (!page || cancelled) break;
          await session.window.materialize(page);
          edge = direction > 0 ? page.end : page.start;
        }
      }
      await nextOpening;
      for (const { chapterId, pageIndex } of adjacentChapterPrefetchPages(
        chapters,
        chapter.index,
        PARAGRAPHS_PER_PAGE,
      )) {
        if (cancelled) return;
        if (chapterId === nextChapter?.id && pageIndex === 0) continue;
        await loadSharedParagraphPage(repository, revisionForChapter(chapterId), chapterId, pageIndex);
      }
      if (cancelled) return;
      const boundaries = session.window.snapshot();
      if (pluginLayoutRevision) return;
      cachePageMap({ key: pageMapKey, boundaries });
      await saveReaderPageMap(pageMapIdentity, boundaries, undefined, auxiliaryDatabase).then(() =>
        pruneReaderPageMaps(PAGE_MAP_CACHE_LIMIT, auxiliaryDatabase),
      );
    };
    const cancel = scheduleIdleWork(() => void warm().catch(() => undefined), 1500);
    return () => {
      cancelled = true;
      cancel();
    };
  }, [
    chapter.index,
    chapters,
    novel.id,
    novel.activeContentRevisionId,
    contentRevisionId,
    currentBoundary,
    secondaryBoundary,
    isActive,
    pageMapIdentity,
    pageMapKey,
    preparing,
    props.pageTransitionPending,
    transitionDirection,
    pluginLayoutRevision,
    repository,
    session,
    auxiliaryDatabase,
  ]);

  const goChapter = useCallback(
    async (direction: -1 | 1) => {
      if (props.navigationBusy) return;
      const next = chapters.find((candidate) => candidate.index === chapter.index + direction);
      if (!next) return;
      await screenHandle.getActions().openChapter(
        next,
        direction < 0
          ? {
              restore: true,
              position: {
                id: `chapter_edge_${next.id}`,
                novelId: novel.id,
                chapterId: next.id,
                paragraphIndex: Math.max(next.paragraphCount, 1),
                offsetInParagraph: 0,
                chapterProgress: 1,
                scrollTop: Number.MAX_SAFE_INTEGER,
                deviceId: 'reader',
                updatedAt: new Date().toISOString(),
              },
            }
          : undefined,
      );
    },
    [chapter.index, chapters, novel.id, screenHandle, props.navigationBusy],
  );
  const horizontalMotion =
    settings.readingProfile.pageTurnMotion === 'slide' || settings.readingProfile.pageTurnMotion === 'page';
  const turnPointers = useRef(new Set<number>());
  const pageTurn = usePageTurn<NonNullable<typeof view>>({
    stage: stageRef,
    curl: settings.readingProfile.pageTurnMotion === 'page',
    enabled: isActive && !preparing && !props.navigationBusy && horizontalMotion,
    scope: `${pageMapKey}:${bodyKey}:${settings.readingProfile.pageTurnMotion}:${spreadActive}`,
    position: `${view?.boundary.start.blockIndex}:${view?.boundary.start.offset}`,
    prepare: async (direction, signal) => {
      const current = viewRef.current;
      if (!current || current.key !== pageMapKey) return undefined;
      const edge = direction > 0 ? (current.secondaryBoundary ?? current.boundary).end : current.boundary.start;
      let boundary = await session.window.adjacent(edge, direction);
      if (direction < 0 && spreadActive && boundary)
        boundary = (await session.window.adjacent(boundary.start, -1)) ?? boundary;
      if (!boundary || signal.aborted || session.controller.signal.aborted) return undefined;
      const fragments = await session.window.materialize(boundary);
      const secondaryBoundary = spreadActive ? await session.window.adjacent(boundary.end, 1) : undefined;
      const secondaryFragments = secondaryBoundary ? await session.window.materialize(secondaryBoundary) : [];
      return { key: pageMapKey, boundary, fragments, secondaryBoundary, secondaryFragments };
    },
    commit: async (next, signal) => {
      const previous = viewRef.current;
      await prepareNativeScroll(next.boundary.start, next.fragments, signal);
      if (signal.aborted || session.controller.signal.aborted) {
        // A canceled turn still shows its source page. Restore that page's native
        // scroller before accepting another gesture; the rejected target stays hidden.
        if (previous && previous === viewRef.current && !session.controller.signal.aborted)
          await prepareNativeScroll(previous.boundary.start, previous.fragments, session.controller.signal);
        return;
      }
      window.clearTimeout(transitionTimerRef.current);
      setOutgoingFragments([]);
      setOutgoingSecondaryFragments([]);
      setTransitionDirection(undefined);
      viewRef.current = next;
      visibleAnchorRef.current = next.boundary.start;
      setView(next);
      setPreparing(false);
    },
    edge: (direction) => goChapter(direction),
    error: () => onPaginationFailure(),
  });
  const pageJump = useCallback(
    (direction: -1 | 1) => {
      if (horizontalMotion) {
        pageTurn.turn(direction);
        return;
      }
      const navigation = navigationRef.current;
      pageTurnQueueRef.current = pageTurnQueueRef.current
        .then(async () => {
          const current = viewRef.current;
          if (
            !current ||
            current.key !== pageMapKey ||
            navigation !== navigationRef.current ||
            session.controller.signal.aborted
          )
            return;
          const edge = direction > 0 ? (current.secondaryBoundary ?? current.boundary).end : current.boundary.start;
          let boundary = await session.window.adjacent(edge, direction);
          if (direction < 0 && spreadActive && boundary) {
            boundary = (await session.window.adjacent(boundary.start, -1)) ?? boundary;
          }
          if (navigation !== navigationRef.current || session.controller.signal.aborted) return;
          if (boundary) await commitPage(boundary, navigation, direction);
          else await goChapter(direction);
        })
        .catch(() => {
          if (navigation === navigationRef.current && !session.controller.signal.aborted) onPaginationFailure();
        });
      onRevealChrome();
    },
    [
      commitPage,
      goChapter,
      onPaginationFailure,
      onRevealChrome,
      pageMapKey,
      session,
      spreadActive,
      horizontalMotion,
      pageTurn,
    ],
  );
  const requestScrollAfterPageTurn = useCallback(
    (deltaY: number) => {
      const navigation = navigationRef.current;
      void pageTurnQueueRef.current.then(() => {
        if (navigation === navigationRef.current && !session.controller.signal.aborted)
          window.requestAnimationFrame(() => {
            // Native scrolling can take ownership while this input is queued.
            if (acceptsPageInput.current && navigation === navigationRef.current && !session.controller.signal.aborted)
              onScrollIntent(deltaY);
          });
      });
    },
    [onScrollIntent, session],
  );
  const gestureHandlers = useReaderGestureHandlers({
    bindings: { ...settings.gestureBindings, tapCenter: 'toggle_chrome' },
    viewportWidth: () => rootRef.current?.clientWidth ?? window.innerWidth,
    actions: {
      previousPage: () => pageJump(-1),
      nextPage: () => pageJump(1),
      toggleChrome: onToggleImmersive,
      openToc: () => screenHandle.getActions().openAddon('outline'),
      openSettings: () => screenHandle.getActions().openSettings(),
      toggleTTS: () => screenHandle.getActions().toggleTTS(location?.ttsIndex ?? 0),
    },
    onVerticalScrollIntent: requestScrollAfterPageTurn,
  });
  const seekParagraph = useCallback(
    async (index: number) => {
      const navigation = ++navigationRef.current;
      const paragraph = await getParagraphAtIndex(index);
      if (navigation !== navigationRef.current || session.controller.signal.aborted) return false;
      return paragraph
        ? seek({
            bookId: novel.id,
            contentRevisionId,
            sectionId: chapter.id,
            blockId: paragraph.id,
            blockIndex: index,
            offset: 0,
          })
        : false;
    },
    [chapter.id, contentRevisionId, getParagraphAtIndex, novel.id, seek, session],
  );
  useEffect(() => {
    resetAutoReading();
    return resetAutoReading;
  }, [isActive, pageMapKey, resetAutoReading]);
  const api = useMemo<ReaderViewportApi>(
    () => ({
      flow: 'paginated',
      resetAutoReading,
      advanceAutoReading: (autoMode, amount) => {
        const root = rootRef.current;
        const overlay = autoOverlayRef.current;
        const current = viewRef.current;
        if (
          (!autoMode.startsWith('blind-') && autoMode !== 'page-turn') ||
          !isActive ||
          preparing ||
          !root ||
          !overlay ||
          !current ||
          current.key !== pageMapKey ||
          autoTurning.current
        )
          return 'waiting';
        if (root.querySelector('.is-current .reader-image-placeholder:not(.is-loading)')) return 'failed';
        if (root.querySelector('.is-current .reader-image-placeholder.is-loading')) return 'waiting';
        const images = [...root.querySelectorAll<HTMLImageElement>('.is-current img')];
        if (images.some((image) => image.complete && image.naturalWidth === 0)) return 'failed';
        if (images.some((image) => !image.complete)) return 'waiting';
        const edge = (current.secondaryBoundary ?? current.boundary).end;
        const key = JSON.stringify(edge);
        if (autoNeighbor.current?.key !== key) {
          const next = { key, loading: true } as NonNullable<typeof autoNeighbor.current>;
          autoNeighbor.current = next;
          void session.window
            .adjacent(edge, 1)
            .then((boundary) => {
              next.boundary = boundary;
            })
            .catch(() => {
              next.failed = true;
            })
            .finally(() => {
              next.loading = false;
            });
        }
        const next = autoNeighbor.current;
        if (next.loading) return 'waiting';
        if (next.failed) {
          onPaginationFailure();
          return 'failed';
        }
        if (autoMode === 'page-turn') {
          if (!next.boundary) return 'end';
          if (amount > 0) {
            const generation = autoGeneration.current;
            const navigation = navigationRef.current;
            autoTurning.current = true;
            void commitPage(next.boundary, navigation, 1)
              .catch(() => {
                if (generation === autoGeneration.current) {
                  next.failed = true;
                  onPaginationFailure();
                }
              })
              .finally(() => {
                if (generation === autoGeneration.current) autoTurning.current = false;
              });
          }
          return 'moving';
        }
        const bounds = root.getBoundingClientRect();
        const style = getComputedStyle(root);
        return autoPresentation.current.advance(autoMode, amount, {
          root,
          overlay,
          top: bounds.top + (parseFloat(style.paddingTop) || 0),
          bottom: bounds.bottom - (parseFloat(style.paddingBottom) || 0),
          count: chapter.paragraphCount,
          anchor: () => current.boundary.start,
          paragraph: (index) => paragraphCacheRef.current.get(index),
          load: async () => undefined,
          range: () => undefined,
          advance: (pixels) => {
            if (!next.boundary) return 'end';
            if (pixels > 0) {
              const generation = autoGeneration.current;
              const navigation = navigationRef.current;
              autoTurning.current = true;
              void commitPage(next.boundary, navigation, 1)
                .catch(() => {
                  if (generation === autoGeneration.current) onPaginationFailure();
                })
                .finally(() => {
                  if (generation === autoGeneration.current) autoTurning.current = false;
                });
            }
            return 'moving';
          },
        });
      },
      resetContent: () => {
        void seekParagraph(0);
      },
      flushPosition,
      scrollToSearchMatch: (paragraph) =>
        seek(
          {
            bookId: novel.id,
            contentRevisionId,
            sectionId: paragraph.chapterId,
            blockId: paragraph.id,
            blockIndex: paragraph.index - 1,
            offset: 0,
          },
          'search',
        ),
      scrollToParagraph: async (id, source, signal) => {
        if (source === 'playback' && (document.visibilityState === 'hidden' || signal?.aborted)) return false;
        const navigation = ++navigationRef.current;
        const p = await repository.getParagraph(id);
        if (signal?.aborted || navigation !== navigationRef.current || session.controller.signal.aborted) return false;
        return p?.chapterId === chapter.id ? seekParagraph(p.index - 1) : false;
      },
      scrollToParagraphIndex: async (index) => {
        await seekParagraph(index);
      },
      scrubTo: async (progress) => {
        const navigation = ++navigationRef.current;
        const position = clamp(progress, 0, 1) * chapter.paragraphCount;
        const index = Math.min(Math.floor(position), Math.max(0, chapter.paragraphCount - 1));
        const paragraph = await getParagraphAtIndex(index);
        if (!paragraph || navigation !== navigationRef.current || session.controller.signal.aborted) return;
        const atEnd = progress >= 1;
        await seek(
          {
            bookId: novel.id,
            contentRevisionId,
            sectionId: chapter.id,
            blockId: paragraph.id,
            blockIndex: atEnd ? chapter.paragraphCount : index,
            offset: atEnd ? 0 : Math.floor((position - index) * paragraph.text.length),
          },
          atEnd ? 'previous-page' : 'contain',
        );
      },
      pageJump,
      goChapter,
      scrollPageJump: pageJump,
      scrollByPixels: onScrollIntent,
      getAnchor: () => (viewRef.current?.key === pageMapKey ? viewRef.current.boundary.start : undefined),
      getPageTurnAnchor: async () => (viewRef.current?.key === pageMapKey ? viewRef.current.boundary.start : undefined),
      scrollToAnchor: (anchor, _offset, placement) => seek(anchor, placement),
      getParagraphAtIndex,
      getCachedParagraphById: (id) => [...paragraphCacheRef.current.values()].find((p) => p.id === id),
      getLocation: () => location,
      getSelection: () => readReaderSelection(pageRef.current?.parentElement ?? null),
    }),
    [
      chapter.id,
      chapter.paragraphCount,
      contentRevisionId,
      isActive,
      preparing,
      commitPage,
      onPaginationFailure,
      resetAutoReading,
      flushPosition,
      getParagraphAtIndex,
      goChapter,
      location,
      novel.id,
      onScrollIntent,
      pageJump,
      pageMapKey,
      repository,
      seek,
      seekParagraph,
      session,
    ],
  );
  useEffect(() => {
    if (dimensions.width < 100 || dimensions.height < (searchPlacement ? 1 : 180)) return;
    apiRef.current = api;
    onApiReady(api);
    return () => {
      if (apiRef.current === api) apiRef.current = undefined;
      onApiReady(undefined);
    };
  }, [api, apiRef, dimensions.height, dimensions.width, onApiReady, searchPlacement]);
  useReaderSelectionChanges(api.getSelection, onSelectionChanged, isActive && !preparing);

  const paginationStyle = useMemo(
    () =>
      dimensions.height > 0
        ? ({
            '--reader-pagination-page-height': `${dimensions.height}px`,
            '--reader-pagination-leaf-width': `${Math.max(120, pageWidth)}px`,
            '--reader-pagination-page-gap': `${pageGap}px`,
          } as CSSProperties)
        : undefined,
    [dimensions.height, pageGap, pageWidth],
  );
  const outgoingShowsChapterHeading =
    outgoingFragments[0]?.paragraphIndex === 0 && outgoingFragments[0]?.startOffset === 0;
  const currentShowsChapterHeading =
    (currentBoundary?.start.blockIndex ?? -1) === 0 && currentBoundary?.start.offset === 0;
  const secondaryShowsChapterHeading =
    (secondaryBoundary?.start.blockIndex ?? -1) === 0 && secondaryBoundary?.start.offset === 0;

  return (
    <section
      className={`reader-scroll reader-viewport-layer ${isActive ? 'is-active' : 'is-inactive'} font-${settings.font} mode-${mode} reader-paginated-root${props.nativeScrollReady ? ' native-scroll-ready' : ''}${spreadActive ? ' is-spread' : ''}`}
      ref={rootRef}
      style={paginationStyle}
      tabIndex={isActive ? 0 : -1}
      aria-hidden={!isActive}
      aria-busy={preparing}
      data-pagination-ready={view?.key === pageMapKey && !preparing ? 'true' : 'false'}
      data-reader-layer="paginated"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.isPrimary) turnPointers.current.clear();
        turnPointers.current.add(event.pointerId);
        if (turnPointers.current.size > 1) {
          pageTurn.cancel();
          gestureHandlers.onPointerCancel();
          return;
        }
        gestureHandlers.onPointerDown(event);
        if (event.button !== 0 || gestureTargetIsInteractive(event.target) || window.getSelection()?.toString()) return;
        if (
          settings.gestureBindings.swipeLeft === 'next_page' &&
          settings.gestureBindings.swipeRight === 'previous_page'
        )
          pageTurn.down(event.pointerId, event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        if (window.getSelection()?.toString()) {
          pageTurn.cancel();
          return;
        }
        if (pageTurn.move(event.pointerId, event.clientX, event.clientY)) {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerUp={(event) => {
        event.stopPropagation();
        turnPointers.current.delete(event.pointerId);
        if (pageTurn.up(event.pointerId, event.clientX)) gestureHandlers.onPointerCancel();
        else gestureHandlers.onPointerUp(event);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={(event) => {
        event.stopPropagation();
        turnPointers.current.clear();
        pageTurn.up(event.pointerId, event.clientX, true);
        gestureHandlers.onPointerCancel();
      }}
      onLostPointerCapture={(event) => {
        // Touch starts with implicit capture on a paragraph child. Transferring it
        // to this root bubbles a loss from that child without ending the drag.
        if (event.target !== event.currentTarget && event.currentTarget.hasPointerCapture(event.pointerId)) return;
        turnPointers.current.delete(event.pointerId);
        pageTurn.up(event.pointerId, event.clientX, true);
        gestureHandlers.onPointerCancel();
      }}
      onWheel={(event) => {
        // The parent's capture handler can switch to native scroll in this same event.
        if (!isActive || props.nativeScrollReady) return;
        if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
        if (settings.readingProfile.modeLock !== 'paginated') {
          requestScrollAfterPageTurn(event.deltaY);
          return;
        }
        wheelDeltaRef.current += event.deltaY;
        if (Math.abs(wheelDeltaRef.current) < 40) return;
        pageJump(wheelDeltaRef.current > 0 ? 1 : -1);
        wheelDeltaRef.current = 0;
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div ref={autoOverlayRef} className="reader-auto-reading-overlay" hidden aria-hidden="true" />
      <div
        ref={measureRef}
        className="reader-document reader-pagination-measure"
        style={{ width: Math.max(120, pageWidth), height: Math.max(searchPlacement ? 1 : 160, dimensions.height) }}
        aria-hidden="true"
      />
      <div
        ref={stageRef}
        style={searchInset > 0 ? { marginTop: searchInset, height: `calc(100% - ${searchInset}px)` } : undefined}
        className={`reader-pagination-stage motion-${settings.readingProfile.pageTurnMotion}${transitionDirection ? ` turn-${transitionDirection > 0 ? 'next' : 'previous'}` : ''}`}
      >
        {pageTurn.preview &&
          [
            { fragments: pageTurn.preview.fragments, secondary: false },
            { fragments: pageTurn.preview.secondaryFragments ?? [], secondary: true },
          ]
            .filter((leaf) => leaf.fragments.length)
            .map((leaf) => (
              <article
                key={`preview-${leaf.secondary}`}
                aria-hidden="true"
                {...{ inert: '' }}
                className={`reader-document reader-paginated-page is-preview${leaf.secondary ? ' is-secondary' : ''}${leaf.fragments[0]?.paragraphIndex === 0 && leaf.fragments[0]?.startOffset === 0 ? ' has-chapter-heading' : ''}`}
              >
                {leaf.fragments[0]?.paragraphIndex === 0 && leaf.fragments[0]?.startOffset === 0 && (
                  <ReaderChapterHeading chapter={chapterHeading} />
                )}
                {leaf.fragments.map((fragment, index) => (
                  <ReaderParagraphRow
                    key={`${fragment.paragraph.id}:${fragment.startOffset}:${index}`}
                    paragraph={sliceParagraphForPage(fragment.paragraph, fragment.startOffset, fragment.endOffset)}
                    sourceOffset={fragment.startOffset}
                    sourceText={fragment.paragraph.text}
                    virtualIndex={fragment.paragraphIndex}
                    start={0}
                    staticLayout
                    isSpeaking={false}
                    mode={mode}
                    searchQuery={search.highlightQuery}
                    decorationStore={screenHandle.decorations}
                    measureElement={() => undefined}
                    onSelectCorrectionSegment={() => undefined}
                    assetRepository={assetRepository}
                    onDocumentLink={onDocumentLink}
                  />
                ))}
              </article>
            ))}
        {outgoingFragments.length > 0 && (
          <article
            key={`outgoing-${transitionSequence}`}
            className={`reader-document reader-paginated-page is-outgoing${outgoingShowsChapterHeading ? ' has-chapter-heading' : ''}`}
          >
            {outgoingShowsChapterHeading && <ReaderChapterHeading chapter={chapterHeading} />}
            {outgoingFragments.map((fragment, index) => (
              <ReaderParagraphRow
                key={`${fragment.paragraph.id}:${fragment.startOffset}:${index}`}
                paragraph={sliceParagraphForPage(fragment.paragraph, fragment.startOffset, fragment.endOffset)}
                sourceOffset={fragment.startOffset}
                sourceText={fragment.paragraph.text}
                virtualIndex={fragment.paragraphIndex}
                start={0}
                staticLayout
                isSpeaking={ttsIndex === fragment.paragraphIndex}
                mode={mode}
                searchQuery={search.highlightQuery}
                decorationStore={screenHandle.decorations}
                measureElement={() => undefined}
                onSelectCorrectionSegment={(segmentId) => screenHandle.getActions().selectCorrectionSegment(segmentId)}
                assetRepository={assetRepository}
                onDocumentLink={onDocumentLink}
              />
            ))}
          </article>
        )}
        {outgoingSecondaryFragments.length > 0 && (
          <article
            key={`outgoing-secondary-${transitionSequence}`}
            className="reader-document reader-paginated-page is-outgoing is-secondary"
          >
            {outgoingSecondaryFragments.map((fragment, index) => (
              <ReaderParagraphRow
                key={`${fragment.paragraph.id}:${fragment.startOffset}:${index}`}
                paragraph={sliceParagraphForPage(fragment.paragraph, fragment.startOffset, fragment.endOffset)}
                sourceOffset={fragment.startOffset}
                sourceText={fragment.paragraph.text}
                virtualIndex={fragment.paragraphIndex}
                start={0}
                staticLayout
                isSpeaking={ttsIndex === fragment.paragraphIndex}
                mode={mode}
                searchQuery={search.highlightQuery}
                decorationStore={screenHandle.decorations}
                measureElement={() => undefined}
                onSelectCorrectionSegment={(segmentId) => screenHandle.getActions().selectCorrectionSegment(segmentId)}
                assetRepository={assetRepository}
                onDocumentLink={onDocumentLink}
              />
            ))}
          </article>
        )}
        <article
          key={`current-${transitionSequence}`}
          ref={pageRef}
          className={`reader-document reader-paginated-page is-current${currentShowsChapterHeading ? ' has-chapter-heading' : ''}`}
          data-page-start-index={currentBoundary?.start.blockIndex}
          data-page-start-offset={currentBoundary?.start.offset}
          data-page-start-id={currentBoundary?.start.blockId}
          data-page-end-index={currentBoundary?.end.blockIndex}
          data-page-end-offset={currentBoundary?.end.offset}
          onMouseUp={() => onSelectionChanged(api.getSelection())}
          onKeyUp={() => onSelectionChanged(api.getSelection())}
          onTouchEnd={() => onSelectionChanged(api.getSelection())}
        >
          {currentShowsChapterHeading && <ReaderChapterHeading chapter={chapterHeading} />}
          {pageFragments.map((fragment, index) => (
            <ReaderParagraphRow
              key={`${fragment.paragraph.id}:${fragment.startOffset}:${index}`}
              paragraph={sliceParagraphForPage(fragment.paragraph, fragment.startOffset, fragment.endOffset)}
              sourceOffset={fragment.startOffset}
              sourceText={fragment.paragraph.text}
              virtualIndex={fragment.paragraphIndex}
              start={0}
              staticLayout
              isSpeaking={ttsIndex === fragment.paragraphIndex}
              mode={mode}
              searchQuery={search.highlightQuery}
              decorationStore={screenHandle.decorations}
              measureElement={() => undefined}
              onSelectCorrectionSegment={(segmentId) => screenHandle.getActions().selectCorrectionSegment(segmentId)}
              assetRepository={assetRepository}
              onDocumentLink={onDocumentLink}
            />
          ))}
          {!view && <div className="reader-pagination-status">첫 페이지 계산 중</div>}
        </article>
        {secondaryBoundary && (
          <article
            key={`secondary-${transitionSequence}`}
            className={`reader-document reader-paginated-page is-current is-secondary${secondaryShowsChapterHeading ? ' has-chapter-heading' : ''}`}
            data-page-start-index={secondaryBoundary.start.blockIndex}
            data-page-start-offset={secondaryBoundary.start.offset}
            data-page-end-index={secondaryBoundary.end.blockIndex}
            data-page-end-offset={secondaryBoundary.end.offset}
            onMouseUp={() => onSelectionChanged(api.getSelection())}
            onKeyUp={() => onSelectionChanged(api.getSelection())}
            onTouchEnd={() => onSelectionChanged(api.getSelection())}
          >
            {secondaryShowsChapterHeading && <ReaderChapterHeading chapter={chapterHeading} />}
            {secondaryFragments.map((fragment, index) => (
              <ReaderParagraphRow
                key={`${fragment.paragraph.id}:${fragment.startOffset}:${index}`}
                paragraph={sliceParagraphForPage(fragment.paragraph, fragment.startOffset, fragment.endOffset)}
                sourceOffset={fragment.startOffset}
                sourceText={fragment.paragraph.text}
                virtualIndex={fragment.paragraphIndex}
                start={0}
                staticLayout
                isSpeaking={ttsIndex === fragment.paragraphIndex}
                mode={mode}
                searchQuery={search.highlightQuery}
                decorationStore={screenHandle.decorations}
                measureElement={() => undefined}
                onSelectCorrectionSegment={(segmentId) => screenHandle.getActions().selectCorrectionSegment(segmentId)}
                assetRepository={assetRepository}
                onDocumentLink={onDocumentLink}
              />
            ))}
          </article>
        )}
      </div>
    </section>
  );
}
