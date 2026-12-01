import { useMemo } from 'react';
import type { ShelfMembership } from '../../domain/types';
import type {
  ExternalSourceController,
  ExternalSourceLibraryWork,
} from '../external-sources/useExternalSourceController';
import { externalSelectionId } from '../library/library-batch';
import type { LinkedBookShelves } from '../library/useMetadataEditorDraft';

/** Keep streamed shelf assignments visible when a work gains downloaded chapters. */
export function libraryShelfMemberships(
  local: readonly Pick<ShelfMembership, 'bookId' | 'shelfId'>[],
  works: readonly Pick<ExternalSourceLibraryWork, 'id' | 'localBookId' | 'shelfIds' | 'deletedAt'>[],
): readonly Pick<ShelfMembership, 'bookId' | 'shelfId'>[] {
  const pairs = new Map(local.map((item) => [JSON.stringify([item.bookId, item.shelfId]), item]));
  for (const work of works) {
    if (work.deletedAt) continue;
    const bookId = work.localBookId ?? externalSelectionId(work.id);
    for (const shelfId of work.shelfIds ?? [])
      if (!pairs.has(JSON.stringify([bookId, shelfId])))
        pairs.set(JSON.stringify([bookId, shelfId]), { bookId, shelfId });
  }
  return [...pairs.values()];
}

export function linkedBookShelves(
  works: readonly Pick<ExternalSourceLibraryWork, 'id' | 'localBookId' | 'shelfIds' | 'deletedAt'>[],
  setMembership?: (workId: string, shelfId: string, included: boolean) => Promise<void>,
): LinkedBookShelves {
  const linked = (bookId: string) => works.filter((work) => work.localBookId === bookId && !work.deletedAt);
  return {
    shelfIds: (bookId) => [...new Set(linked(bookId).flatMap((work) => work.shelfIds ?? []))],
    detach: setMembership
      ? async (bookId, shelfId) => {
          for (const work of linked(bookId))
            if (work.shelfIds?.includes(shelfId)) await setMembership(work.id, shelfId, false);
        }
      : undefined,
  };
}

export function useLinkedBookShelves(
  sources: Pick<ExternalSourceController, 'libraryWorks' | 'updateLibraryMetadata'>,
): LinkedBookShelves {
  const { libraryWorks, updateLibraryMetadata } = sources;
  return useMemo(
    () =>
      linkedBookShelves(
        libraryWorks,
        updateLibraryMetadata
          ? (id, shelfId, included) => updateLibraryMetadata(id, { shelfMembership: { shelfId, included } })
          : undefined,
      ),
    [libraryWorks, updateLibraryMetadata],
  );
}
