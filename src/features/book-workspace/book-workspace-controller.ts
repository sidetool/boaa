import { fixedDocumentOffset } from '../fixed-document/fixed-document-position';

import { ReadingPositionSaveError } from '../../repositories/reading-position-save-error';
import type { Chapter, Novel } from '../../domain/types';
import { isFixedDocumentFormat } from '../../domain/book-format';
import type { ReadingPosition } from '../../sync/types';
import type { ChapterReadFilter, ChapterSort } from '../chapters/chapters-screen-model';
import type { LibraryFilter, LibrarySort, LibraryViewMode } from '../library/library-screen-model';
import { readLibraryViewPreferences, saveLibraryViewPreferences } from '../library/library-view-preferences';
import type { ReaderMode, OpenReaderChapterOptions } from '../reader/reader-screen-contract';
import {
  INITIAL_BOOK_WORKSPACE_STATE,
  type BookWorkspaceLocationCommit,
  type BookWorkspacePorts,
  type BookWorkspaceAnnotations,
  type BookWorkspaceReaderArtifacts,
  type BookWorkspaceReaderOpenOptions,
  type BookWorkspaceSelectionReplacement,
  type BookWorkspaceState,
  type BookWorkspaceUpdate,
  type BookWorkspaceView,
  type ChapterReadBaseline,
} from './book-workspace-contract';
import {
  buildBookWorkspaceReadingProjection,
  hasNovelReadActivity,
  selectContinueChapter,
} from './book-workspace-projection';

type Listener = () => void;

function normalizedDocumentSectionTitle(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase();
}

function legacyDocumentSectionTitle(chapter: Chapter): string | undefined {
  const match = /^(.*?)\s*·\s*[1-9][0-9]*페이지$/u.exec(chapter.title.trim());
  return match?.[1]?.trim() || undefined;
}

function resolveUpdate<Value>(update: BookWorkspaceUpdate<Value>, previous: Value): Value {
  return typeof update === 'function' ? (update as (value: Value) => Value)(previous) : update;
}

export class BookWorkspaceController {
  private state: BookWorkspaceState;
  private ports: BookWorkspacePorts;
  private readonly listeners = new Set<Listener>();
  private navigationGeneration = 0;
  private readSession = 0;
  private readerArtifactBaseline?: BookWorkspaceReaderArtifacts;

  constructor(
    ports: BookWorkspacePorts,
    initialState?: BookWorkspaceState,
    private readonly preferenceStorage?: Storage,
  ) {
    this.ports = ports;
    this.state = initialState ?? {
      ...INITIAL_BOOK_WORKSPACE_STATE,
      ...readLibraryViewPreferences(this.preferenceStorage),
    };
  }

  updatePorts(ports: BookWorkspacePorts): void {
    if (ports.repository !== this.ports.repository) this.readSession += 1;
    this.ports = ports;
  }

