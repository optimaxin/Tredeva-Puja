import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import hi from "../../../messages/hi.json";
import {
  adminCanAssign,
  adminCanCancel,
  badgeVariantFor,
  BOOKING_STATUSES,
  isBookingStatus,
  isTerminalStatus,
  STATUS_TONE,
} from "./status";

describe("booking statuses", () => {
  it("knows exactly the twelve contract statuses", () => {
    expect([...BOOKING_STATUSES]).toEqual([
      "created",
      "payment_pending",
      "confirmed",
      "pandit_assigned",
      "pandit_en_route",
      "pandit_arrived",
      "in_progress",
      "completed",
      "reviewed",
      "cancelled",
      "refunded",
      "failed",
    ]);
  });

  it("has a label in English and Hindi, and a tone, for every status", () => {
    for (const status of BOOKING_STATUSES) {
      expect(en.booking.status[status]).toBeTruthy();
      expect(hi.booking.status[status]).toBeTruthy();
      expect(STATUS_TONE[status]).toBeDefined();
      expect(badgeVariantFor(status)).toBeTruthy();
    }
    expect(Object.keys(en.booking.status).sort()).toEqual([...BOOKING_STATUSES].sort());
    expect(Object.keys(hi.booking.status).sort()).toEqual([...BOOKING_STATUSES].sort());
  });

  it("colours money trouble red, finished good news green, waiting amber", () => {
    expect(badgeVariantFor("failed")).toBe("error");
    expect(badgeVariantFor("completed")).toBe("success");
    expect(badgeVariantFor("payment_pending")).toBe("warning");
    expect(badgeVariantFor("cancelled")).toBe("neutral");
  });

  it("treats reviewed, cancelled, refunded and failed as terminal", () => {
    const terminal = BOOKING_STATUSES.filter(isTerminalStatus);
    expect(terminal).toEqual(["reviewed", "cancelled", "refunded", "failed"]);
  });

  it("recognises only real statuses", () => {
    expect(isBookingStatus("confirmed")).toBe(true);
    expect(isBookingStatus("nonsense")).toBe(false);
    expect(isBookingStatus(undefined)).toBe(false);
  });

  it("limits admin assign to confirmed and admin cancel to pre-start states", () => {
    expect(BOOKING_STATUSES.filter(adminCanAssign)).toEqual(["confirmed"]);
    expect(adminCanCancel("confirmed")).toBe(true);
    expect(adminCanCancel("in_progress")).toBe(false);
    expect(adminCanCancel("cancelled")).toBe(false);
  });
});
