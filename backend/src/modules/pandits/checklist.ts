import type { BankRecord, DocumentRecord, PanditRecord } from './repositories/records.js';

export interface Checklist {
  complete: boolean;
  /**
   * Stable keys the frontend maps to copy (never rename): fullName, dateOfBirth, photo, aadhaar,
   * pan, education, experience, specializations, languages, serviceArea, bank. `aadhaar` and `pan`
   * are missing until BOTH the document and the number are on file.
   */
  missing: string[];
}

/** The same rules gate `submit` (409 APPLICATION_INCOMPLETE) and drive the wizard's progress. */
export function buildChecklist(
  p: PanditRecord,
  docs: DocumentRecord[],
  bank: BankRecord | null,
): Checklist {
  const has = (kind: DocumentRecord['kind']) => docs.some((d) => d.kind === kind);
  const missing: string[] = [];
  if (!p.fullName?.trim()) missing.push('fullName');
  if (!p.dateOfBirth) missing.push('dateOfBirth');
  if (!has('photo')) missing.push('photo');
  if (!has('aadhaar') || !p.aadhaarHash) missing.push('aadhaar');
  if (!has('pan') || !p.panHash) missing.push('pan');
  if (p.education.length === 0) missing.push('education');
  if (p.experienceYears === null) missing.push('experience');
  if (p.specializations.length === 0) missing.push('specializations');
  if (p.languages.length === 0) missing.push('languages');
  if (p.serviceLatitude === null || p.serviceLongitude === null || p.serviceRadiusKm === null) {
    missing.push('serviceArea');
  }
  if (!bank) missing.push('bank');
  return { complete: missing.length === 0, missing };
}
