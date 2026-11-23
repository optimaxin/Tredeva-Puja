import { describe, expect, it } from "vitest";
import type { DocumentSummary, PanditApplication } from "@/lib/api/pandit";
import {
  ageOn,
  areaPayload,
  bankPayload,
  checkFile,
  computeMissing,
  educationPayload,
  firstIncompleteStep,
  identityPayload,
  normaliseMissing,
  personalPayload,
  validateArea,
  validateBank,
  validateEducation,
  validateExpertise,
  validateIdentity,
  validatePersonal,
} from "./application";

const doc = (
  kind: DocumentSummary["kind"],
  review: DocumentSummary["review"] = "uploaded",
): DocumentSummary => ({
  id: `d-${kind}`,
  kind,
  mimeType: "image/jpeg",
  sizeBytes: 1000,
  review,
  reviewNote: null,
  uploadedAt: "2026-11-23T00:00:00Z",
});

const blank: PanditApplication = {
  id: "a1",
  status: "pending",
  fullName: null,
  dateOfBirth: null,
  gender: null,
  bio: null,
  education: [],
  experienceYears: null,
  specializations: [],
  languages: [],
  serviceLocation: null,
  serviceRadiusKm: null,
  serviceAddressText: null,
  panLast4: null,
  aadhaarProvided: false,
  isOnline: false,
  reviewNote: null,
  interview: null,
  documents: [],
  bank: null,
  checklist: { complete: false, missing: [] },
  submittedAt: null,
  approvedAt: null,
  createdAt: "2026-11-23T00:00:00Z",
};

const complete: PanditApplication = {
  ...blank,
  fullName: "Ravi Sharma",
  dateOfBirth: "1985-04-02",
  education: [{ degree: "Shastri", institution: "BHU", year: 2006 }],
  experienceYears: 12,
  specializations: ["havan"],
  languages: ["hi"],
  serviceLocation: { latitude: 28.6, longitude: 77.2 },
  serviceRadiusKm: 25,
  panLast4: "234F",
  aadhaarProvided: true,
  documents: [doc("photo"), doc("aadhaar"), doc("pan")],
  bank: {
    accountHolder: "Ravi Sharma",
    bankName: null,
    ifsc: "SBIN0001234",
    last4: "6789",
    status: "unverified",
    statusNote: null,
    updatedAt: "2026-11-23T00:00:00Z",
  },
};

describe("computeMissing / firstIncompleteStep", () => {
  it("a blank application is missing everything and resumes at the first step", () => {
    expect(computeMissing(blank)).toHaveLength(11);
    expect(firstIncompleteStep(blank)).toBe("personal");
  });

  it("a complete application has nothing missing and opens the review step", () => {
    expect(computeMissing(complete)).toEqual([]);
    expect(firstIncompleteStep(complete)).toBe("review");
  });

  it("resumes at the first step with something missing", () => {
    expect(firstIncompleteStep({ ...complete, bank: null })).toBe("bank");
    expect(firstIncompleteStep({ ...complete, languages: [] })).toBe("expertise");
    expect(firstIncompleteStep({ ...complete, serviceLocation: null })).toBe("area");
    expect(firstIncompleteStep({ ...complete, documents: [doc("photo")] })).toBe(
      "identity",
    );
  });

  it("a rejected document does not count as provided", () => {
    expect(
      computeMissing({
        ...complete,
        documents: [doc("photo", "rejected"), doc("aadhaar"), doc("pan")],
      }),
    ).toEqual(["photo"]);
  });

  it("the Aadhaar item needs both the document and the stored number", () => {
    expect(computeMissing({ ...complete, aadhaarProvided: false })).toEqual(["aadhaar"]);
  });
});

describe("normaliseMissing", () => {
  it("maps the server's free-form identifiers onto checklist keys", () => {
    expect(
      normaliseMissing([
        "full_name",
        "photo document",
        "bank account",
        "service_location",
      ]),
    ).toEqual({
      keys: ["fullName", "photo", "bank", "serviceArea"],
      unknown: [],
    });
  });

  it("passes through what it does not recognise", () => {
    expect(normaliseMissing(["bank", "mystery"])).toEqual({
      keys: ["bank"],
      unknown: ["mystery"],
    });
  });
});

