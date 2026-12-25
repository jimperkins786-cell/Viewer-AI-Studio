/**
 * Reddit now and then leaves one request hanging while the same request sent again is answered at once.
 * So a slow or dropped one is sent a second time, and whichever answers first counts.
 * An answer that says no (an error with a status) is an answer, and is not asked again.
 */
export function askTwice<T>(run: () => Promise<T>, patienceMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let second = false;
    let open = 0;
    let done = false;
    const finish = (act: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      act();
    };
    const go = () => {
      open += 1;
      run().then(
        (value) => finish(() => resolve(value)),
        (err: Error & { status?: number }) => {
          open -= 1;
          if (err?.status) finish(() => reject(err));
          else if (!second) again();
          else if (open === 0) finish(() => reject(err));
        },
      );
    };
    const again = () => {
      if (second || done) return;
      second = true;
      go();
    };
    const timer = setTimeout(again, patienceMs);
    go();
  });
}

/** A signal that gives up after a while, where the browser knows how. */
export const giveUpAfter = (ms: number): AbortSignal | undefined =>
  typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
