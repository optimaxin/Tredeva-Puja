import { describe, expect, it } from "vitest";
import { completedAt, reviewClosesAt, reviewPromptFor } from "./window";

const ev = (toStatus: string, at: string) => ({
  event: "x",
  fromStatus: null,
  toStatus,
  at,
  reason: null,
});

describe("review prompt", () => {
  const events = [
    ev("confirmed", "2026-11-01T10:00:00Z"),
    ev("completed", "2026-11-10T10:00:00Z"),
  ];
  it("offers a review inside the 14 day window and not after", () => {
    expect(
      reviewPromptFor({ status: "completed", events }, new Date("2026-11-20T00:00:00Z")),
    ).toBe("write");
    expect(
      reviewPromptFor({ status: "completed", events }, new Date("2026-11-24T10:00:01Z")),
    ).toBe("closed");
  });
  it("shows the existing review once reviewed and nothing before completion", () => {
    expect(reviewPromptFor({ status: "reviewed", events }, new Date())).toBe("view");
    expect(reviewPromptFor({ status: "in_progress", events: [] }, new Date())).toBe(
      "none",
    );
  });
  it("still lets the server decide when the completion time is unknown", () => {
    expect(reviewPromptFor({ status: "completed", events: [] }, new Date())).toBe(
      "write",
    );
    expect(completedAt({ events: [] })).toBeNull();
    expect(reviewClosesAt({ events })?.toISOString()).toBe("2026-11-24T10:00:00.000Z");
  });
});
