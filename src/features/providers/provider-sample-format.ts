import { nativeProviderCatalog, loadNativeLocalProviderSettings } from '../../providers/native-provider-catalog';
import { createProviderSettingsDraft } from '../../providers/provider-settings-ui';

export type ProviderSampleFormat = 'mp3' | 'wav' | 'pcm' | 'ogg' | 'opus' | 'aac' | 'flac';

export function normalizeProviderSampleFormat(value: unknown): ProviderSampleFormat {
  return typeof value === 'string' && ['mp3', 'wav', 'pcm', 'ogg', 'opus', 'aac', 'flac'].includes(value)
    ? (value as ProviderSampleFormat)
    : 'mp3';
}

export function createProviderControllerInitialState(nativeMode: boolean) {
  if (!nativeMode) return { bundle: undefined, catalog: undefined, drafts: {} } as const;
  const bundle = loadNativeLocalProviderSettings();
  const catalog = nativeProviderCatalog();
  return {
    bundle,
    catalog,
    drafts: {
      llm_labeling: createProviderSettingsDraft(bundle.llmLabeling, catalog.aiProviders),
      tts_synthesis: createProviderSettingsDraft(bundle.ttsSynthesis, catalog.ttsProviders),
    },
  } as const;
}
