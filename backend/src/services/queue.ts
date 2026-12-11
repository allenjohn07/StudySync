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

// Live recording pieces have their own line, so a word spoken in class appears in a second or two even while a
// summary or a set of flashcards is being written. The speech model is already loaded in whisper-server, so this
// costs no extra memory; the two only share the GPU for the moment a piece takes. Pieces still run one at a time,
// in order, so a finished piece always lands after the previews of it.
let live: Promise<unknown> = Promise.resolve();

export function enqueueLive<T>(job: () => Promise<T>): Promise<T> {
  const result = live.then(job);
  live = result.catch(() => undefined);
  return result;
}

/** Resolves once every live piece sent so far has been transcribed (a summary waits for this). */
export const liveIdle = () => live.then(() => undefined);
