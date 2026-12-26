/** Holds one immutable state object and tells the subscribers when it is replaced. */
export function createStore<S extends object>(initial: S) {
  let state = initial;
  const listeners = new Set<(state: S) => void>();
  return {
    get: () => state,
    /** Values equal to the current ones do not count as a change. */
    set(patch: Partial<S>) {
      if ((Object.keys(patch) as (keyof S)[]).every((key) => Object.is(state[key], patch[key]))) return;
      state = { ...state, ...patch };
      for (const cb of [...listeners]) cb(state);
    },
    subscribe(cb: (state: S) => void) {
      listeners.add(cb);
      cb(state);
      return () => void listeners.delete(cb);
    },
  };
}
