import { describe, expect, it } from "vitest";
import { adminDetail } from "@/components/bookings/test-utils";
import { adminAddressText, refundableSummary, shortId } from "./admin-view";

describe("adminAddressText", () => {
  it("drops the [hidden] street lines the backend sends and keeps city, state and pincode", () => {
    expect(adminAddressText(adminDetail().address)).toBe(
      "Varanasi, Uttar Pradesh 221001",
    );
  });

  it("keeps real lines when they are present", () => {
    const address = { ...adminDetail().address!, line1: "12 Temple Road", line2: null };
    expect(adminAddressText(address)).toBe(
      "12 Temple Road, Varanasi, Uttar Pradesh 221001",
    );
  });

  it("is null for an online booking without an address", () => {
    expect(adminAddressText(null)).toBeNull();
  });
});

describe("shortId", () => {
  it("is the first UUID segment", () => {
    expect(shortId("c5d1f0aa-1111-4222-8333-444455556666")).toBe("c5d1f0aa");
  });
});

describe("refundableSummary", () => {
  const paid = [{ status: "captured", amountPaise: 100000 }];

  it("is captured minus refunds that hold money", () => {
    expect(
      refundableSummary(paid, [
        { status: "processed", amountPaise: 30000 },
        { status: "pending_approval", amountPaise: 20000 },
      ]),
    ).toEqual({ capturedPaise: 100000, remainingPaise: 50000 });
  });

  it("ignores failed and rejected refunds and unpaid attempts", () => {
    expect(
      refundableSummary(
        [
          ...paid,
          { status: "failed", amountPaise: 999 },
          { status: "created", amountPaise: 5 },
        ],
        [
          { status: "failed", amountPaise: 40000 },
          { status: "rejected", amountPaise: 10000 },
        ],
      ),
    ).toEqual({ capturedPaise: 100000, remainingPaise: 100000 });
  });

  it("counts a fully refunded payment as captured and never goes below zero", () => {
    expect(
      refundableSummary(
        [{ status: "refunded", amountPaise: 100000 }],
        [{ status: "processed", amountPaise: 100000 }],
      ),
    ).toEqual({ capturedPaise: 100000, remainingPaise: 0 });
    expect(refundableSummary([], [{ status: "processed", amountPaise: 5 }])).toEqual({
      capturedPaise: 0,
      remainingPaise: 0,
    });
  });
});
