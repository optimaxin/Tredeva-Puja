import { INDIA_STATES } from '../../../common/geo/india-states.js';
import {
  createAddressSchema,
  createFamilyMemberSchema,
  updateAddressSchema,
  updateFamilyMemberSchema,
  updateMeSchema,
} from './schemas.js';

const validAddress = {
  label: 'Home',
  line1: '12 MG Road',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411001',
};

describe('address schemas', () => {
  it('applies defaults and trims', () => {
    expect(createAddressSchema.parse({ ...validAddress, label: '  Home ' })).toEqual({
      ...validAddress,
      line2: null,
      landmark: null,
      latitude: null,
      longitude: null,
      isDefault: false,
    });
  });

  it('turns blank optional text into null', () => {
    expect(createAddressSchema.parse({ ...validAddress, line2: '  ', landmark: '' })).toMatchObject(
      {
        line2: null,
        landmark: null,
      },
    );
  });

  it.each([
    ['pincode starting with 0', { pincode: '011001' }],
    ['short pincode', { pincode: '4110' }],
    ['alphabetic pincode', { pincode: 'ABCDEF' }],
    ['empty label', { label: ' ' }],
    ['label too long', { label: 'x'.repeat(41) }],
    ['line1 too long', { line1: 'x'.repeat(201) }],
    ['landmark too long', { landmark: 'x'.repeat(121) }],
    ['latitude out of range', { latitude: 91, longitude: 10 }],
    ['longitude out of range', { latitude: 10, longitude: 181 }],
    ['latitude without longitude', { latitude: 10 }],
    ['longitude without latitude', { longitude: 10 }],
    ['latitude null with longitude set', { latitude: null, longitude: 10 }],
    ['unknown field', { hacker: true }],
    ['isDefault not boolean', { isDefault: 'yes' }],
  ])('rejects %s', (_label, over) => {
    expect(createAddressSchema.safeParse({ ...validAddress, ...over }).success).toBe(false);
  });

  it.each(INDIA_STATES.map((state) => [state]))('accepts the state %s', (state) => {
    expect(createAddressSchema.safeParse({ ...validAddress, state }).success).toBe(true);
    expect(updateAddressSchema.safeParse({ state }).success).toBe(true);
  });

  it.each([
    ['abbreviation', 'MH'],
    ['lowercase', 'maharashtra'],
    ['old name', 'Orissa'],
    ['trailing space', 'Maharashtra '],
    ['ampersand spelling', 'Jammu & Kashmir'],
    ['free text', 'Atlantis'],
    ['empty', ''],
  ])('rejects a non-canonical state (%s)', (_label, state) => {
    expect(createAddressSchema.safeParse({ ...validAddress, state }).success).toBe(false);
    expect(updateAddressSchema.safeParse({ state }).success).toBe(false);
  });

  it('accepts boundary coordinates and both-null', () => {
    expect(
      createAddressSchema.safeParse({ ...validAddress, latitude: -90, longitude: 180 }).success,
    ).toBe(true);
    expect(
      createAddressSchema.safeParse({ ...validAddress, latitude: null, longitude: null }).success,
    ).toBe(true);
  });

  it('update schema is partial but rejects empty bodies and half coordinates', () => {
    expect(updateAddressSchema.safeParse({ label: 'Work' }).success).toBe(true);
    expect(updateAddressSchema.safeParse({}).success).toBe(false);
    expect(updateAddressSchema.safeParse({ latitude: 10 }).success).toBe(false);
    expect(updateAddressSchema.safeParse({ latitude: null, longitude: null }).success).toBe(true);
  });
});

describe('family member schemas', () => {
  const valid = { name: 'Sita', relation: 'mother' };

  it('applies defaults', () => {
    expect(createFamilyMemberSchema.parse(valid)).toEqual({
      ...valid,
      gotra: null,
      dateOfBirth: null,
      nakshatra: null,
    });
  });

  it.each([
    ['bad relation', { relation: 'cousin' }],
    ['empty name', { name: '' }],
    ['name too long', { name: 'x'.repeat(101) }],
    ['gotra too long', { gotra: 'x'.repeat(61) }],
    ['nakshatra too long', { nakshatra: 'x'.repeat(41) }],
    ['malformed date', { dateOfBirth: '01-05-1960' }],
    ['impossible date', { dateOfBirth: '2021-02-30' }],
    ['future date', { dateOfBirth: '2999-01-01' }],
    ['ancient date', { dateOfBirth: '1800-01-01' }],
  ])('rejects %s', (_label, over) => {
    expect(createFamilyMemberSchema.safeParse({ ...valid, ...over }).success).toBe(false);
  });

  it('update schema rejects empty bodies', () => {
    expect(updateFamilyMemberSchema.safeParse({}).success).toBe(false);
    expect(updateFamilyMemberSchema.safeParse({ dateOfBirth: null }).success).toBe(true);
  });
});

describe('updateMeSchema', () => {
  it('accepts displayName 1..80 and locale en|hi', () => {
    expect(updateMeSchema.parse({ displayName: ' Asha ' })).toEqual({ displayName: 'Asha' });
    expect(updateMeSchema.safeParse({ locale: 'hi' }).success).toBe(true);
  });

  it.each([
    {},
    { displayName: '' },
    { displayName: 'x'.repeat(81) },
    { locale: 'fr' },
    { email: 'a@b.c' },
  ])('rejects %j', (body) => {
    expect(updateMeSchema.safeParse(body).success).toBe(false);
  });
});
