import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

export function useViewportAspect(): number {
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth / Math.max(1, window.innerHeight),
    () => 16 / 9,
  );
}
