/** Retry timing for the offline queues. Pure: randomness and the clock are injected so tests are deterministic. */

export interface BackoffState {
  /** Consecutive failed attempts since the last success. */
  attempts: number;
  /** Epoch ms before which no attempt should be made (0 = go now). */
  nextAt: number;
}

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  /** Returns [0,1). */
  rand?: () => number;
}

export const initialBackoff: BackoffState = { attempts: 0, nextAt: 0 };

/** Exponential delay with "equal jitter": half fixed, half random, capped at maxMs. */
export function backoffDelay(attempts: number, opts: BackoffOptions = {}): number {
  const base = opts.baseMs ?? 5_000;
  const max = opts.maxMs ?? 5 * 60_000;
  const rand = opts.rand ?? Math.random;
  const exp = Math.min(max, base * 2 ** Math.max(0, attempts - 1));
  return Math.round(exp / 2 + (exp / 2) * rand());
}

export function onFailure(state: BackoffState, now: number, opts?: BackoffOptions): BackoffState {
  const attempts = state.attempts + 1;
  return { attempts, nextAt: now + backoffDelay(attempts, opts) };
}

export const onSuccess = (): BackoffState => initialBackoff;

export const canAttempt = (state: BackoffState, now: number): boolean => now >= state.nextAt;
