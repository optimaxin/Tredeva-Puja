import { describe, expect, it } from "vitest";
import { PANDIT_STATUSES } from "@/lib/pandit-constants";
import {
  adminActionsFor,
  buildTransitionInput,
  isHttpsUrl,
  NOTE_REQUIRED,
  PANDIT_ACTIONS,
  validateTransition,
} from "./transitions";

const NOW = new Date("2026-11-24T10:00:00Z");
const empty = { note: "", scheduledAt: "", meetUrl: "" };

describe("adminActionsFor", () => {
  it("matches the contract's table", () => {
    expect(adminActionsFor("pending")).toEqual([]);
    expect(adminActionsFor("documents_submitted")).toEqual([
      "request_changes",
      "schedule_interview",
      "reject",
    ]);
    expect(adminActionsFor("interview_scheduled")).toEqual([
      "schedule_interview",
      "pass_interview",
      "reject",
    ]);
    expect(adminActionsFor("trial_puja")).toEqual(["approve", "reject"]);
    expect(adminActionsFor("approved")).toEqual(["suspend", "deactivate"]);
    expect(adminActionsFor("suspended")).toEqual(["reinstate", "deactivate"]);
    expect(adminActionsFor("rejected")).toEqual(["reopen"]);
    expect(adminActionsFor("deactivated")).toEqual([]);
  });

  it("every action is reachable from at least one status", () => {
    for (const action of PANDIT_ACTIONS) {
      expect(PANDIT_STATUSES.some((s) => adminActionsFor(s).includes(action))).toBe(true);
    }
  });
});

describe("validateTransition", () => {
  it("requires a note exactly where the contract says", () => {
    expect([...NOTE_REQUIRED].sort()).toEqual(
      ["deactivate", "reject", "reopen", "request_changes", "suspend"].sort(),
    );
    for (const action of PANDIT_ACTIONS) {
      if (action === "schedule_interview") continue;
      const errors = validateTransition(action, empty, NOW);
      expect(errors.note).toBe(NOTE_REQUIRED.has(action) ? "required" : undefined);
    }
  });

  it("rejects a whitespace-only note and one over 1000 characters", () => {
    expect(validateTransition("reject", { ...empty, note: "   " }, NOW).note).toBe(
      "required",
    );
    expect(
      validateTransition("reject", { ...empty, note: "x".repeat(1001) }, NOW).note,
    ).toBe("tooLong");
    expect(
      validateTransition("reject", { ...empty, note: "x".repeat(1000) }, NOW),
    ).toEqual({});
  });

  it("needs a future time and an https link to schedule an interview", () => {
    expect(validateTransition("schedule_interview", empty, NOW)).toEqual({
      scheduledAt: "required",
      meetUrl: "required",
    });
    expect(
      validateTransition(
        "schedule_interview",
        {
          note: "",
          scheduledAt: "2026-11-24T09:00",
          meetUrl: "http://meet.google.com/x",
        },
        new Date("2026-11-24T09:30"),
      ),
    ).toEqual({ scheduledAt: "past", meetUrl: "invalid" });
    expect(
      validateTransition(
        "schedule_interview",
        {
          note: "",
          scheduledAt: "2026-11-25T09:00",
          meetUrl: "https://meet.google.com/abc-defg",
        },
        new Date("2026-11-24T09:30"),
      ),
    ).toEqual({});
  });

  it("isHttpsUrl", () => {
    expect(isHttpsUrl("https://meet.google.com/x")).toBe(true);
    expect(isHttpsUrl("http://x.test")).toBe(false);
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpsUrl("not a url")).toBe(false);
  });
});

describe("buildTransitionInput", () => {
  it("trims the note and omits empty fields", () => {
    expect(buildTransitionInput("approve", { ...empty, note: "  " })).toEqual({
      action: "approve",
    });
    expect(buildTransitionInput("reject", { ...empty, note: " blurry " })).toEqual({
      action: "reject",
      note: "blurry",
    });
  });

  it("sends an ISO instant for the interview", () => {
    const input = buildTransitionInput("schedule_interview", {
      note: "",
      scheduledAt: "2026-11-25T09:00",
      meetUrl: " https://meet.google.com/abc ",
    });
    expect(input).toMatchObject({
      action: "schedule_interview",
      meetUrl: "https://meet.google.com/abc",
    });
    expect((input as { scheduledAt: string }).scheduledAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T.*Z$/,
    );
  });
});
