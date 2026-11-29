import { describe, expect, it } from "vitest";
import {
  bankProblems,
  emptyBankDraft,
  isoToIstLocal,
  istLocalToIso,
  missingStepsFromDetails,
  parseSlugList,
  rangeDaysInclusive,
  settlementRangeProblem,
  slugify,
  toBankInput,
} from "./admin-form";

const good = {
  holderName: "Shri Example Mandir Trust",
  ifsc: "sbin0001234",
  accountNumber: "123456789012",
  confirmAccountNumber: "123456789012",
};

describe("bank form", () => {
  it("accepts a complete form and normalises it", () => {
    expect(bankProblems(good)).toEqual([]);
    expect(
      toBankInput({ ...good, holderName: "  Trust ", accountNumber: " 123456789012 " }),
    ).toEqual({
      holderName: "Trust",
      ifsc: "SBIN0001234",
      accountNumber: "123456789012",
    });
  });
  it("lists every problem", () => {
    expect(bankProblems(emptyBankDraft)).toEqual(["holder", "ifsc", "account"]);
    expect(bankProblems({ ...good, ifsc: "SBIN1001234" })).toEqual(["ifsc"]);
    expect(
      bankProblems({ ...good, accountNumber: "1234", confirmAccountNumber: "1234" }),
    ).toEqual(["account"]);
    expect(bankProblems({ ...good, confirmAccountNumber: "123456789013" })).toEqual([
      "confirm",
    ]);
  });
});

describe("TEMPLE_NOT_READY details", () => {
  it("reads the missing steps and ignores anything else", () => {
    expect(
      missingStepsFromDetails({ missing: ["bank_verified", "video_verified"] }),
    ).toEqual(["bank_verified", "video_verified"]);
    expect(missingStepsFromDetails({ steps: ["trust_document"] })).toEqual([
      "trust_document",
    ]);
    expect(missingStepsFromDetails({ missing: [1, null, "x"] })).toEqual(["x"]);
    expect(missingStepsFromDetails(undefined)).toEqual([]);
    expect(missingStepsFromDetails("x")).toEqual([]);
  });
});

describe("IST date times", () => {
  it("converts an IST wall clock time to an instant and back", () => {
    expect(istLocalToIso("2026-12-01T06:30")).toBe("2026-12-01T01:00:00.000Z");
    expect(isoToIstLocal("2026-12-01T01:00:00.000Z")).toBe("2026-12-01T06:30");
    expect(istLocalToIso("")).toBeNull();
    expect(istLocalToIso("2026-13-45T99:99")).toBeNull();
  });
});

describe("settlement range", () => {
  it("counts days inclusively and caps the range at 92 days", () => {
    expect(rangeDaysInclusive("2026-11-01", "2026-11-01")).toBe(1);
    expect(rangeDaysInclusive("2026-11-01", "2026-11-30")).toBe(30);
    expect(rangeDaysInclusive("2026-11-02", "2026-11-01")).toBeNull();
    expect(settlementRangeProblem("2026-09-01", "2026-11-30")).toBeNull(); // 91 days
    expect(settlementRangeProblem("2026-09-01", "2026-12-02")).toBe("tooLong"); // 93
    expect(settlementRangeProblem("2026-01-01", "2026-12-01")).toBe("tooLong");
    expect(settlementRangeProblem("", "2026-12-01")).toBe("invalid");
    expect(settlementRangeProblem("2026-12-02", "2026-12-01")).toBe("invalid");
  });
  it("allows exactly 92 days", () => {
    expect(rangeDaysInclusive("2026-09-01", "2026-12-01")).toBe(92);
    expect(settlementRangeProblem("2026-09-01", "2026-12-01")).toBeNull();
  });
});

describe("small helpers", () => {
  it("parses slug lists and builds slugs", () => {
    expect(parseSlugList("Shiva, hanuman ,, shiva")).toEqual(["shiva", "hanuman"]);
    expect(slugify("Kashi Vishwanath Mandir!")).toBe("kashi-vishwanath-mandir");
  });
});
