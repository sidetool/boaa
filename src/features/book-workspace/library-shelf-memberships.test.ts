import { expect, it, vi } from 'vitest';
import { libraryShelfMemberships, linkedBookShelves } from './library-shelf-memberships';

it('preserves a streamed shelf assignment after download and counts each local membership once', () => {
  const local = [{ bookId: 'downloaded', shelfId: 'normal' }];
  const works = [
    { id: 'stream', shelfIds: ['normal'] },
    { id: 'mixed', localBookId: 'downloaded', shelfIds: ['normal', 'other'] },
    { id: 'same-book', localBookId: 'downloaded', shelfIds: ['other'] },
    { id: 'trash', deletedAt: 'now', shelfIds: ['normal'] },
  ];
  expect(libraryShelfMemberships(local, works)).toEqual([
    { bookId: 'downloaded', shelfId: 'normal' },
    { bookId: 'external:stream', shelfId: 'normal' },
    { bookId: 'downloaded', shelfId: 'other' },
  ]);
});

it('lets the book editor see and remove every shelf the downloaded book inherits from live subscriptions', async () => {
  const works = [
    { id: 'mixed', localBookId: 'downloaded', shelfIds: ['normal', 'other'] },
    { id: 'same-book', localBookId: 'downloaded', shelfIds: ['other'] },
    { id: 'trash', localBookId: 'downloaded', deletedAt: 'now', shelfIds: ['trashed'] },
    { id: 'stream', shelfIds: ['normal'] },
  ];
  const setMembership = vi.fn(async () => undefined);
  const linked = linkedBookShelves(works, setMembership);
  expect(linked.shelfIds('downloaded')).toEqual(['normal', 'other']);
  await linked.detach!('downloaded', 'other');
  expect(setMembership.mock.calls).toEqual([
    ['mixed', 'other', false],
    ['same-book', 'other', false],
  ]);
  expect(linkedBookShelves(works).detach).toBeUndefined();
});
