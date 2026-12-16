// Pure autosave plumbing, kept apart from the session so it can be tested
// in Node with fake promises: a serial queue (saves never overlap, so a
// slow save cannot finish after a newer one and resurrect stale state)
// and a failure gate (the user is told once, not on every keystroke).

/**
 * Runs asynchronous tasks one at a time, in the order they were queued.
 * A task that rejects does not block the tasks queued behind it; the
 * rejection is delivered to that task's caller only.
 */
export class SerialQueue {
  private tail: Promise<void> | null = null;
  private pending: Promise<void> | null = null;

  run(task: () => Promise<void>): Promise<void> {
    const previous = this.tail ?? Promise.resolve();
    const result = previous.then(task);
    // the chain itself never rejects, so one failure cannot poison the rest
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Like run(), but calls made while a coalesced task is still waiting its
   * turn share that task instead of queueing another one: the waiting task
   * reads the state when it starts, so it already covers those calls. A
   * call made while the task is running queues a fresh one, so the latest
   * state is always saved by somebody.
   */
  runCoalesced(task: () => Promise<void>): Promise<void> {
    if (this.pending) return this.pending;
    const result = this.run(async () => {
      this.pending = null;
      await task();
    });
    this.pending = result;
    return result;
  }
}

/**
 * Reports the first failure of a streak and stays quiet until a success
 * resets it: a full disk should produce one visible warning, not a toast
 * after every edit, and a later failure after recovery warns again.
 */
export class FailureGate {
  private reported = false;

  /** True exactly once per failure streak: the caller should warn now. */
  shouldReport(): boolean {
    if (this.reported) return false;
    this.reported = true;
    return true;
  }

  /** A success ends the streak; the next failure will be reported again. */
  reset(): void {
    this.reported = false;
  }
}
