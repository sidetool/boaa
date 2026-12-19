import { googleVaultAdapter } from '../cloud-vault/google/google-vault-adapter';
import { detectPlatformRuntime } from './runtime';

export const platformCloudVaultProvider = detectPlatformRuntime().kind === 'browser' ? googleVaultAdapter : undefined;
