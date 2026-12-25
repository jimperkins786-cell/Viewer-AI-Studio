import { useRef, useSyncExternalStore } from 'react';
import type { StoreApi } from 'zustand';

/**
 * Hook that returns the store's state and redraws the component only when a value it actually
 * read has changed. `derived` names getters (memoized, no arguments) whose result counts as a
 * value: calling one while drawing makes the component follow what it returns.
 */
export function createTrackedHook<S extends object>(store: StoreApi<S>, derived: Array<keyof S & string>) {
  const derivedNames = new Set<string>(derived);

  class Tracker {
    state = store.getState();
    readonly keys = new Set<string>();
    readonly results = new Map<string, unknown>();
    readonly getters = new Map<string, () => unknown>();
    readonly view: S = new Proxy({} as S, {
      get: (_target, prop) => {
        if (typeof prop !== 'string') return undefined;
        if (derivedNames.has(prop)) return this.getterFor(prop);
        this.keys.add(prop);
        return (this.state as Record<string, unknown>)[prop];
      },
    });
    version = 0;

    getterFor(name: string) {
      let getter = this.getters.get(name);
      if (!getter) {
        getter = () => {
          const value = callGetter(store.getState(), name);
          this.results.set(name, value);
          return value;
        };
        this.getters.set(name, getter);
      }
      return getter;
    }

    snapshot = () => {
      const next = store.getState();
      if (next !== this.state) {
        const prev = this.state as Record<string, unknown>;
        let changed = false;
        for (const key of this.keys) {
          if (!Object.is(prev[key], (next as Record<string, unknown>)[key])) {
            changed = true;
            break;
          }
        }
        if (!changed) {
          for (const [name, value] of this.results) {
            if (callGetter(next, name) !== value) {
              changed = true;
              break;
            }
          }
        }
        this.state = next;
        if (changed) this.version += 1;
      }
      return this.version;
    };
  }

  return function useTracked(): S {
    const ref = useRef<Tracker | null>(null);
    ref.current ||= new Tracker();
    useSyncExternalStore(store.subscribe, ref.current.snapshot);
    return ref.current.view;
  };
}

function callGetter(state: object, name: string): unknown {
  return (state as Record<string, () => unknown>)[name]();
}
