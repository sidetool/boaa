import { WebStoragePanel } from './WebStoragePanel';
import { WebOfflinePanel } from './WebOfflinePanel';
import { WebBackupStatus } from './WebLibraryNotice';

export function WebDataSettings() {
  return (
    <>
      <WebOfflinePanel />
      <WebStoragePanel />
      <WebBackupStatus />
    </>
  );
}
