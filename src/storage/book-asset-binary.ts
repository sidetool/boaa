import { BOOK_ASSET_STORES, type StoredBookAssetBlob } from './book-asset-schema';
import { transactionDone } from './indexeddb-transaction';

const blobSupport = new WeakMap<IDBDatabase, Promise<boolean>>();

async function probeBlobStorage(db: IDBDatabase): Promise<void> {
  // Book asset keys are strings. Both operations commit together, leaving no probe record.
  const tx = db.transaction(BOOK_ASSET_STORES.blobs, 'readwrite');
  const store = tx.objectStore(BOOK_ASSET_STORES.blobs);
  store.add({ id: 0, blob: new Blob(['x']) });
  store.delete(0);
  await transactionDone(tx);
}

export function canStoreBookAssetBlobs(db: IDBDatabase): Promise<boolean> {
  let pending = blobSupport.get(db);
  if (!pending) {
    pending = probeBlobStorage(db).then(
      () => true,
      (error: unknown) => {
        // A nonpersistent WebKit store can accept bytes while rejecting Blob/File objects.
        if (
          error instanceof DOMException &&
          error.name === 'UnknownError' &&
          /Error preparing Blob\/File data to be stored in object store/i.test(error.message)
        )
          return false;
        blobSupport.delete(db);
        throw error;
      },
    );
    blobSupport.set(db, pending);
  }
  return pending;
}

// Convert before the caller opens a transaction, which could otherwise auto-commit during the read.
export async function prepareBookAssetBlob(db: IDBDatabase, blob: Blob): Promise<Blob | ArrayBuffer> {
  return (await canStoreBookAssetBlobs(db)) ? blob : blob.arrayBuffer();
}

export function readBookAssetBlob(stored: StoredBookAssetBlob): Blob {
  return stored.blob instanceof Blob ? stored.blob : new Blob([stored.blob], { type: stored.contentType });
}