describe("validatePersonal", () => {
  const today = new Date("2026-11-24T00:00:00Z");
  const ok = {
    fullName: "Ravi",
    dateOfBirth: "1985-04-02",
    gender: "" as const,
    bio: "",
  };

  it("accepts valid input", () => {
    expect(validatePersonal(ok, today)).toEqual({});
  });

  it("flags required, too long, bad dates and age limits", () => {
    expect(validatePersonal({ ...ok, fullName: "  " }, today).fullName).toBe("required");
    expect(validatePersonal({ ...ok, fullName: "x".repeat(101) }, today).fullName).toBe(
      "tooLong",
    );
    expect(validatePersonal({ ...ok, dateOfBirth: "" }, today).dateOfBirth).toBe(
      "required",
    );
    expect(
      validatePersonal({ ...ok, dateOfBirth: "2026-02-30" }, today).dateOfBirth,
    ).toBe("invalidDate");
    expect(
      validatePersonal({ ...ok, dateOfBirth: "2010-01-01" }, today).dateOfBirth,
    ).toBe("ageRange");
    expect(
      validatePersonal({ ...ok, dateOfBirth: "1920-01-01" }, today).dateOfBirth,
    ).toBe("ageRange");
    expect(validatePersonal({ ...ok, bio: "x".repeat(1001) }, today).bio).toBe("tooLong");
  });

  it("age is exactly 18 on the birthday", () => {
    expect(ageOn("2008-11-24", today)).toBe(18);
    expect(ageOn("2008-11-25", today)).toBe(17);
  });

  it("payload trims and nulls an empty bio", () => {
    expect(
      personalPayload({ ...ok, fullName: " Ravi ", gender: "male", bio: "  " }),
    ).toEqual({
      fullName: "Ravi",
      dateOfBirth: "1985-04-02",
      gender: "male",
      bio: null,
    });
  });
});

describe("validateIdentity", () => {
  it("requires numbers only while none are stored", () => {
    const none = { aadhaarProvided: false, panProvided: false };
    expect(validateIdentity({ aadhaarNumber: "", panNumber: "" }, none)).toEqual({
      aadhaarNumber: "required",
      panNumber: "required",
    });
    const stored = { aadhaarProvided: true, panProvided: true };
    expect(validateIdentity({ aadhaarNumber: "", panNumber: "" }, stored)).toEqual({});
  });

  it("checks formats and ignores spaces and hyphens in the Aadhaar number", () => {
    const none = { aadhaarProvided: false, panProvided: false };
    expect(
      validateIdentity(
        { aadhaarNumber: "1234 5678 9012", panNumber: "abcde1234f" },
        none,
      ),
    ).toEqual({});
    expect(
      validateIdentity({ aadhaarNumber: "1234", panNumber: "ABCDE12345" }, none),
    ).toEqual({
      aadhaarNumber: "aadhaar",
      panNumber: "pan",
    });
  });

  it("payload sends cleaned numbers and omits blanks", () => {
    expect(
      identityPayload({ aadhaarNumber: "1234-5678-9012", panNumber: " abcde1234f " }),
    ).toEqual({
      aadhaarNumber: "123456789012",
      panNumber: "ABCDE1234F",
    });
    expect(identityPayload({ aadhaarNumber: "", panNumber: "" })).toEqual({});
  });
});

describe("validateEducation", () => {
  const today = new Date("2026-11-24T00:00:00Z");
  const entry = { degree: "Shastri", institution: "BHU", year: "2006" };

  it("needs at least one entry and the years of experience", () => {
    const r = validateEducation({ entries: [], experienceYears: "" }, today);
    expect(r.fields).toEqual({ entries: "atLeastOne", experienceYears: "required" });
  });

  it("checks every entry", () => {
    const r = validateEducation(
      {
        entries: [entry, { degree: "", institution: "x", year: "1900" }],
        experienceYears: "81",
      },
      today,
    );
    expect(r.entries[0]).toEqual({});
    expect(r.entries[1]).toEqual({ degree: "required", year: "year" });
    expect(r.fields.experienceYears).toBe("experience");
  });

  it("rejects a future year", () => {
    expect(
      validateEducation(
        { entries: [{ ...entry, year: "2030" }], experienceYears: "3" },
        today,
      ).entries[0].year,
    ).toBe("year");
  });

  it("limits to 10 entries", () => {
    const eleven = Array.from({ length: 11 }, () => entry);
    expect(
      validateEducation({ entries: eleven, experienceYears: "3" }, today).fields.entries,
    ).toBe("tooMany");
  });

  it("payload converts numbers", () => {
    expect(educationPayload({ entries: [entry], experienceYears: "12" })).toEqual({
      education: [{ degree: "Shastri", institution: "BHU", year: 2006 }],
      experienceYears: 12,
    });
  });
});