  readonly getSnapshot = (): BookWorkspaceState => this.state;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private updateState(patch: Partial<BookWorkspaceState>): void {
    if (patch.view && patch.view !== 'reader' && this.readerArtifactBaseline) {
      this.readerArtifactBaseline = undefined;
      patch = { ...patch, readerArtifactsStatus: undefined };
    }
    const changed = (Object.keys(patch) as Array<keyof BookWorkspaceState>).some(
      (key) => !Object.is(this.state[key], patch[key]),
    );
    if (!changed) return;
    const next = { ...this.state, ...patch };
    if (
      next.view !== this.state.view ||
      next.selectedNovel?.id !== this.state.selectedNovel?.id ||
      next.selectedNovel?.activeContentRevisionId !== this.state.selectedNovel?.activeContentRevisionId ||
      next.selectedNovel?.deletedAt !== this.state.selectedNovel?.deletedAt
    )
      this.readSession += 1;
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  private beginNavigation(): number {
    this.navigationGeneration += 1;
    return this.navigationGeneration;
  }

  private navigationIsCurrent(generation: number): boolean {
    return this.navigationGeneration === generation;
  }

  private async navigate(action: (generation: number) => Promise<unknown>, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    const generation = this.beginNavigation();
    const cancel = () => {
      // An old search must never cancel a newer table-of-contents/bookmark navigation.
      if (this.navigationIsCurrent(generation)) this.cancelNavigation();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    this.updateState({ navigationPending: true });
    try {
      if (!signal?.aborted) await action(generation);
    } catch (error) {
      if (!signal?.aborted) throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (this.navigationIsCurrent(generation)) this.updateState({ navigationPending: false });
    }
  }

  /** Invalidates outstanding opens before a browser history restoration. */
  readonly cancelNavigation = (): void => {
    this.beginNavigation();
    if (this.state.navigationPending) this.updateState({ navigationPending: false });
  };

  readonly setView = (update: BookWorkspaceUpdate<BookWorkspaceView>): void => {
    const view = resolveUpdate(update, this.state.view);
    if (view !== this.state.view) this.beginNavigation();
    this.updateState({ view, ...(this.state.navigationPending ? { navigationPending: false } : undefined) });
  };

  readonly setNovels = (update: BookWorkspaceUpdate<Novel[]>): void => {
    this.updateState({ novels: resolveUpdate(update, this.state.novels) });
  };

  readonly setSelectedNovel = (update: BookWorkspaceUpdate<Novel | undefined>): void => {
    const previous = this.state.selectedNovel;
    const selectedNovel = resolveUpdate(update, previous);
    if (previous?.id !== selectedNovel?.id) this.beginNavigation();
    const selectionTitleChanged = previous?.id !== selectedNovel?.id || previous?.title !== selectedNovel?.title;
    this.updateState({
      selectedNovel,
      ...(previous?.id !== selectedNovel?.id && this.state.navigationPending
        ? { navigationPending: false }
        : undefined),
      ...(selectionTitleChanged ? { bookTitleDraft: selectedNovel?.title ?? '', bookTitleEditing: false } : undefined),
    });
  };

  readonly setChapters = (update: BookWorkspaceUpdate<Chapter[]>): void => {
    this.updateState({ chapters: resolveUpdate(update, this.state.chapters) });
  };

  /** Newly committed releases become navigable without reopening the current text. */
  readonly refreshImportedSeries = async (novel: Novel): Promise<void> => {
    if (this.state.selectedNovel?.id !== novel.id) return;
    const generation = this.navigationGeneration;
    const chapters = await this.ports.repository.listChapters(novel.id);
    const fresh = await this.ports.repository.getNovel(novel.id);
    if (
      !this.navigationIsCurrent(generation) ||
      this.state.selectedNovel?.id !== novel.id ||
      !fresh ||
      fresh.deletedAt ||
      fresh.activeContentRevisionId !== novel.activeContentRevisionId
    )
      return;
    const current = this.state.currentChapter;
    if (current && !chapters.some((chapter) => chapter.id === current.id && chapter.textHash === current.textHash))
      return;
    this.updateState({ chapters, selectedNovel: fresh });
  };

  readonly prefetchSourceChapter = (novel: Novel, chapter: Chapter): void => {
    void Promise.all([
      this.ports.adjacent.preloadReaderBody?.(novel, chapter, {}),
      this.ports.adjacent.loadReaderArtifacts(chapter.id, novel.id, {
        revision: novel.activeContentRevisionId ?? chapter.textHash,
      }),
    ]).catch(() => undefined);
  };

  /** Publish a durable import without replacing the snapshot currently displayed by the reader. */
  readonly publishImportedNovel = async (novel: Novel): Promise<void> => {
    this.setNovels((books) => [...books.filter((book) => book.id !== novel.id), novel]);
    if (this.state.view !== 'reader') await this.refreshImportedSeries(novel);
  };

  readonly setCurrentChapter = (update: BookWorkspaceUpdate<Chapter | undefined>): void => {
    const currentChapter = resolveUpdate(update, this.state.currentChapter);
    if (currentChapter?.id !== this.state.currentChapter?.id) this.beginNavigation();
    this.updateState({ currentChapter });
  };

  readonly setLocalReadingPosition = (update: BookWorkspaceUpdate<ReadingPosition | undefined>): void => {
    this.updateState({ localReadingPosition: resolveUpdate(update, this.state.localReadingPosition) });
  };

  readonly setRemoteReadingPosition = (update: BookWorkspaceUpdate<ReadingPosition | undefined>): void => {
    this.updateState({ remoteReadingPosition: resolveUpdate(update, this.state.remoteReadingPosition) });
  };

  readonly replaceSelection = (replacement: BookWorkspaceSelectionReplacement): void => {
    this.beginNavigation();
    const previousNovel = this.state.selectedNovel;
    const previousChapter = this.state.currentChapter;
    const selectedNovel = 'selectedNovel' in replacement ? replacement.selectedNovel : previousNovel;
    const selectionTitleChanged =
      previousNovel?.id !== selectedNovel?.id || previousNovel?.title !== selectedNovel?.title;
    this.updateState({
      ...replacement,
      ...(this.state.navigationPending ? { navigationPending: false } : undefined),
      ...(selectionTitleChanged ? { bookTitleDraft: selectedNovel?.title ?? '', bookTitleEditing: false } : undefined),
    });
    if (
      this.state.view === 'reader' &&
      this.state.currentChapter &&
      (previousNovel?.id !== selectedNovel?.id ||
        previousNovel?.activeContentRevisionId !== selectedNovel?.activeContentRevisionId ||
        previousChapter?.id !== this.state.currentChapter.id ||
        previousChapter.textHash !== this.state.currentChapter.textHash)
    )
      this.loadCurrentReaderArtifacts();
  };

  readonly setLibraryQuery = (libraryQuery: string): void => this.updateState({ libraryQuery });
  readonly setLibraryFilter = (libraryFilter: LibraryFilter): void =>
    this.updateState(
      libraryFilter === 'favorite' ? { libraryFilter: 'all', libraryFavoritesOnly: true } : { libraryFilter },
    );
  readonly setLibraryFavoritesOnly = (libraryFavoritesOnly: boolean): void =>
    this.updateState({ libraryFavoritesOnly });
  readonly setLibrarySort = (librarySort: LibrarySort): void => {
    this.updateState({ librarySort });
    saveLibraryViewPreferences({ librarySort }, this.preferenceStorage);
  };
  readonly setLibraryViewMode = (libraryViewMode: LibraryViewMode): void => {
    this.updateState({ libraryViewMode });
    saveLibraryViewPreferences({ libraryViewMode }, this.preferenceStorage);
  };
  readonly setChapterQuery = (chapterQuery: string): void => this.updateState({ chapterQuery });
  readonly setChapterReadFilter = (chapterReadFilter: ChapterReadFilter): void =>
    this.updateState({ chapterReadFilter });
  readonly setChapterSort = (chapterSort: ChapterSort): void => this.updateState({ chapterSort });
  readonly setOutlineQuery = (outlineQuery: string): void => this.updateState({ outlineQuery });
  readonly setBookTitleDraft = (bookTitleDraft: string): void => this.updateState({ bookTitleDraft });
  readonly setReaderMode = (readerMode: ReaderMode): void => this.updateState({ readerMode });
  readonly setReaderSessionDisplaySeconds = (readerSessionDisplaySeconds: number): void =>
    this.updateState({ readerSessionDisplaySeconds });
  readonly resetReaderSessionTime = (): void =>
    this.updateState({ readerSessionDisplaySeconds: 0, readerSessionCommittedSeconds: 0 });

  private async openNovelForNavigation(
    novel: Novel,
    generation: number,
    prefetched?: { chapters: Chapter[]; readingPosition?: ReadingPosition },
    documentSectionId?: string,
    documentSectionTitle?: string,
    chapterControls?: Pick<BookWorkspaceState, 'chapterQuery' | 'chapterReadFilter' | 'chapterSort'>,
    detailBaseline?: BookWorkspaceAnnotations,
  ): Promise<boolean> {
    const background = !isFixedDocumentFormat(novel.format);
    const annotationTask = this.ports.adjacent.loadBookAnnotations(novel.id).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    let baseline = detailBaseline;
    const [chapters, readingPosition] = await Promise.all([
      prefetched ? Promise.resolve(prefetched.chapters) : this.ports.repository.listChapters(novel.id),
      prefetched ? Promise.resolve(prefetched.readingPosition) : this.ports.repository.getReadingPosition(novel.id),
    ]);
    const applyAnnotations = async () => {
      const result = await annotationTask;
      // Reading another chapter of the same revision still needs these book-wide annotations.
      if (baseline) {
        if (
          this.state.view === 'library' ||
          this.state.selectedNovel?.id !== novel.id ||
          this.state.selectedNovel.activeContentRevisionId !== novel.activeContentRevisionId
        )
          return;
      } else if (!this.navigationIsCurrent(generation)) return;
      if ('value' in result) this.ports.adjacent.applyBookAnnotations(result.value, baseline);
      else this.ports.environment.notify('북마크와 메모를 불러오지 못했습니다.', 'warning');
    };
    if (!background) await applyAnnotations();
    if (!this.navigationIsCurrent(generation)) return false;
    if (background && !baseline) {
      baseline = { bookmarks: [], highlights: [], notes: [] };
      this.ports.adjacent.applyBookAnnotations(baseline);
    }
    const normalizedRequestedTitle = documentSectionTitle
      ? normalizedDocumentSectionTitle(documentSectionTitle)
      : undefined;
    const documentEntryChapter = documentSectionId
      ? (chapters.find((chapter) => chapter.documentSectionId === documentSectionId) ??
        (normalizedRequestedTitle
          ? chapters.find((chapter) => {
              const title = chapter.documentSectionTitle ?? legacyDocumentSectionTitle(chapter);
              return title ? normalizedDocumentSectionTitle(title) === normalizedRequestedTitle : false;
            })
          : undefined))
      : undefined;
    this.updateState({
      remoteReadingPosition: undefined,
      localReadingPosition: readingPosition,
      selectedNovel: novel,
      chapters,
      chapterQuery: '',
      chapterReadFilter: 'all',
      chapterSort: 'asc',
      ...(detailBaseline
        ? {
            chapterQuery: this.state.chapterQuery,
            chapterReadFilter: this.state.chapterReadFilter,
            chapterSort: this.state.chapterSort,
          }
        : chapterControls),
      outlineQuery: '',
      bookTitleDraft: detailBaseline ? this.state.bookTitleDraft : novel.title,
      bookTitleEditing: detailBaseline ? this.state.bookTitleEditing : false,
      fixedDocumentOpenChapterId: documentEntryChapter?.id,
      fixedDocumentOpenRequestVersion: (this.state.fixedDocumentOpenRequestVersion ?? 0) + 1,
    });
    if (background) void applyAnnotations();
    this.updateState({
      currentChapter: isFixedDocumentFormat(novel.format)
        ? (documentEntryChapter ?? chapters.find((chapter) => chapter.id === readingPosition?.chapterId) ?? chapters[0])
        : this.state.currentChapter,
      view: isFixedDocumentFormat(novel.format) ? 'document' : 'chapters',
    });
    return true;
  }

  readonly openNovel = async (
    novel: Novel,
    chapterControls?: Pick<BookWorkspaceState, 'chapterQuery' | 'chapterReadFilter' | 'chapterSort'>,
  ): Promise<void> => {
    await this.navigate(async (generation) => {
      const detail = isFixedDocumentFormat(novel.format) ? undefined : { bookmarks: [], highlights: [], notes: [] };
      if (detail) {
        this.ports.adjacent.applyBookAnnotations(detail);
        this.updateState({
          selectedNovel: novel,
          chapters: [],
          currentChapter: undefined,
          localReadingPosition: undefined,
          remoteReadingPosition: undefined,
          chapterQuery: '',
          chapterReadFilter: 'all',
          chapterSort: 'asc',
          ...chapterControls,
          bookTitleDraft: novel.title,
          bookTitleEditing: false,
          view: 'chapters',
        });
      }
      try {
        await this.openNovelForNavigation(novel, generation, undefined, undefined, undefined, chapterControls, detail);
      } catch (error) {
        if (!detail) throw error;
        if (this.navigationIsCurrent(generation))
          this.ports.environment.notify('회차 정보를 불러오지 못했습니다. 다시 시도해 주세요.', 'warning');
      }
    });
  };

  readonly openDocumentSection = async (
    novel: Novel,
    documentSectionId: string,
    documentSectionTitle?: string,
    preparedChapters?: Chapter[],
    readerOptions?: OpenReaderChapterOptions,
    readBaseline?: ChapterReadBaseline,
  ): Promise<void> => {
    await this.navigate(async (generation) => {
      if (
        preparedChapters &&
        this.state.view === 'reader' &&
        this.state.selectedNovel?.id === novel.id &&
        novel.format === 'txt'
      ) {
        const chapter = preparedChapters.find((entry) => entry.documentSectionId === documentSectionId);
        if (chapter)
          await this.openChapterForNavigation(
            chapter,
            {
              ...readerOptions,
              novel,
              chapters: preparedChapters,
              readBaseline: readBaseline ?? this.captureChapterReadBaseline(novel.id),
            },
            generation,
          );
        return;
      }
      const opened = await this.openNovelForNavigation(
        novel,
        generation,
        undefined,
        documentSectionId,
        documentSectionTitle,
      );
      if (!opened || !this.navigationIsCurrent(generation) || isFixedDocumentFormat(novel.format)) return;
      const chapter = this.state.chapters.find((candidate) => candidate.documentSectionId === documentSectionId);
      if (!chapter) {
        this.ports.environment.notify('선택한 회차를 찾을 수 없습니다. 작품 목록을 새로고침해 주세요.', 'warning');
        return;
      }
      await this.openChapterForNavigation(chapter, { ...readerOptions, novel }, generation);
    }, readerOptions?.navigationSignal);
  };

  readonly captureChapterReadBaseline = (novelId: string): ChapterReadBaseline | undefined => {
    const selected = this.state.selectedNovel;
    return this.state.view === 'reader' && selected?.id === novelId && !selected.deletedAt
      ? {
          session: this.readSession,
          novelId,
          contentRevisionId: selected.activeContentRevisionId,
          chapters: this.state.chapters,
        }
      : undefined;
  };

  private preparedSourceChapters(novel: Novel, chapters: Chapter[], baseline?: ChapterReadBaseline): Chapter[] {
    const current = this.captureChapterReadBaseline(novel.id);
    if (
      !baseline ||
      !current ||
      current.chapters === baseline.chapters ||
      baseline.session !== current.session ||
      baseline.novelId !== novel.id ||
      baseline.contentRevisionId !== novel.activeContentRevisionId ||
      current.contentRevisionId !== novel.activeContentRevisionId
    )
      return chapters;
    const before = new Map(baseline.chapters.map((chapter) => [chapter.id, chapter]));
    const after = new Map(current.chapters.map((chapter) => [chapter.id, chapter]));
    return chapters.map((chapter) => {
      const live = after.get(chapter.id);
      if (
        !live ||
        live.textHash !== chapter.textHash ||
        before.get(chapter.id)?.documentSectionReadAt === live.documentSectionReadAt
      )
        return chapter;
      // Only local changes since the query started supersede this snapshot, including an explicit clear.
      if (
        !live.documentSectionReadAt ||
        !chapter.documentSectionReadAt ||
        live.documentSectionReadAt > chapter.documentSectionReadAt
      )
        return { ...chapter, documentSectionReadAt: live.documentSectionReadAt };
      return chapter;
    });
  }

  private async openChapterForNavigation(
    chapter: Chapter,
    options: BookWorkspaceReaderOpenOptions,
    generation: number,
  ): Promise<boolean> {
    const restore = options.restore ?? false;
    const novel = options.novel ?? this.state.selectedNovel;
    const preparedSource =
      Boolean(options.chapters) && this.state.view === 'reader' && this.state.selectedNovel?.id === novel?.id;
    const flushing = this.ports.transition.flushReaderSession();
    // The viewport captures the old position before replacement; its repository-scoped
    // queue orders it ahead of the new chapter's writes without delaying the body.
    if (preparedSource) void flushing.catch(() => undefined);
    else await flushing;
    if (!this.navigationIsCurrent(generation)) return false;
    this.ports.transition.resetAnalysis();
    if (!options.preserveTTS) this.ports.transition.stopChapterTTS();
    this.updateState({ remoteReadingPosition: undefined });
    const body = novel && this.ports.adjacent.preloadReaderBody?.(novel, chapter, options);
    const preparation = preparedSource
      ? { revision: novel?.activeContentRevisionId ?? chapter.textHash, consume: true }
      : undefined;
    const initialMode = options.listeningMode ? 'listen' : options.initialMode;
    const needsArtifacts =
      options.listeningMode !== 'plain' && (options.preserveTTS || (initialMode && initialMode !== 'read'));
    const [artifacts] = await Promise.all([
      needsArtifacts ? this.ports.adjacent.loadReaderArtifacts(chapter.id, novel?.id, preparation) : undefined,
      options.chapters ? body : undefined,
    ]);
    if (!this.navigationIsCurrent(generation)) return false;
    this.ports.transition.activateChapter(chapter.id);
    const request = this.ports.transition.prepareReaderOpen(chapter.id, {
      restore,
      position: options.position,
      fallbackScrollTop: restore && novel?.lastReadChapterId === chapter.id ? novel.lastReadOffset : 0,
      preserveSearch: options.preserveSearch,
      targetParagraphId: options.targetParagraphId,
      initialMode,
    });
    this.readerArtifactBaseline = undefined;
    if (artifacts) this.ports.adjacent.applyReaderArtifacts(artifacts);
    this.ports.adjacent.resetCorrection();
    this.ports.adjacent.resetAnnotationEditor();
    const chapters =
      preparedSource && novel && options.chapters
        ? this.preparedSourceChapters(novel, options.chapters, options.readBaseline)
        : options.chapters;
    this.updateState({
      currentChapter: chapters?.find((entry) => entry.id === chapter.id) ?? chapter,
      readerOpenRequestVersion: request.sequence,
      ...(chapters ? { selectedNovel: novel, chapters } : {}),
      readerMode: 'read',
      readerProgress: 0,
      readerArtifactsStatus: artifacts ? undefined : 'loading',
      view: 'reader',
    });
    if (!artifacts) this.loadCurrentReaderArtifacts(preparation);
    return true;
  }

  readonly openChapter = async (chapter: Chapter, options: BookWorkspaceReaderOpenOptions = {}): Promise<void> => {
    await this.navigate(
      (generation) => this.openChapterForNavigation(chapter, options, generation),
      options.navigationSignal,
    );
  };

  readonly continueReading = async (novel: Novel | undefined = this.state.selectedNovel): Promise<void> => {
    if (!novel) return;
    const target = novel;
    await this.navigate(async (generation) => {
      let novel = target;
      const [freshNovel, readingPosition] = await Promise.all([
        this.ports.repository.getNovel(novel.id),
        this.ports.repository.getReadingPosition(novel.id),
      ]);
      if (!this.navigationIsCurrent(generation)) return;
      novel = freshNovel ?? novel;
      const chapters =
        this.state.chapters.length > 0 &&
        this.state.selectedNovel?.id === novel.id &&
        this.state.selectedNovel.activeContentRevisionId === novel.activeContentRevisionId
          ? this.state.chapters
          : await this.ports.repository.listChapters(novel.id);
      if (!this.navigationIsCurrent(generation)) return;
      const chapter = selectContinueChapter(chapters, novel, readingPosition);
      if (this.state.selectedNovel?.id !== novel.id) {
        const opened = await this.openNovelForNavigation(novel, generation, { chapters, readingPosition });
        if (!opened) return;
      } else {
        this.updateState({ selectedNovel: novel, chapters, localReadingPosition: readingPosition });
      }
      if (isFixedDocumentFormat(novel.format)) {
        this.updateState({
          currentChapter: chapters.find((candidate) => candidate.id === readingPosition?.chapterId) ?? chapters[0],
          fixedDocumentOpenChapterId: undefined,
          view: 'document',
        });
        return;
      }
      if (chapter) {
        await this.openChapterForNavigation(chapter, { restore: true, novel, position: readingPosition }, generation);
      }
    });
  };

  readonly openChapterFromList = async (chapter: Chapter, restore = false): Promise<void> => {
    await this.navigate(async (generation) => {
      const novel = this.state.selectedNovel;
      const position = restore && novel ? await this.ports.repository.getReadingPosition(novel.id) : undefined;
      if (!this.navigationIsCurrent(generation)) return;
      if (position) this.updateState({ localReadingPosition: position });
      await this.openChapterForNavigation(chapter, { restore, novel, position }, generation);
    });
  };

  readonly returnToChapters = async (): Promise<void> => {
    const generation = await this.leaveReader();
    if (!this.navigationIsCurrent(generation)) return;
    // Position writes are durable before leaving. Metadata can catch up without
    // holding the known chapter list behind another network round trip.
    this.updateState({ view: 'chapters' });
    void this.refreshReturnedNovel(generation);
  };

  private async leaveReader(): Promise<number> {
    const generation = this.beginNavigation();
    this.ports.transition.stopReaderTTS();
    await this.ports.transition.flushReaderSession();
    return generation;
  }

  private async refreshReturnedNovel(generation: number, showChapters = false): Promise<void> {
    if (!this.navigationIsCurrent(generation)) return;
    const selectedNovel = this.state.selectedNovel;
    const freshNovel = selectedNovel
      ? await this.ports.repository.getNovel(selectedNovel.id).catch(() => undefined)
      : undefined;
    if (!this.navigationIsCurrent(generation) || !freshNovel || freshNovel.id !== selectedNovel?.id) return;
    if (freshNovel.deletedAt) {
      this.updateState({
        selectedNovel: freshNovel,
        novels: this.state.novels.map((novel) => (novel.id === freshNovel.id ? freshNovel : novel)),
        chapters: [],
        currentChapter: undefined,
        view: 'library',
      });
      return;
    }
    // A changed revision needs its own chapter list; never pair new metadata
    // with the previous revision's chapters. Failed refreshes leave usable data.
    let content: Pick<BookWorkspaceState, 'chapters' | 'localReadingPosition'> | undefined;
    if (freshNovel.activeContentRevisionId !== selectedNovel.activeContentRevisionId) {
      try {
        const [chapters, localReadingPosition] = await Promise.all([
          this.ports.repository.listChapters(freshNovel.id),
          this.ports.repository.getReadingPosition(freshNovel.id),
        ]);
        content = { chapters, localReadingPosition };
      } catch {
        return;
      }
    }
    if (!this.navigationIsCurrent(generation)) return;
    this.updateState({
      selectedNovel: freshNovel,
      novels: this.state.novels.map((novel) => (novel.id === freshNovel.id ? freshNovel : novel)),
      ...content,
      ...(showChapters ? { view: 'chapters' as const } : {}),
    });
  }

  readonly returnToChaptersAndThen = async (onReturned?: (novel: Novel) => void | Promise<void>): Promise<void> => {
    const generation = await this.leaveReader();
    // Source detail callbacks await freshness, but must not briefly expose a new
    // content revision to the reader that is still displaying the old chapter.
    await this.refreshReturnedNovel(generation, true);
    if (!this.navigationIsCurrent(generation) || this.state.selectedNovel?.deletedAt) return;
    this.updateState({ view: 'chapters' });
    if (this.navigationIsCurrent(generation) && this.state.selectedNovel && onReturned)
      await onReturned(this.state.selectedNovel);
  };

  readonly saveFixedDocumentPage = async (
    pageIndex: number,
    chapter = [...this.state.chapters].sort((left, right) => left.index - right.index)[pageIndex],
    novel = this.state.selectedNovel,
    position?: { readonly fraction: number },
  ): Promise<void> => {
    if (!novel || !chapter || !isFixedDocumentFormat(novel.format)) return;
    const offset = fixedDocumentOffset(position?.fraction);
    const progress = (pageIndex + 1) / Math.max(1, novel.totalChapters);
    try {
      await this.ports.repository.saveReadingPosition({
        novelId: novel.id,
        expectedContentRevisionId: novel.activeContentRevisionId,
        chapterId: chapter.id,
        documentSectionId: chapter.documentSectionId,
        scrollTop: pageIndex,
        chapterProgress: 1,
        paragraphIndex: 1,
        offsetInParagraph: offset,
      });
      const updatedAt = new Date().toISOString();
      // A slow response from the previous book must not replace the new selection.
      if (
        this.state.selectedNovel?.id !== novel.id ||
        this.state.selectedNovel.activeContentRevisionId !== novel.activeContentRevisionId
      )
        return;
      const updatedNovel: Novel = {
        ...this.state.selectedNovel,
        lastReadChapterId: chapter.id,
        lastReadChapterIndex: chapter.index,
        lastReadOffset: pageIndex,
        lastReadProgress: progress,
        lastReadAt: updatedAt,
        updatedAt,
      };
      this.updateState({
        currentChapter: chapter,
        chapters: this.markReadChapters(chapter, updatedAt),
        localReadingPosition: {
          id: `reading_position_${novel.id}`,
          novelId: novel.id,
          chapterId: chapter.id,
          paragraphIndex: 1,
          offsetInParagraph: offset,
          chapterProgress: 1,
          scrollTop: pageIndex,
          deviceId: 'device_local',
          updatedAt,
        },
        selectedNovel: updatedNovel,
        novels: this.state.novels.map((candidate) => (candidate.id === updatedNovel.id ? updatedNovel : candidate)),
      });
      void this.ports.adjacent.refreshAfterLocalMutation('progress');
    } catch (error) {
      this.locationPersistenceFailed(error);
    }
  };

  readonly removeNovel = async (novel: Novel): Promise<void> => {
    // Moving to the trash is undoable from the toast, so only ask when restore is unavailable.
    const confirmed =
      Boolean(this.ports.catalog) || this.ports.environment.confirm(`"${novel.title}"을(를) 휴지통으로 이동할까요?`);
    if (!confirmed) return;
    try {
      await this.ports.repository.deleteNovel(novel.id, novel.metadataRevision ?? 0);
      this.beginNavigation();
      if (this.state.selectedNovel?.id === novel.id) {
        this.updateState({
          selectedNovel: undefined,
          chapters: [],
          currentChapter: undefined,
          localReadingPosition: undefined,
          remoteReadingPosition: undefined,
          view: 'library',
        });
      }
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      this.ports.environment.notify('책을 휴지통으로 이동했습니다.', 'info', {
        label: '실행 취소',
        onSelect: async () => {
          if (!this.ports.catalog) return;
          await this.ports.catalog.restore(novel.id);
          await this.ports.adjacent.refreshNovels();
          await this.ports.adjacent.refreshAfterLocalMutation();
          this.ports.environment.notify('책을 복원했습니다.', 'success');
        },
      });
    } catch {
      this.ports.environment.notify('책을 삭제하지 못했습니다.', 'danger');
    }
  };

  readonly restoreNovel = async (novel: Novel): Promise<void> => {
    if (!this.ports.catalog) {
      this.ports.environment.notify('이 실행 환경에서는 휴지통 복원을 지원하지 않습니다.', 'warning');
      return;
    }
    try {
      await this.ports.catalog.restore(novel.id, novel.metadataRevision ?? 0);
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      this.ports.environment.notify('책을 복원했습니다.', 'success');
    } catch {
      this.ports.environment.notify('책을 복원하지 못했습니다.', 'danger');
    }
  };

  readonly purgeNovel = async (novel: Novel): Promise<void> => {
    if (!this.ports.catalog) return;
    const confirmed = this.ports.environment.confirm(
      `"${novel.title}"을(를) 영구 삭제할까요?\n\n원본 파일, 본문, 읽던 위치와 주석을 복구할 수 없습니다.`,
    );
    if (!confirmed) return;
    try {
      await this.ports.catalog.purge(novel.id, novel.metadataRevision ?? 0);
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      this.ports.environment.notify('책을 영구 삭제했습니다.', 'info');
    } catch {
      this.ports.environment.notify('책을 영구 삭제하지 못했습니다.', 'danger');
    }
  };

  readonly emptyTrash = async (emptyExternalTrash?: () => Promise<number>): Promise<void> => {
    if (!this.ports.catalog && !emptyExternalTrash) return;
    const confirmed = this.ports.environment.confirm(
      '휴지통을 비울까요?\n\n휴지통의 모든 책과 관련 데이터를 복구할 수 없게 됩니다.',
    );
    if (!confirmed) return;
    try {
      const externalCount = (await emptyExternalTrash?.()) ?? 0;
      const count = externalCount + ((await this.ports.catalog?.emptyTrash()) ?? 0);
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      this.ports.environment.notify(`휴지통에서 ${count}권을 영구 삭제했습니다.`, 'info');
    } catch {
      this.ports.environment.notify('휴지통을 비우지 못했습니다.', 'danger');
    }
  };

  readonly toggleFavorite = async (novel: Novel): Promise<void> => {
    const next = { ...novel, favorite: !novel.favorite };
    await this.ports.repository.patchNovelMetadata(novel.id, { favorite: next.favorite });
    await this.ports.adjacent.refreshNovels();
    await this.ports.adjacent.refreshAfterLocalMutation();
    if (this.state.selectedNovel?.id === novel.id) this.setSelectedNovel(next);
  };

  readonly startBookTitleEdit = (): void => {
    if (!this.state.selectedNovel) return;
    this.updateState({ bookTitleDraft: this.state.selectedNovel.title, bookTitleEditing: true });
  };

  readonly cancelBookTitleEdit = (): void => {
    this.updateState({ bookTitleDraft: this.state.selectedNovel?.title ?? '', bookTitleEditing: false });
  };

  readonly saveBookTitle = async (): Promise<void> => {
    const novel = this.state.selectedNovel;
    if (!novel) return;
    const title = this.state.bookTitleDraft.trim();
    if (!title) {
      this.ports.environment.notify('책 제목을 입력하세요.', 'warning');
      return;
    }
    if (title === novel.title) {
      this.updateState({ bookTitleEditing: false });
      return;
    }
    try {
      const nextNovel = { ...novel, title };
      await this.ports.repository.patchNovelMetadata(novel.id, { title });
      const freshNovel = (await this.ports.repository.getNovel(novel.id)) ?? nextNovel;
      if (this.state.selectedNovel?.id === novel.id) {
        this.updateState({ selectedNovel: freshNovel, bookTitleDraft: freshNovel.title, bookTitleEditing: false });
      }
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
    } catch {
      this.ports.environment.notify('책 제목을 저장하지 못했습니다.', 'danger');
    }
  };

  readonly resetBookProgress = async (clearSourceHistory?: () => Promise<void>): Promise<void> => {
    const novel = this.state.selectedNovel;
    const projection = buildBookWorkspaceReadingProjection(this.state);
    if (!novel || (!projection.canResetBookProgress && !clearSourceHistory)) return;
    const confirmed = this.ports.environment.confirm(
      `"${novel.title}"의 읽은 기록을 초기화할까요?\n\n읽음 표시, 이어 읽기 위치와 누적 독서 시간이 지워집니다. 본문, 북마크, 하이라이트, 메모는 유지됩니다.`,
    );
    if (!confirmed) return;
    try {
      await this.ports.transition.flushReaderSession();
      await clearSourceHistory?.();
      await this.ports.repository.clearReadingPosition(novel.id);
      const [freshNovel, readingPosition] = await Promise.all([
        this.ports.repository.getNovel(novel.id),
        this.ports.repository.getReadingPosition(novel.id),
      ]);
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      if (this.state.selectedNovel?.id === novel.id) {
        this.updateState({
          remoteReadingPosition: undefined,
          localReadingPosition: readingPosition,
          selectedNovel: freshNovel ?? novel,
          chapters: this.state.chapters.map((chapter) => ({ ...chapter, documentSectionReadAt: undefined })),
        });
      }
      this.ports.environment.notify('읽은 기록을 초기화했습니다.', 'success');
    } catch (error) {
      await this.handleProgressFailure(
        error,
        '서버에 더 최신 읽은 위치가 있어 초기화하지 않았습니다. 동기화 후 다시 시도하세요.',
        '읽은 위치를 초기화하지 못했습니다.',
      );
    }
  };

  private async saveChapterAsRead(
    chapter: Chapter,
    successMessage: string,
    conflictMessage: string,
    fallbackMessage: string,
  ): Promise<void> {
    const novel = this.state.selectedNovel;
    if (!novel) return;
    try {
      await this.ports.repository.saveReadingPosition({
        novelId: novel.id,
        expectedContentRevisionId: novel.activeContentRevisionId,
        chapterId: chapter.id,
        documentSectionId: chapter.documentSectionId,
        scrollTop: Number.MAX_SAFE_INTEGER,
        chapterProgress: 1,
        paragraphIndex: chapter.paragraphCount,
        offsetInParagraph: 0,
      });
      const [freshNovel, readingPosition] = await Promise.all([
        this.ports.repository.getNovel(novel.id),
        this.ports.repository.getReadingPosition(novel.id),
      ]);
      await this.ports.adjacent.refreshNovels();
      await this.ports.adjacent.refreshAfterLocalMutation();
      if (this.state.selectedNovel?.id === novel.id) {
        this.updateState({
          remoteReadingPosition: undefined,
          localReadingPosition: readingPosition,
          selectedNovel: freshNovel ?? novel,
          chapters: this.markReadChapters(chapter, new Date().toISOString()),
        });
      }
      this.ports.environment.notify(successMessage, 'success');
    } catch (error) {
      await this.handleProgressFailure(error, conflictMessage, fallbackMessage);
    }
  }

  private async handleProgressFailure(error: unknown, conflictMessage: string, fallbackMessage: string): Promise<void> {
    if (this.ports.environment.isMutationConflict(error)) {
      this.ports.environment.notify(conflictMessage, 'warning');
      await this.ports.adjacent.refreshSyncState();
      return;
    }
    this.ports.environment.notify(fallbackMessage, 'danger');
  }

  readonly markBookFinished = async (): Promise<void> => {
    const projection = buildBookWorkspaceReadingProjection(this.state);
    if (!this.state.selectedNovel || !projection.canMarkBookFinished) return;
    const lastChapter = [...this.state.chapters].sort((a, b) => b.index - a.index)[0];
    if (!lastChapter) {
      this.ports.environment.notify('완독 처리할 화를 찾지 못했습니다.', 'warning');
      return;
    }
    await this.saveChapterAsRead(
      lastChapter,
      '완독으로 표시했습니다.',
      '서버에 더 최신 읽기 위치가 있어 완독 처리하지 못했습니다. 동기화 후 다시 시도하세요.',
      '완독 처리하지 못했습니다.',
    );
  };

  readonly renameChapter = async (chapter: Chapter, title: string): Promise<void> => {
    const novel = this.state.selectedNovel;
    if (!novel || chapter.novelId !== novel.id || !this.ports.repository.renameChapter) return;
    await this.ports.repository.renameChapter(novel.id, chapter.id, title, novel.activeContentRevisionId);
    const chapters = await this.ports.repository.listChapters(novel.id);
    if (this.state.selectedNovel?.id === novel.id) this.updateState({ chapters });
    await this.ports.adjacent.refreshAfterLocalMutation();
  };

  readonly markChapterListRead = async (chapter: Chapter, previous: boolean, read = true): Promise<void> => {
    const novel = this.state.selectedNovel;
    if (!novel || chapter.novelId !== novel.id || !this.ports.repository.markChaptersRead) return;
    await this.ports.repository.markChaptersRead(novel.id, chapter.id, previous, novel.activeContentRevisionId, read);
    const chapters = await this.ports.repository.listChapters(novel.id);
    if (this.state.selectedNovel?.id === novel.id) this.updateState({ chapters });
    await this.ports.adjacent.refreshAfterLocalMutation();
  };

  readonly markCurrentChapterRead = async (): Promise<void> => {
    const projection = buildBookWorkspaceReadingProjection(this.state);
    const chapter = projection.currentReadTargetChapter;
    if (!chapter || !projection.canMarkCurrentChapterRead) return;
    await this.saveChapterAsRead(
      chapter,
      `${chapter.index}화를 읽음으로 표시했습니다.`,
      '서버에 더 최신 읽기 위치가 있어 현재 화를 읽음 처리하지 못했습니다. 동기화 후 다시 시도하세요.',
      '현재 화를 읽음 처리하지 못했습니다.',
    );
  };

  readonly openFirstUnreadChapter = async (): Promise<void> => {
    const projection = buildBookWorkspaceReadingProjection(this.state);
    const novel = this.state.selectedNovel;
    if (!novel || !projection.firstUnreadChapter) return;
    const restore = hasNovelReadActivity(novel) && projection.firstUnreadChapter.id === projection.readChapter?.id;
    await this.openChapterFromList(projection.firstUnreadChapter, restore);
  };

  /** Passive scroll observation does not reopen the chapter or interrupt audio. */
  readonly observeReaderChapter = (observed: Chapter): void => {
    const chapter = this.state.chapters.find((candidate) => candidate.id === observed.id);
    if (!chapter || chapter.novelId !== this.state.selectedNovel?.id || this.state.currentChapter?.id === chapter.id)
      return;
    this.updateState({ currentChapter: chapter });
    this.loadCurrentReaderArtifacts();
  };

  private loadCurrentReaderArtifacts(preparation?: { revision: string; consume?: boolean }, retry = false): void {
    const { currentChapter: chapter, selectedNovel: novel } = this.state;
    if (this.state.view !== 'reader' || !chapter) return;
    const baseline = (retry && this.readerArtifactBaseline) || { segments: [], characters: [], voiceProfiles: [] };
    this.readerArtifactBaseline = baseline;
    if (!retry) this.ports.adjacent.applyReaderArtifacts(baseline);
    this.updateState({ readerArtifactsStatus: 'loading' });
    const current = () =>
      this.readerArtifactBaseline === baseline &&
      this.state.view === 'reader' &&
      this.state.currentChapter?.id === chapter.id &&
      this.state.selectedNovel?.id === novel?.id;
    void this.ports.adjacent.loadReaderArtifacts(chapter.id, novel?.id, preparation).then(
      (artifacts) => {
        if (!current()) return;
        this.ports.adjacent.applyReaderArtifacts(artifacts, baseline);
        this.readerArtifactBaseline = undefined;
        this.updateState({ readerArtifactsStatus: undefined });
      },
      () => {
        if (current()) this.updateState({ readerArtifactsStatus: 'failed' });
      },
    );
  }

  readonly retryReaderArtifacts = (): void => {
    if (this.state.readerArtifactsStatus === 'failed') this.loadCurrentReaderArtifacts(undefined, true);
  };

  captureChapterReadCommit(): (chapter: Chapter, contentRevisionId: string | undefined, updatedAt: string) => void {
    const session = this.readSession;
    return (chapter, contentRevisionId, updatedAt) => {
      const novel = this.state.selectedNovel;
      if (
        this.readSession !== session ||
        this.state.view !== 'reader' ||
        !novel ||
        novel.deletedAt ||
        novel.id !== chapter.novelId ||
        novel.activeContentRevisionId !== contentRevisionId
      )
        return;
      const saved = this.state.chapters.find((candidate) => candidate.id === chapter.id);
      if (saved && saved.textHash === chapter.textHash && !saved.documentSectionReadAt)
        this.updateState({ chapters: this.markReadChapters(saved, updatedAt) });
    };
  }

  readonly commitLocation = ({
    novelId,
    chapterId,
    visibleListeningChapterId,
    location,
    bookProgress,
    updatedAt,
  }: BookWorkspaceLocationCommit): void => {
    const novel = this.state.selectedNovel;
    if (!novel || novel.id !== novelId || !this.state.currentChapter) return;
    const chapter =
      chapterId === this.state.currentChapter.id
        ? this.state.currentChapter
        : visibleListeningChapterId === chapterId && location.chapterId === chapterId
          ? this.state.chapters.find((candidate) => candidate.id === chapterId && candidate.novelId === novelId)
          : undefined;
    if (!chapter) return;
    const position: ReadingPosition = {
      id: `reading_position_${novel.id}`,
      novelId: novel.id,
      chapterId: chapter.id,
      paragraphId: location.paragraph?.id,
      paragraphIndex: location.paragraphIndex,
      offsetInParagraph: location.offsetInParagraph ?? 0,
      chapterProgress: location.progress,
      scrollTop: location.scrollTop,
      deviceId: 'device_local',
      updatedAt,
    };
    this.updateState({
      readerProgress: location.progress,
      chapters: this.markReadChapters(chapter, updatedAt),
      localReadingPosition: position,
      selectedNovel: {
        ...novel,
        lastReadChapterId: chapter.id,
        lastReadChapterIndex: chapter.index,
        lastReadOffset: Math.round(location.scrollTop),
        lastReadProgress: bookProgress,
        lastReadParagraphId: location.paragraph?.id,
        updatedAt,
      },
    });
    void this.ports.adjacent.refreshAfterLocalMutation('progress');
  };

  readonly locationPersistenceFailed = (error: unknown): void => {
    if (this.ports.environment.isMutationConflict(error)) {
      this.ports.environment.notify('서버에 더 최신 읽기 위치가 있어 현재 위치를 저장하지 못했습니다.', 'warning');
      this.ports.adjacent.refreshAfterLocationConflict();
      return;
    }
    this.ports.environment.notify(
      error instanceof ReadingPositionSaveError ? error.message : '읽기 위치를 저장하지 못했습니다.',
      'warning',
    );
  };

  private markReadChapters(chapter: Chapter, readAt: string): Chapter[] {
    if (this.state.chapters.find((candidate) => candidate.id === chapter.id)?.documentSectionReadAt) {
      return this.state.chapters;
    }
    return this.state.chapters.map((candidate) =>
      (
        chapter.documentSectionId
          ? candidate.documentSectionId === chapter.documentSectionId
          : candidate.id === chapter.id
      )
        ? { ...candidate, documentSectionReadAt: candidate.documentSectionReadAt ?? readAt }
        : candidate,
    );
  }

  readonly commitSessionTime = (novelId: string, deltaSeconds: number, readAt: string, currentSession = true): void => {
    const applyReadingTime = (novel: Novel): Novel =>
      novel.id === novelId
        ? {
            ...novel,
            readingSeconds: Math.max(0, novel.readingSeconds ?? 0) + deltaSeconds,
            lastReadAt: readAt,
            updatedAt: readAt,
          }
        : novel;
    this.updateState({
      selectedNovel: this.state.selectedNovel ? applyReadingTime(this.state.selectedNovel) : undefined,
      novels: this.state.novels.map(applyReadingTime),
      readerSessionCommittedSeconds:
        currentSession && this.state.selectedNovel?.id === novelId
          ? this.state.readerSessionCommittedSeconds + deltaSeconds
          : this.state.readerSessionCommittedSeconds,
    });
    void this.ports.adjacent.refreshAfterLocalMutation('statistics');
  };
}
