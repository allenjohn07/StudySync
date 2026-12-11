// Whisper and the language model are heavy: run one job at a time, in the order they arrive, so they never compete
// for memory (a 16 GB machine holds one comfortably, not both at full tilt). Shared by sessions, uploads, documents
// and study tools.
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

export function enqueue<T>(job: () => Promise<T>): Promise<T> {
  waiting++;
  const result = queue.then(job).finally(() => waiting--);
  queue = result.catch(() => undefined);
  return result;
}

/** Jobs queued or running (for the status shown in the app). */
export const queueLength = () => waiting;
