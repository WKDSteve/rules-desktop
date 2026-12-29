// What does not add up in the rule set, as the engine and the hub reported it while loading: the overview lists it, the
// status bar counts it.

import type { HubSources } from './api';
import type { Snapshot } from './contract';
import { unclassifiedCount } from './sources';

export function findingsOf(snapshot: Snapshot | null, sources: HubSources | null) {
  const loadErrors = snapshot?.load_errors ?? [];
  const unknownGates = (snapshot?.gates ?? []).filter((g) => (g.unknown?.length ?? 0) > 0);
  const unclassified = unclassifiedCount(sources);
  // The files without a class are one finding, however many they are.
  return { loadErrors, unknownGates, unclassified, count: loadErrors.length + unknownGates.length + (unclassified > 0 ? 1 : 0) };
}
