import { randomInt } from 'node:crypto';
import { TEMP_PASSWORD_LENGTH } from './constants.js';

const UPPER = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const LOWER = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALL = UPPER + LOWER + DIGITS;

const pick = (set: string): string => set[randomInt(set.length)] as string;

/**
 * A readable temporary password: no ambiguous characters (I l O 0 1), crypto-random, always at
 * least one upper-case letter, one lower-case letter and one digit. Never log or store it.
 */
export function generateTemporaryPassword(length = TEMP_PASSWORD_LENGTH): string {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (chars.length < length) chars.push(pick(ALL));
  // Fisher-Yates with crypto randomness so the guaranteed characters are not always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
  }
  return chars.join('');
}
