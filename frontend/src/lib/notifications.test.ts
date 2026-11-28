import { describe, expect, it } from "vitest";
import { notificationHref } from "./notifications";

const n = (template: string, data: Record<string, unknown> = {}) => ({ template, data });

describe("notificationHref", () => {
  it("sends admin notifications to the admin pages", () => {
    expect(notificationHref(n("trust_flag_high", { bookingId: "b1" }), false)).toBe(
      "/admin/trust",
    );
    expect(
      notificationHref(n("dispatch_manual_needed", { bookingId: "b1" }), false),
    ).toBe("/admin/dispatch");
  });
  it("sends an offer to the jobs screen", () => {
    expect(notificationHref(n("offer_new", { bookingId: "b1" }), true)).toBe(
      "/pandit/jobs",
    );
  });
  it("opens the pandit's job or the customer's booking by audience", () => {
    expect(
      notificationHref(
        n("booking_assigned", { bookingId: "b1", audience: "pandit" }),
        false,
      ),
    ).toBe("/pandit/jobs/b1");
    expect(
      notificationHref(
        n("booking_assigned", { bookingId: "b1", audience: "customer" }),
        false,
      ),
    ).toBe("/account/bookings/b1");
    expect(notificationHref(n("pandit_en_route", { bookingId: "b1" }), false)).toBe(
      "/account/bookings/b1",
    );
  });
  it("routes chat and call by who sent them", () => {
    expect(
      notificationHref(
        n("chat_message", { bookingId: "b1", fromRole: "customer" }),
        false,
      ),
    ).toBe("/pandit/jobs/b1");
    expect(
      notificationHref(n("call_incoming", { bookingId: "b1", fromRole: "pandit" }), true),
    ).toBe("/account/bookings/b1");
  });
  it("has no link without a booking", () => {
    expect(notificationHref(n("booking_started"), false)).toBeNull();
  });
});
