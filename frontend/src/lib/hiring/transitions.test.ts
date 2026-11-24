import { describe, expect, it } from "vitest";
import { HIRING_STATUSES, type HiringStatus } from "@/lib/api/hiring";
import {
  buildHiringTransition,
  hiringActionsFor,
  NOTE_REQUIRED,
  validateHiringTransition,
} from "./transitions";

const now = new Date("2026-11-23T10:00:00Z");

describe("hiring actions by status", () => {
  it("offers the right buttons at each stage", () => {
    const table: Record<HiringStatus, string[]> = {
      draft: [],
      submitted: ["request_changes", "schedule_interview", "reject"],
      changes_requested: [],
      interview_scheduled: ["schedule_interview", "pass", "reject"],
      passed: ["reject"],
      rejected: ["reopen"],
      account_created: [],
    };
    for (const status of HIRING_STATUSES) {
      expect(hiringActionsFor(status), status).toEqual(table[status]);
    }
  });

  it("asks for a note on request_changes, reject and reopen only", () => {
    expect([...NOTE_REQUIRED].sort()).toEqual(["reject", "reopen", "request_changes"]);
  });
});

describe("validation", () => {
  const base = { note: "", scheduledAt: "", meetUrl: "" };

  it("requires the note where the rules say so", () => {
    expect(validateHiringTransition("reject", base, now)).toEqual({ note: "required" });
    expect(
      validateHiringTransition("request_changes", { ...base, note: "  " }, now),
    ).toEqual({
      note: "required",
    });
    expect(validateHiringTransition("pass", base, now)).toEqual({});
    expect(
      validateHiringTransition("reject", { ...base, note: "x".repeat(1001) }, now),
    ).toEqual({
      note: "tooLong",
    });
  });

  it("checks the interview slot and an https meeting link", () => {
    expect(validateHiringTransition("schedule_interview", base, now)).toEqual({
      scheduledAt: "required",
      meetUrl: "https",
    });
    expect(
      validateHiringTransition(
        "schedule_interview",
        {
          note: "",
          scheduledAt: "2026-11-22T10:00",
          meetUrl: "http://meet.google.com/x",
        },
        now,
      ),
    ).toEqual({ scheduledAt: "past", meetUrl: "https" });
    expect(
      validateHiringTransition(
        "schedule_interview",
        {
          note: "",
          scheduledAt: "2026-12-01T10:00",
          meetUrl: "https://meet.google.com/x",
        },
        now,
      ),
    ).toEqual({});
  });
});

describe("payload", () => {
  it("sends only what the action needs", () => {
    expect(
      buildHiringTransition("pass", { note: "", scheduledAt: "x", meetUrl: "y" }),
    ).toEqual({
      action: "pass",
    });
    expect(
      buildHiringTransition("reject", {
        note: " not a fit ",
        scheduledAt: "",
        meetUrl: "",
      }),
    ).toEqual({
      action: "reject",
      note: "not a fit",
    });
    const input = buildHiringTransition("schedule_interview", {
      note: "",
      scheduledAt: "2026-12-01T10:00",
      meetUrl: " https://meet.google.com/x ",
    });
    expect(input.action).toBe("schedule_interview");
    expect(input.meetUrl).toBe("https://meet.google.com/x");
    expect(input.scheduledAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
  });
});
