import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AdminRefund } from "@/lib/api/admin-bookings";
import { IdentityApiError, type IdentityErrorCode } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { RefundsAdmin } from "./refunds-admin";

const refund = (over: Partial<AdminRefund> = {}): AdminRefund => ({
  id: "r1",
  bookingId: "b1",
  bookingCode: "TP-7K3Q9X",
  amountPaise: 600000,
  reason: "Customer cancelled early",
  status: "pending_approval",
  createdAt: "2026-11-25T05:00:00.000Z",
  ...over,
});

const page = (items: AdminRefund[], nextCursor: string | null = null) => ({
  items,
  nextCursor,
});

function setup(items: AdminRefund[] = [refund()]) {
  const api = {
    refunds: {
      list: vi.fn().mockResolvedValueOnce(page(items)).mockResolvedValue(page([])),
      approve: vi.fn().mockResolvedValue(refund({ status: "approved" })),
      reject: vi.fn().mockResolvedValue(refund({ status: "rejected" })),
    },
  };
  renderWithIntl(<RefundsAdmin api={api as never} />);
  return api;
}

const failing = (status: number, code: IdentityErrorCode = "UNKNOWN") => ({
  refunds: {
    list: vi
      .fn()
      .mockRejectedValue(new IdentityApiError({ status, code, message: "nope" })),
    approve: vi.fn(),
    reject: vi.fn(),
  },
});

describe("RefundsAdmin", () => {
  it("lists refunds with booking code, amount and reason", async () => {
    setup();
    const card = await screen.findByTestId("refund-r1");
    expect(within(card).getByText("TP-7K3Q9X")).toBeInTheDocument();
    expect(within(card).getByText("₹6,000")).toBeInTheDocument();
    expect(within(card).getByText("Customer cancelled early")).toBeInTheDocument();
  });

  it("approves a refund and refreshes the list", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Approve refund" }));
    await waitFor(() => expect(api.refunds.approve).toHaveBeenCalledWith("r1"));
    expect(await screen.findByText("Refund for TP-7K3Q9X approved.")).toBeInTheDocument();
    expect(await screen.findByTestId("refunds-empty")).toBeInTheDocument();
  });

  it("rejecting needs a reason", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const confirm = screen.getByRole("button", { name: "Reject refund" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for rejecting/), "  Not eligible ");
    await user.click(confirm);
    await waitFor(() =>
      expect(api.refunds.reject).toHaveBeenCalledWith("r1", "Not eligible"),
    );
  });

  it("shows a refused action as an error and keeps the refund", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.refunds.approve.mockRejectedValue(
      new IdentityApiError({
        status: 403,
        code: "FORBIDDEN",
        message: "x",
        details: { required: ["bookings.refund"] },
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Approve refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Approve refunds");
    expect(screen.getByTestId("refund-r1")).toBeInTheDocument();
  });

  it("says when nothing is waiting", async () => {
    setup([]);
    expect(await screen.findByTestId("refunds-empty")).toHaveTextContent(
      "No refunds are waiting",
    );
  });

  it("asks for the pending_approval queue first, with its status shown", async () => {
    const api = setup();
    const card = await screen.findByTestId("refund-r1");
    expect(api.refunds.list).toHaveBeenCalledWith({ status: "pending_approval" });
    expect(within(card).getByTestId("refund-status-r1")).toHaveTextContent(
      "Waiting for approval",
    );
  });

  it("switches the status filter and shows other refunds without decision buttons", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.refunds.list.mockResolvedValueOnce(
      page([refund({ id: "r2", status: "processed" })]),
    );
    await screen.findByTestId("refund-r1");
    await user.selectOptions(screen.getByLabelText("Status"), "processed");
    const card = await screen.findByTestId("refund-r2");
    expect(api.refunds.list).toHaveBeenLastCalledWith({ status: "processed" });
    expect(within(card).getByTestId("refund-status-r2")).toHaveTextContent("Refunded");
    expect(within(card).queryByRole("button", { name: "Approve refund" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("'All refunds' sends no status filter", async () => {
    const user = userEvent.setup();
    const api = setup();
    await screen.findByTestId("refund-r1");
    await user.selectOptions(screen.getByLabelText("Status"), "");
    await waitFor(() =>
      expect(api.refunds.list).toHaveBeenLastCalledWith({ status: undefined }),
    );
  });

  it("says so when no refund has the chosen status", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId("refund-r1");
    await user.selectOptions(screen.getByLabelText("Status"), "failed");
    expect(await screen.findByTestId("refunds-empty")).toHaveTextContent(
      "No refunds with this status.",
    );
  });

  it("loads the next page with the cursor", async () => {
    const user = userEvent.setup();
    const api = {
      refunds: {
        list: vi
          .fn()
          .mockResolvedValueOnce(page([refund()], "cur1"))
          .mockResolvedValueOnce(page([refund({ id: "r2", bookingCode: "TP-2" })])),
        approve: vi.fn(),
        reject: vi.fn(),
      },
    };
    renderWithIntl(<RefundsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("refund-r2")).toBeInTheDocument();
    expect(screen.getByTestId("refund-r1")).toBeInTheDocument();
    expect(api.refunds.list).toHaveBeenLastCalledWith({
      status: "pending_approval",
      cursor: "cur1",
    });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it.each<[IdentityErrorCode, string]>([
    ["REFUND_NOT_PENDING", "already been decided"],
    ["REFUND_NOT_FOUND", "couldn’t find that refund"],
  ])("explains %s when approving fails", async (code, text) => {
    const user = userEvent.setup();
    const api = setup();
    api.refunds.approve.mockRejectedValue(
      new IdentityApiError({ status: 409, code, message: "x" }),
    );
    await user.click(await screen.findByRole("button", { name: "Approve refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
  });

  it.each([404, 501])(
    "shows a calm 'not available' note when the API answers %i",
    async (status) => {
      renderWithIntl(<RefundsAdmin api={failing(status) as never} />);
      expect(await screen.findByTestId("refunds-not-built")).toHaveTextContent(
        "Refunds aren’t available on this server",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("other load failures still show the error with a retry", async () => {
    renderWithIntl(<RefundsAdmin api={failing(500, "SERVER_ERROR") as never} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("refunds-not-built")).toBeNull();
  });
});