describe("validateExpertise / validateArea", () => {
  it("needs at least one of each and respects the caps", () => {
    expect(validateExpertise({ specializations: [], languages: [] })).toEqual({
      specializations: "atLeastOne",
      languages: "atLeastOne",
    });
    expect(
      validateExpertise({
        specializations: Array.from({ length: 31 }, (_, i) => `s${i}`),
        languages: Array.from({ length: 11 }, (_, i) => `l${i}`),
      }),
    ).toEqual({ specializations: "tooMany", languages: "tooMany" });
    expect(validateExpertise({ specializations: ["havan"], languages: ["hi"] })).toEqual(
      {},
    );
  });

  it("area needs a pin and a 1..100 km radius", () => {
    const base = { latitude: 28.6, longitude: 77.2, radiusKm: "25", addressText: "" };
    expect(validateArea(base)).toEqual({});
    expect(validateArea({ ...base, latitude: null })).toEqual({ location: "required" });
    expect(validateArea({ ...base, radiusKm: "0" }).radiusKm).toBe("radius");
    expect(validateArea({ ...base, radiusKm: "101" }).radiusKm).toBe("radius");
    expect(validateArea({ ...base, radiusKm: "2.5" }).radiusKm).toBe("radius");
    expect(areaPayload(base)).toEqual({
      serviceLocation: { latitude: 28.6, longitude: 77.2 },
      serviceRadiusKm: 25,
      serviceAddressText: null,
    });
  });
});

describe("validateBank", () => {
  const ok = {
    accountHolder: "Ravi Sharma",
    accountNumber: "123456789012",
    confirmAccountNumber: "123456789012",
    ifsc: "sbin0001234",
    bankName: "",
  };

  it("accepts a valid new account (IFSC case-insensitive)", () => {
    expect(validateBank(ok, null)).toEqual({});
    expect(bankPayload(ok)).toEqual({
      accountHolder: "Ravi Sharma",
      accountNumber: "123456789012",
      ifsc: "SBIN0001234",
    });
  });

  it("flags bad numbers, mismatches and bad IFSC", () => {
    expect(
      validateBank({ ...ok, accountNumber: "12", confirmAccountNumber: "12" }, null)
        .accountNumber,
    ).toBe("accountNumber");
    expect(
      validateBank({ ...ok, confirmAccountNumber: "123456789013" }, null)
        .confirmAccountNumber,
    ).toBe("mismatch");
    expect(validateBank({ ...ok, ifsc: "SBIN1001234" }, null).ifsc).toBe("ifsc");
  });

  it("an existing account may keep its number only while holder and IFSC are unchanged", () => {
    const existing = { accountHolder: "Ravi Sharma", ifsc: "SBIN0001234" };
    const keep = { ...ok, accountNumber: "", confirmAccountNumber: "" };
    expect(validateBank(keep, existing)).toEqual({});
    expect(validateBank({ ...keep, ifsc: "HDFC0001234" }, existing)).toEqual({
      accountNumber: "reenter",
    });
    expect(validateBank({ ...keep, accountHolder: "Someone Else" }, existing)).toEqual({
      accountNumber: "reenter",
    });
    expect(validateBank(keep, null).accountNumber).toBe("accountNumber");
  });
});

describe("checkFile", () => {
  it("accepts the four allowed types up to 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "application/pdf"]) {
      expect(checkFile({ type, size: 1024 })).toBeNull();
    }
    expect(checkFile({ type: "image/jpeg", size: 5 * 1024 * 1024 })).toBeNull();
  });

  it("rejects other types, empty and oversized files", () => {
    expect(checkFile({ type: "image/gif", size: 10 })).toBe("type");
    expect(checkFile({ type: "text/html", size: 10 })).toBe("type");
    expect(checkFile({ type: "image/png", size: 0 })).toBe("empty");
    expect(checkFile({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).toBe("size");
  });
});
