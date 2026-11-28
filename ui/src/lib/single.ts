/**
 * A handler of the page that writes is called once per request: while its own call with the same arguments is still
 * on its way (a double click on Create, Enter pressed twice), the second call does nothing, so one click is one
 * request. A write of another handler, or of the same one for something else, is not held back by it: that one waits
 * for the write on its way (`App.write`) instead of being dropped.
 */
export function single<A extends unknown[]>(run: (...args: A) => Promise<unknown>): (...args: A) => Promise<void> {
  const busy = new Set<string>();
  return async (...args: A): Promise<void> => {
    const key = JSON.stringify(args);
    if (busy.has(key)) return;
    busy.add(key);
    try {
      await run(...args);
    } finally {
      busy.delete(key);
    }
  };
}
