import { renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RefundPolicy } from "@/lib/api/bookings";
import { renderWithIntl } from "@/test/intl";
import { CancellationPolicySummary } from "./step-review";
import { useRefundPolicy } from "./use-refund-policy";

const policy = (over: Partial<RefundPolicy> = {}): RefundPolicy => ({
  freeCancelHoursBefore: 24,
  beforeAssignmentBps: 10000,
  afterAssignmentBps: 5000,
  afterDispatchBps: 2500,
  afterStartBps: 0,
  isPlaceholder: false,
  ...over,
});

describe("CancellationPolicySummary", () => {
  it("is numberless without a policy", () => {
    renderWithIntl(<CancellationPolicySummary />);
    const box = screen.getByTestId("cancellation-policy");
    expect(box).toHaveTextContent("a smaller refund applies");
    expect(box).not.toHaveTextContent("%");
  });

  it("states every percentage with a confirmed policy", () => {
    renderWithIntl(<CancellationPolicySummary policy={policy()} />);
    const box = screen.getByTestId("cancellation-policy");
    expect(box).toHaveTextContent("Cancel before a pandit is assigned: 100% refund.");
    expect(box).toHaveTextContent(
      "100% refund if you cancel more than 24 hours before the puja, 50% after that.",
    );
    expect(box).toHaveTextContent("After the pandit is on the way: 25% refund.");
    expect(box).toHaveTextContent("Once the puja has started: 0% refund.");
    expect(box).toHaveTextContent("we show you exactly how much");
  });

  it("drops the hours clause when there is no free window", () => {
    renderWithIntl(
      <CancellationPolicySummary policy={policy({ freeCancelHoursBefore: 0 })} />,
    );
    expect(screen.getByTestId("cancellation-policy")).toHaveTextContent(
      "Once a pandit is assigned: 50% refund.",
    );
  });

  it("renders in Hindi", () => {
    renderWithIntl(<CancellationPolicySummary policy={policy()} />, { locale: "hi" });
    expect(screen.getByTestId("cancellation-policy")).toHaveTextContent(
      "पूजा शुरू होने के बाद 0% वापसी।",
    );
  });
});

describe("useRefundPolicy", () => {
  it("returns a confirmed policy", async () => {
    const load = vi.fn().mockResolvedValue(policy());
    const { result } = renderHook(() => useRefundPolicy(load));
    await waitFor(() => expect(result.current).toEqual(policy()));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("returns null for a placeholder policy", async () => {
    const load = vi.fn().mockResolvedValue(policy({ isPlaceholder: true }));
    const { result } = renderHook(() => useRefundPolicy(load));
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it("returns null when the call rejects or throws", async () => {
    const rejecting = vi.fn().mockRejectedValue(new Error("down"));
    const first = renderHook(() => useRefundPolicy(rejecting));
    await waitFor(() => expect(rejecting).toHaveBeenCalled());
    expect(first.result.current).toBeNull();

    const throwing = vi.fn(() => {
      throw new Error("sync");
    });
    const second = renderHook(() => useRefundPolicy(throwing as never));
    await waitFor(() => expect(throwing).toHaveBeenCalled());
    expect(second.result.current).toBeNull();
  });
});
