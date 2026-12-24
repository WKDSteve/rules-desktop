// The one Trusted Types policy of the page's own code (`require-trusted-types-for 'script'` and `trusted-types` in the
// policy of the single file, web/pack.mjs): the address of the engine's worker. It is no way to turn a string into a
// script: only the address of a blob made here a moment earlier passes. Without Trusted Types the string goes as it is.

export const POLICY_NAME = 'rules-web';

interface Rules {
  createScriptURL(url: string): string;
}

export interface TrustHost {
  trustedTypes?: { createPolicy(name: string, rules: Rules): Rules };
}

/** The `workerUrl` of `startBlobWorker`. A policy name can be taken once, so a page calls this once. */
export function workerTrust(host: TrustHost): (blob: Blob, urls: Pick<typeof URL, 'createObjectURL'>) => string {
  const made = new Set<string>();
  const policy = host.trustedTypes?.createPolicy(POLICY_NAME, {
    createScriptURL(url) {
      if (!made.has(url)) throw new TypeError('trusted types: this address is not a blob the page just made');
      return url;
    },
  });
  return (blob, urls) => {
    const url = urls.createObjectURL(blob);
    made.add(url);
    return policy ? policy.createScriptURL(url) : url;
  };
}
