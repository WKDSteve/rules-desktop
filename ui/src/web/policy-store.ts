// Where the data classes of a chosen folder are kept: in the browser, under the id the list of folders used before gives
// the folder. They are the person's word about this device, so they do not go into the folder (the hub keeps its
// `sources.json` outside of the vault for the same reason), and a folder the browser cannot remember has none.

import type { KeyValue } from 'appkit-web/folder';
import { parsePolicy, SourcePolicy } from './classes';

const keyOf = (folder: string): string => `sources:${folder}`;

export class PolicyStore {
  private readonly kv: KeyValue;
  constructor(kv: KeyValue) {
    this.kv = kv;
  }

  /** The classes of a folder. What is missing, broken or cannot be read releases nothing: no class at all. */
  async load(folder: string | null): Promise<SourcePolicy> {
    if (folder === null) return SourcePolicy.NONE;
    let kept: unknown;
    try {
      kept = await this.kv.get(keyOf(folder));
    } catch {
      return SourcePolicy.NONE;
    }
    if (typeof kept !== 'string') return SourcePolicy.NONE;
    const policy = parsePolicy(kept);
    return typeof policy === 'string' ? SourcePolicy.NONE : policy;
  }

  /** Keep the classes of a folder. Throws when the browser does not keep them. */
  async save(folder: string, policy: SourcePolicy): Promise<void> {
    await this.kv.put(keyOf(folder), policy.toText());
  }

  async forget(folder: string): Promise<void> {
    await this.kv.put(keyOf(folder), null);
  }
}
