import {
  captureDiscoveryLocation,
  restoreDiscoveryLocation,
  type DiscoveryLocation,
} from '../discovery/source-view-navigation';
import { isStreamDetailReturn, useSourceStreamEscape } from '../../ui-next/source/stream-navigation';
import { getHomeActive, setHomeActive, useHomeActive } from '../../ui-next/home/route';
import {
  getSearchRoute,
  isSearchResultTransition,
  setSearchRoute,
  useSearchRoute,
  type SearchRoute,
} from '../../ui-next/search/route';

import { useCallback, useLayoutEffect, useRef } from 'react';
import type { Novel } from '../../domain/types';
import type { BookWorkspaceController } from '../book-workspace/book-workspace-controller';
import type { BookWorkspaceState } from '../book-workspace/book-workspace-contract';
import type {
  ExternalSourceController,
  ExternalSourceNavigationSnapshot,
} from '../external-sources/useExternalSourceController';
import { BrowserNavigation, installAppHistoryBack } from './browser-navigation';
import { openLibraryBook } from '../book-workspace/book-workspace-source-navigation';
import { restoreCurrentBookChapters } from './app-browser-reader-return';
import { historyLayers, reopenHistoryLayer, subscribeHistoryLayers } from './history-layers';

type Snapshot = {
  search?: SearchRoute;
  home?: boolean;
  stream?: boolean;
  shelfId?: string;
  discovery?: boolean;
  discoveryLocation?: DiscoveryLocation;
  view: BookWorkspaceState['view'];
  bookId?: string;
  detailBookId?: string;
  source?: ExternalSourceNavigationSnapshot;
  library: Pick<
    BookWorkspaceState,
    'libraryQuery' | 'libraryFilter' | 'libraryFavoritesOnly' | 'librarySort' | 'libraryViewMode'
  >;
  chapters: Pick<BookWorkspaceState, 'chapterQuery' | 'chapterReadFilter' | 'chapterSort'>;
  layers: readonly string[];
};

function sameDiscoveryLocation(a?: DiscoveryLocation, b?: DiscoveryLocation) {
  return (
    a?.scope === b?.scope &&
    a?.selected === b?.selected &&
    a?.quickSource === b?.quickSource &&
    a?.destination?.id === b?.destination?.id
  );
}

type BackLayer = { readonly id: string; readonly open: boolean; dismiss(): void };
function openLayers(appLayers: readonly BackLayer[] = []): BackLayer[] {
  return [...appLayers, ...historyLayers()].filter((layer) => layer.open);
}

/** Only open menus or panels differ; the screen underneath stays as it is. */
function overlayOnlyTransition(from: Snapshot, to: Snapshot) {
  const screen = (value: Snapshot) => JSON.stringify({ ...value, layers: [], detailBookId: undefined });
  return from.layers.join() !== to.layers.join() && screen(from) === screen(to);
}

/** Discovery's mounted screen restores its own presentation without reopening the workspace. */
function searchOnlyTransition(from: Snapshot, to: Snapshot) {
  return (
    from.search?.id !== to.search?.id &&
    JSON.stringify({ ...from, search: undefined, discoveryLocation: undefined }) ===
      JSON.stringify({ ...to, search: undefined, discoveryLocation: undefined })
  );
}

