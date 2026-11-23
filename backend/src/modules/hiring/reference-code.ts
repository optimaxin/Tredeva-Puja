import { randomInt } from 'node:crypto';
import {
  REFERENCE_CHARSET,
  REFERENCE_PATTERN,
  REFERENCE_PREFIX,
  REFERENCE_RANDOM_LENGTH,
} from './constants.js';

/** `TP-7KQ2M9`: random, unambiguous, not guessable enough to be a credential (the token is). */
export function generateReferenceCode(): string {
  let s = '';
  for (let i = 0; i < REFERENCE_RANDOM_LENGTH; i++) {
    s += REFERENCE_CHARSET[randomInt(REFERENCE_CHARSET.length)];
  }
  return `${REFERENCE_PREFIX}-${s}`;
}

/** Uppercases and trims; returns null when the shape is wrong. */
export function normalizeReference(input: string): string | null {
  const v = input.trim().toUpperCase();
  return REFERENCE_PATTERN.test(v) ? v : null;
}
