// Guards a periodic refresh so that overlapping triggers (interval, window
// focus and visibilitychange often fire together) run the task at most once.

export type PollGateOptions = {
  /** Ignore triggers within this many ms of the previous start (unless forced). */
  minIntervalMs?: number;
  /** Skip while this returns true (e.g. a punch is in progress). */
  isBlocked?: () => boolean;
  now?: () => number;
};

export function createPollGate(task: () => Promise<void>, { minIntervalMs = 5000, isBlocked = () => false, now = () => Date.now() }: PollGateOptions = {}) {
  let running = false;
  let lastStart = Number.NEGATIVE_INFINITY;
  return {
    /** Runs the task unless it is already running, blocked, or ran too recently. Returns whether it ran. */
    async trigger({ force = false }: { force?: boolean } = {}): Promise<boolean> {
      if (running || isBlocked()) return false;
      if (!force && now() - lastStart < minIntervalMs) return false;
      running = true;
      lastStart = now();
      try { await task(); } finally { running = false; }
      return true;
    },
    get running() { return running; }
  };
}
