import type { HiringDocumentRecord, HiringRecord } from './repositories/records.js';

export interface HiringChecklist {
  complete: boolean;
  /**
   * Stable keys the frontend maps to copy (never rename), in this order: fullName, phone, email,
   * dateOfBirth, gender, photo, aadhaar, pan, education, experience, specializations, languages,
   * travel, schedule, consent. `travel` is missing until both travel questions are answered and, for
   * someone who travels outside their city, the radius is given.
   * `aadhaar` and `pan` stay missing until BOTH the document and the number are on file.
   */
  missing: string[];
}

export function buildHiringChecklist(
  a: HiringRecord,
  docs: HiringDocumentRecord[],
): HiringChecklist {
  const has = (kind: HiringDocumentRecord['kind']) => docs.some((d) => d.kind === kind);
  const missing: string[] = [];
  if (!a.fullName?.trim()) missing.push('fullName');
  if (!a.phoneEnc) missing.push('phone');
  if (!a.emailEnc) missing.push('email');
  if (!a.dateOfBirth) missing.push('dateOfBirth');
  if (!a.gender) missing.push('gender');
  if (!has('photo')) missing.push('photo');
  if (!has('aadhaar') || !a.aadhaarHash) missing.push('aadhaar');
  if (!has('pan') || !a.panHash) missing.push('pan');
  if (a.education.length === 0) missing.push('education');
  if (a.experienceYears === null) missing.push('experience');
  if (a.specializations.length === 0) missing.push('specializations');
  if (a.languages.length === 0) missing.push('languages');
  if (
    a.travelOutsideCity === null ||
    a.travelOutsideIndia === null ||
    (a.travelOutsideCity && a.travelRadiusKm === null)
  ) {
    missing.push('travel');
  }
  if (a.weeklyAvailability.length === 0) missing.push('schedule');
  if (!a.consentAcceptedAt) missing.push('consent');
  return { complete: missing.length === 0, missing };
}
