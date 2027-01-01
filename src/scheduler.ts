/**
 * Runs `scan` repeatedly, waiting `gapMs` after each run finishes before starting
 * the next, so a slow scan can never overlap itself. Returns a stop function.
 */
export function startScanLoop(
  scan: () => Promise<void>,
  gapMs: number,
  onError: (error: unknown) => void = () => {},
): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const run = async (): Promise<void> => {
    try {
      await scan();
    } catch (error) {
      onError(error);
    }
    if (!stopped) {
      timer = setTimeout(() => void run(), gapMs);
    }
  };

  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
