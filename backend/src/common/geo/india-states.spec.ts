import { INDIA_STATES, canonicalState } from './india-states.js';

describe('INDIA_STATES', () => {
  it('has 36 unique entries (28 states + 8 union territories)', () => {
    expect(INDIA_STATES).toHaveLength(36);
    expect(new Set(INDIA_STATES).size).toBe(36);
  });

  it.each(INDIA_STATES.map((s) => [s]))('%s canonicalises to itself', (state) => {
    expect(canonicalState(state)).toBe(state);
  });
});

describe('canonicalState', () => {
  it.each([
    ['Orissa', 'Odisha'],
    ['Uttaranchal', 'Uttarakhand'],
    ['Pondicherry', 'Puducherry'],
    ['Jammu & Kashmir', 'Jammu and Kashmir'],
    ['Andaman & Nicobar Islands', 'Andaman and Nicobar Islands'],
    ['Dadra & Nagar Haveli', 'Dadra and Nagar Haveli and Daman and Diu'],
    ['Daman & Diu', 'Dadra and Nagar Haveli and Daman and Diu'],
    ['NCT of Delhi', 'Delhi'],
    ['New Delhi', 'Delhi'],
    ['Telengana', 'Telangana'],
    ['  maharashtra ', 'Maharashtra'],
    ['TAMIL   NADU', 'Tamil Nadu'],
    ['West-Bengal', 'West Bengal'],
  ])('%s -> %s', (input, expected) => {
    expect(canonicalState(input)).toBe(expected);
  });

  it.each([['Atlantis'], [''], ['   '], ['MH'], ['India']])('%j -> null', (input) => {
    expect(canonicalState(input)).toBeNull();
  });

  it('returns null for null and undefined', () => {
    expect(canonicalState(null)).toBeNull();
    expect(canonicalState(undefined)).toBeNull();
  });
});