export function useAppBrowserNavigation(options: {
  enabled: boolean;
  discovery?: { scope: string; active: boolean; setActive(value: boolean): void };
  shelf?: { activeShelfId?: string; setActiveShelf(id?: string): void };
  workspace: BookWorkspaceController;
  state: BookWorkspaceState;
  sources: ExternalSourceController;
  getNovel(id: string): Promise<Novel | undefined>;
  layers?: readonly { id: string; open: boolean; dismiss(): void }[];
  notify(message: string): void;
}) {
  useHomeActive();
  useSearchRoute();
  useSourceStreamEscape(!getSearchRoute() && Boolean(options.sources.streaming), () => options.sources.closeStream?.());
  const streamReturn = useRef(false);
  const overlayReturn = useRef(false);
  const latest = useRef(options);
  latest.current = options;
  const history = useRef<BrowserNavigation<Snapshot>>();
  const lastSearch = useRef<Snapshot>();
  const capture = useCallback((search = true) => {
    const { state, sources } = latest.current;
    const source = state.view === 'library' && sources.open ? sources.captureNavigation?.() : undefined;
    const snapshot: Snapshot = {
      search: search ? getSearchRoute() : undefined,
      stream: Boolean(sources.streaming),
      shelfId: latest.current.shelf?.activeShelfId,
      home: (state.view !== 'library' || (!sources.open && !latest.current.discovery?.active)) && getHomeActive(),
      discovery: latest.current.discovery?.active,
      discoveryLocation:
        state.view === 'library' && !sources.open && latest.current.discovery?.active && latest.current.discovery.scope
          ? captureDiscoveryLocation(latest.current.discovery.scope)
          : undefined,
      view: state.view,
      bookId: state.selectedNovel?.id,
      source,
      library: {
        libraryQuery: state.libraryQuery,
        libraryFilter: state.libraryFilter,
        libraryFavoritesOnly: state.libraryFavoritesOnly,
        librarySort: state.librarySort,
        libraryViewMode: state.libraryViewMode,
      },
      chapters: {
        chapterQuery: state.chapterQuery,
        chapterReadFilter: state.chapterReadFilter,
        chapterSort: state.chapterSort,
      },
      layers: openLayers(latest.current.layers)
        .filter((layer) => layer.id !== 'external-sources')
        .map((layer) => layer.id),
    };
    const key = snapshot.search
      ? JSON.stringify(['search', snapshot.search.id, snapshot.layers])
      : JSON.stringify([
          state.view,
          snapshot.discovery,
          snapshot.home,
          state.view === 'library' ? undefined : snapshot.bookId,
          source && [source.sourceId, source.localBookId, source.breadcrumbs.map((item) => item.parentRef)],
          snapshot.layers,
          snapshot.stream,
        ]);
    return { key, snapshot };
  }, []);

  useLayoutEffect(() => {
    if (!options.enabled) return;
    const navigation = new BrowserNavigation<Snapshot>({
      window,
      initial: capture(),
      capture,
      closesLayer: (from, to) =>
        from.discovery === to.discovery &&
        sameDiscoveryLocation(from.discoveryLocation, to.discoveryLocation) &&
        from.home === to.home &&
        from.view === to.view &&
        from.bookId === to.bookId &&
        from.source?.sourceId === to.source?.sourceId &&
        from.source?.localBookId === to.source?.localBookId &&
        JSON.stringify(from.source?.breadcrumbs) === JSON.stringify(to.source?.breadcrumbs) &&
        ((Boolean(from.search) && !to.search) ||
          (from.search?.id === to.search?.id &&
            ((from.stream && !to.stream) ||
              (from.layers.length > to.layers.length && to.layers.every((id) => from.layers.includes(id)))))),
      intermediate: (from, to) => {
        if (
          (to.view !== 'reader' && to.view !== 'document') ||
          (from.view === to.view && from.bookId === to.bookId) ||
          from.source ||
          (from.view === 'chapters' && from.bookId === to.bookId)
        )
          return;
        return {
          key: `detail:${to.bookId}`,
          snapshot: { ...to, view: 'chapters', detailBookId: to.bookId, layers: [] },
        };
      },
      replacesEntry: (from, to) =>
        from.layers.length > 0 &&
        !from.search &&
        !to.search &&
        (!overlayOnlyTransition(from, to) || !from.layers.every((id) => to.layers.includes(id))),
      sameScreen: overlayOnlyTransition,
      cancelPending: (target, previous) => {
        overlayReturn.current = overlayOnlyTransition(previous, target);
        if (overlayReturn.current || searchOnlyTransition(previous, target)) return;
        streamReturn.current = Boolean(previous.stream) && isStreamDetailReturn(capture().snapshot, target);
        latest.current.workspace.cancelNavigation();
        if (!streamReturn.current) latest.current.sources.close();
      },
      settled: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
      onError: () => {
        setSearchRoute(undefined);
        latest.current.sources.close();
        latest.current.workspace.setView('library');
        latest.current.notify('이전 화면을 열지 못해 라이브러리로 돌아왔습니다.');
      },
      restore: async (target, signal) => {
        if (overlayReturn.current) {
          // Back closes the open menu and Forward shows it again; reading position, lists and pending opens
          // stay untouched. App panels cannot be reopened from history, so their entries are skipped.
          const open = openLayers(latest.current.layers);
          for (const layer of open) {
            if (layer.id !== 'external-sources' && !target.layers.includes(layer.id)) layer.dismiss();
          }
          const shown = new Set(open.map((layer) => layer.id));
          for (const id of target.layers) {
            if (!shown.has(id) && !reopenHistoryLayer(id)) return 'skip';
          }
          return;
        }
        const before = capture().snapshot;
        const location = target.discoveryLocation;
        if (
          location &&
          location.scope === latest.current.discovery?.scope &&
          !sameDiscoveryLocation(location, before.discoveryLocation)
        )
          restoreDiscoveryLocation(location);
        const searchOnly = searchOnlyTransition(before, target);
        setSearchRoute(target.search);
        if (searchOnly) return;
        const { workspace, sources } = latest.current;
        for (const layer of openLayers(latest.current.layers)) {
          if (layer.id !== 'external-sources' && !target.layers.includes(layer.id)) layer.dismiss();
        }
        if (streamReturn.current) {
          sources.closeStream?.();
          return;
        }
        setHomeActive(Boolean(target.home));
        latest.current.discovery?.setActive(Boolean(target.discovery));
        const current = workspace.getSnapshot();
        const sameReader =
          (current.view === 'reader' || current.view === 'document') &&
          current.view === target.view &&
          current.selectedNovel?.id === target.bookId;
        if (sameReader) return;
        if (await restoreCurrentBookChapters(workspace, target)) return;
        if (current.view === 'reader' || current.view === 'document') await workspace.returnToChapters();
        signal.throwIfAborted();
        sources.close();
        if (target.view === 'library') {
          latest.current.shelf?.setActiveShelf(target.shelfId);
          workspace.setLibraryQuery(target.library.libraryQuery);
          workspace.setLibraryFavoritesOnly(target.library.libraryFavoritesOnly ?? false);
          workspace.setLibraryFilter(target.library.libraryFilter);
          workspace.setLibrarySort(target.library.librarySort);
          workspace.setLibraryViewMode(target.library.libraryViewMode);
          workspace.setView('library');
          if (target.source) await latest.current.sources.restoreNavigation?.(target.source);
        } else {
          const novel = target.bookId ? await latest.current.getNovel(target.bookId) : undefined;
          signal.throwIfAborted();
          if (!novel || novel.deletedAt) {
            workspace.setView('library');
            return;
          }
          if (target.detailBookId) await openLibraryBook(novel, workspace, latest.current.sources);
          else if (target.view === 'reader' || target.view === 'document') await workspace.continueReading(novel);
          else {
            await workspace.openNovel(novel, target.chapters);
          }
        }
      },
    });
    history.current = navigation;
    const removeBack = installAppHistoryBack(() => navigation.back());
    return () => {
      removeBack();
      navigation.dispose();
      history.current = undefined;
    };
  }, [options.enabled, capture]);

  const sync = useCallback(() => {
    const { state, sources } = latest.current;
    if (!getSearchRoute() && (state.navigationPending || (sources.open && sources.loading))) return;
    const entry = capture();
    if (entry.snapshot.search) {
      if (lastSearch.current?.search === entry.snapshot.search) {
        // Keep the origin if a destination updates the underlying screen before the overlay closes.
        entry.snapshot.discoveryLocation = lastSearch.current.discoveryLocation;
      } else if (entry.snapshot.discoveryLocation) {
        history.current?.refreshCurrent(capture(false));
      }
      lastSearch.current = entry.snapshot;
    } else {
      // Async book resolution briefly exposes the workspace underneath search before the actual detail opens.
      const origin = lastSearch.current;
      if (
        origin &&
        isSearchResultTransition(origin.search) &&
        sameDiscoveryLocation(origin.discoveryLocation, entry.snapshot.discoveryLocation) &&
        searchOnlyTransition(origin, entry.snapshot)
      )
        return;
      lastSearch.current = undefined;
    }
    history.current?.record(entry);
  }, [capture]);

  useLayoutEffect(sync);
  // Screen menus open and close without rendering the app root.
  useLayoutEffect(() => subscribeHistoryLayers(sync), [sync]);
}
