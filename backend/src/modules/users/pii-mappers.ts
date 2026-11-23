import { PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type {
  AddressRecord,
  FamilyMemberRecord,
  NewAddress,
  AddressPatch,
} from './repositories/records.js';
import type { AddressResponse, FamilyMemberResponse } from './dto/schemas.js';

type AddressInputFields = {
  label?: string;
  line1?: string;
  line2?: string | null;
  landmark?: string | null;
  city?: string;
  state?: string;
  pincode?: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean;
};

/** Copies only the fields present on `input`, encrypting the PII ones. */
export function toAddressPatch(crypto: PiiCrypto, input: AddressInputFields): AddressPatch {
  const patch: AddressPatch = {};
  if (input.label !== undefined) patch.label = input.label;
  if (input.line1 !== undefined)
    patch.line1Enc = crypto.encrypt(PII_FIELDS.addressLine1, input.line1);
  if (input.line2 !== undefined)
    patch.line2Enc = crypto.encryptNullable(PII_FIELDS.addressLine2, input.line2);
  if (input.landmark !== undefined)
    patch.landmarkEnc = crypto.encryptNullable(PII_FIELDS.addressLandmark, input.landmark);
  if (input.city !== undefined) patch.city = input.city;
  if (input.state !== undefined) patch.state = input.state;
  if (input.pincode !== undefined) patch.pincode = input.pincode;
  if (input.latitude !== undefined) patch.latitude = input.latitude;
  if (input.longitude !== undefined) patch.longitude = input.longitude;
  if (input.isDefault !== undefined) patch.isDefault = input.isDefault;
  return patch;
}

export function toNewAddress(
  crypto: PiiCrypto,
  input: Required<AddressInputFields>,
  isDefault: boolean,
): NewAddress {
  return toAddressPatch(crypto, { ...input, isDefault }) as NewAddress;
}

export function toAddressResponse(crypto: PiiCrypto, rec: AddressRecord): AddressResponse {
  return {
    id: rec.id,
    label: rec.label,
    line1: crypto.decrypt(PII_FIELDS.addressLine1, rec.line1Enc),
    line2: crypto.decryptNullable(PII_FIELDS.addressLine2, rec.line2Enc),
    landmark: crypto.decryptNullable(PII_FIELDS.addressLandmark, rec.landmarkEnc),
    city: rec.city,
    state: rec.state,
    pincode: rec.pincode,
    latitude: rec.latitude,
    longitude: rec.longitude,
    isDefault: rec.isDefault,
    createdAt: rec.createdAt.toISOString(),
  };
}

export function toFamilyMemberResponse(rec: FamilyMemberRecord): FamilyMemberResponse {
  return {
    id: rec.id,
    name: rec.name,
    relation: rec.relation,
    gotra: rec.gotra,
    dateOfBirth: rec.dateOfBirth,
    nakshatra: rec.nakshatra,
    createdAt: rec.createdAt.toISOString(),
  };
}
