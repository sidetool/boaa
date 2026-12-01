import { randomUuid } from '../../utils/random-uuid';
import { readNavigationViewState, rememberNavigationViewState } from '../navigation/navigation-view-state';
import { readDiscoverySelection, saveDiscoverySelection, type DiscoverySelection } from './use-discovery-selection';
import type { DiscoverySection } from './discovery-config';

export const discoverySourceDestinationKey = (scope: string) => `discovery-source-destination:${scope}`;

/** Explicit source-list entry gets fresh controls; list/cover caches still use the shared request identity. */
export interface DiscoverySourceDestination extends DiscoverySection {
  query?: string;
}
export interface DiscoveryLocation extends DiscoverySelection {
  scope: string;
  destination?: DiscoverySourceDestination;
}
export function captureDiscoveryLocation(scope: string): DiscoveryLocation {
  const selected = readNavigationViewState(`discovery-tab:${scope}`, () => readDiscoverySelection(scope).selected);
  const quickSource = readNavigationViewState(
    `discovery-quick:${scope}`,
    () => readDiscoverySelection(scope).quickSource,
  );
  const destination = readNavigationViewState<DiscoverySourceDestination>(discoverySourceDestinationKey(scope));
  return {
    scope,
    selected,
    quickSource,
    destination: quickSource && quickSource === destination?.sourceId ? destination : undefined,
  };
}

const listeners = new Set<(location: DiscoveryLocation) => void>();

export function subscribeDiscoverySourceDestination(listener: (location: DiscoveryLocation) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function restoreDiscoveryLocation(location: DiscoveryLocation) {
  const { scope, selected, quickSource, destination } = location;
  rememberNavigationViewState(discoverySourceDestinationKey(scope), destination);
  rememberNavigationViewState(`discovery-quick:${scope}`, quickSource);
  rememberNavigationViewState(`discovery-tab:${scope}`, selected);
  saveDiscoverySelection(scope, { selected, quickSource });
  for (const listener of listeners) listener(location);
}

export function rememberDiscoverySourceDestination(scope: string, section: DiscoverySection, query?: string) {
  const destination: DiscoverySourceDestination = { ...section, query, id: `source-destination:${randomUuid()}` };
  restoreDiscoveryLocation({ ...captureDiscoveryLocation(scope), quickSource: section.sourceId, destination });
  return destination;
}
