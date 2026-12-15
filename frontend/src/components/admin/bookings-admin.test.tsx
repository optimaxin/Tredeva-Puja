import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminDetail,
  adminSummary,
  refundPreview,
} from "@/components/bookings/test-utils";
import { IdentityApiError, type IdentityErrorCode } from "@/lib/api/identity";
import type { Permission } from "@/lib/permissions";
import type * as PanditsModule from "@/lib/api/admin-pandits";
import { renderWithIntl } from "@/test/intl";

const pandits = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/api/admin-pandits", async (importOriginal) => ({
  ...(await importOriginal<typeof PanditsModule>()),
  adminPanditsApi: pandits,
}));

const session = vi.hoisted(() => ({
  value: { roles: ["staff"] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/lib/session", () => ({ useSession: () => session.value }));

import { BookingsAdmin } from "./bookings-admin";

function makeApi() {
  return {
    bookings: {
      list: vi.fn().mockResolvedValue({ items: [adminSummary()], nextCursor: null }),
      get: vi.fn().mockResolvedValue(adminDetail({ status: "confirmed" })),
      assign: vi.fn().mockResolvedValue(adminDetail({ status: "pandit_assigned" })),
      refund: vi.fn().mockResolvedValue({
        id: "r1",
        bookingId: "b1",
        bookingCode: "TP-7K3Q9X",
        amountPaise: 50000,
        reason: "Pandit was late",
        status: "requested",
        createdAt: "2026-11-27T05:00:00.000Z",
      }),
      cancel: vi.fn().mockResolvedValue({
        booking: adminDetail({ status: "cancelled" }),
        refundPreview: refundPreview({ amountPaise: 0, percentBps: 0, rule: "none" }),
      }),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.value = { roles: ["staff"], permissions: ["bookings.manage"] };
  pandits.list.mockResolvedValue({
    items: [{ id: "pd1", fullName: "Ramesh Sharma" }],
    nextCursor: null,
  });
});

describe("BookingsAdmin", () => {
  it("lists bookings and filters through the API", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<BookingsAdmin api={api as never} />);
    expect(await screen.findByTestId("booking-TP-7K3Q9X")).toHaveTextContent(
      "Ganesh Puja",
    );
    await user.selectOptions(screen.getByLabelText("Status"), "confirmed");
    await user.type(screen.getByLabelText("Search"), "TP-7");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() =>
      expect(api.bookings.list).toHaveBeenLastCalledWith({
        status: "confirmed",
        q: "TP-7",
        from: undefined,
        to: undefined,
        cursor: undefined,
      }),
    );
  });

  it("assigns a pandit to a confirmed booking", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { name: "Assign a pandit" });
    const select = await screen.findByRole("combobox", { name: "Pandit" });
    await screen.findByRole("option", { name: "Ramesh Sharma" });
    await user.selectOptions(select, "pd1");
    await user.click(screen.getByRole("button", { name: "Assign pandit" }));
    await waitFor(() => expect(api.bookings.assign).toHaveBeenCalledWith("b1", "pd1"));
    expect(await screen.findByText("Pandit assigned.")).toBeInTheDocument();
  });

  it("falls back to an ID field when the pandit list is not allowed", async () => {
    const user = userEvent.setup();
    pandits.list.mockRejectedValue(new Error("403"));
    const api = makeApi();
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.type(await screen.findByLabelText("Pandit ID"), "pd9");
    await user.click(screen.getByRole("button", { name: "Assign pandit" }));
    await waitFor(() => expect(api.bookings.assign).toHaveBeenCalledWith("b1", "pd9"));
  });

  it("does not offer assignment once a pandit is assigned, but still allows cancel", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.bookings.get.mockResolvedValue(
      adminDetail({
        status: "pandit_assigned",
        panditId: "9a8b7c6d-0000-4000-8000-000000000001",
      }),
    );
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("button", { name: "Cancel this booking" });
    expect(screen.queryByRole("heading", { name: "Assign a pandit" })).toBeNull();
  });

  it("cancels with a reason", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Cancel this booking" }));
    const confirm = screen.getByRole("button", { name: "Cancel booking" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason/), "Pandit fell ill");
    await user.click(confirm);
    await waitFor(() =>
      expect(api.bookings.cancel).toHaveBeenCalledWith("b1", "Pandit fell ill"),
    );
    expect(await screen.findByText("Booking cancelled.")).toBeInTheDocument();
  });

  it("offers neither action on a finished booking", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.bookings.get.mockResolvedValue(
      adminDetail({ status: "completed", canCancel: false }),
    );
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { name: "Progress" });
    const main = document.body;
    expect(
      within(main).queryByRole("button", { name: "Cancel this booking" }),
    ).toBeNull();
    expect(within(main).queryByRole("heading", { name: "Assign a pandit" })).toBeNull();
  });

  it("shows ids, never the hidden street address, plus payments and the audit trail", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.bookings.get.mockResolvedValue(
      adminDetail({
        status: "cancelled",
        cancelledBy: "admin",
        cancelReason: "Pandit fell ill",
        panditId: "9a8b7c6d-0000-4000-8000-000000000001",
        canCancel: false,
      }),
    );
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByTestId("admin-payments");
    expect(screen.queryByText(/\[hidden\]/)).toBeNull();
    expect(screen.getByText("Varanasi, Uttar Pradesh 221001")).toBeInTheDocument();
    expect(screen.getByText("c5d1f0aa")).toBeInTheDocument();
    expect(screen.getByText("9a8b7c6d")).toBeInTheDocument();
    expect(screen.getByText("admin: Pandit fell ill")).toBeInTheDocument();
    expect(screen.getByTestId("admin-payments")).toHaveTextContent(
      "fake · captured · ₹2,499 · order_fake_1 · pay_fake_1",
    );
    expect(screen.getByTestId("admin-trail")).toHaveTextContent(
      "payment_captured · payment_pending → confirmed · system",
    );
  });

  it("lists the cancel reason on cancelled rows", async () => {
    const api = makeApi();
    api.bookings.list.mockResolvedValue({
      items: [
        adminSummary({
          status: "cancelled",
          cancelledBy: "customer",
          cancelReason: "Plans changed",
        }),
      ],
      nextCursor: null,
    });
    renderWithIntl(<BookingsAdmin api={api as never} />);
    expect(await screen.findByTestId("booking-TP-7K3Q9X")).toHaveTextContent(
      "Cancelled by: customer, Plans changed",
    );
  });

  it.each([
    ["PANDIT_UNAVAILABLE", 409, "can’t take this booking"],
    ["PANDIT_NOT_FOUND", 404, "couldn’t find that pandit"],
  ])("shows %s from assign as a readable message", async (code, status, text) => {
    const user = userEvent.setup();
    const api = makeApi();
    api.bookings.assign.mockRejectedValue(
      new IdentityApiError({ status, code: code as never, message: "x" }),
    );
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("option", { name: "Ramesh Sharma" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Pandit" }), "pd1");
    await user.click(screen.getByRole("button", { name: "Assign pandit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
  });

  it("tells the admin the refund that the cancel queued", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.bookings.cancel.mockResolvedValue({
      booking: adminDetail({ status: "cancelled" }),
      refundPreview: refundPreview(),
    });
    renderWithIntl(<BookingsAdmin api={api as never} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Cancel this booking" }));
    await user.type(screen.getByLabelText(/Reason/), "No pandit");
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(
      await screen.findByText("Booking cancelled. Refund to be processed: ₹2,499."),
    ).toBeInTheDocument();
  });

  describe("manual refund", () => {
    const open = async (user: ReturnType<typeof userEvent.setup>, api: object) => {
      renderWithIntl(<BookingsAdmin api={api as never} />);
      await user.click(await screen.findByRole("button", { name: "Open" }));
    };

    it("is hidden without bookings.refund", async () => {
      const user = userEvent.setup();
      await open(user, makeApi());
      await screen.findByTestId("admin-payments");
      expect(screen.queryByRole("button", { name: "Refund this booking" })).toBeNull();
    });

    it("is hidden when nothing is left to refund", async () => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const api = makeApi();
      api.bookings.get.mockResolvedValue(
        adminDetail({
          refunds: [
            {
              id: "r0",
              amountPaise: 249900,
              status: "processed",
              createdAt: "2026-11-26T05:00:00.000Z",
            },
          ],
        }),
      );
      const user = userEvent.setup();
      await open(user, api);
      expect(await screen.findByTestId("admin-refunds")).toHaveTextContent(
        "₹2,499 · Refunded",
      );
      expect(screen.queryByRole("button", { name: "Refund this booking" })).toBeNull();
    });

    it("shows what is still refundable and sends { amountPaise, reason } with a key", async () => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      expect(screen.getByTestId("refundable-remaining")).toHaveTextContent(
        "Still refundable: ₹2,499",
      );
      const submit = screen.getByRole("button", { name: "Create refund" });
      expect(submit).toBeDisabled();
      await user.type(screen.getByLabelText(/Amount to refund/), "500");
      await user.type(screen.getByLabelText(/Reason/), " Pandit was late ");
      await user.click(submit);
      await waitFor(() =>
        expect(api.bookings.refund).toHaveBeenCalledWith(
          "b1",
          { amountPaise: 50000, reason: "Pandit was late" },
          expect.any(String),
        ),
      );
      expect(
        await screen.findByText("Refund of ₹500 created for TP-7K3Q9X."),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("manual-refund")).toBeNull();
    });

    it("sends one key per attempt: kept on a retry, new for a changed body and after success", async () => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      api.bookings.refund.mockRejectedValueOnce(
        new IdentityApiError({ status: 503, code: "NETWORK_ERROR", message: "x" }),
      );
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "500");
      await user.type(screen.getByLabelText(/Reason/), "Late");
      const submit = screen.getByRole("button", { name: "Create refund" });
      await user.click(submit);
      await screen.findByRole("alert");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      await waitFor(() => expect(api.bookings.refund).toHaveBeenCalledTimes(2));
      const [first, retry] = api.bookings.refund.mock.calls.map((c) => c[2] as string);
      expect(retry).toBe(first);

      // A refund of the same shape after success is a new attempt.
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "500");
      await user.type(screen.getByLabelText(/Reason/), "Late");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      await waitFor(() => expect(api.bookings.refund).toHaveBeenCalledTimes(3));
      expect(api.bookings.refund.mock.calls[2]![2]).not.toBe(first);
    });

    it("a changed amount gets a fresh key", async () => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      api.bookings.refund.mockRejectedValue(
        new IdentityApiError({ status: 503, code: "NETWORK_ERROR", message: "x" }),
      );
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "500");
      await user.type(screen.getByLabelText(/Reason/), "Late");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      await waitFor(() => expect(api.bookings.refund).toHaveBeenCalledTimes(1));
      await screen.findByRole("alert");
      await user.type(screen.getByLabelText(/Amount to refund/), "0");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      await waitFor(() => expect(api.bookings.refund).toHaveBeenCalledTimes(2));
      const keys = api.bookings.refund.mock.calls.map((c) => c[2] as string);
      expect(keys[1]).not.toBe(keys[0]);
    });

    it("says when the refund waits for approval", async () => {
      session.value = { roles: ["admin"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      api.bookings.refund.mockResolvedValue({
        id: "r1",
        bookingId: "b1",
        bookingCode: "TP-7K3Q9X",
        amountPaise: 200000,
        reason: "x",
        status: "pending_approval",
        createdAt: "2026-11-27T05:00:00.000Z",
      });
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "2000");
      await user.type(screen.getByLabelText(/Reason/), "Bad service");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      expect(
        await screen.findByText(
          "Refund of ₹2,000 created for TP-7K3Q9X. It is waiting for approval.",
        ),
      ).toBeInTheDocument();
    });

    it("rejects bad amounts before calling the API", async () => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "12.345");
      await user.type(screen.getByLabelText(/Reason/), "x");
      expect(screen.getByText(/Enter an amount greater than zero/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Create refund" })).toBeDisabled();
      expect(api.bookings.refund).not.toHaveBeenCalled();
    });

    it.each<[IdentityErrorCode, string]>([
      ["REFUND_EXCEEDS_CAPTURED", "more than what was paid"],
      ["NOTHING_TO_REFUND", "nothing left to refund"],
    ])("shows %s as a readable error and keeps the form", async (code, text) => {
      session.value = { roles: ["staff"], permissions: ["bookings.refund"] };
      const user = userEvent.setup();
      const api = makeApi();
      api.bookings.refund.mockRejectedValue(
        new IdentityApiError({ status: 409, code, message: "x" }),
      );
      await open(user, api);
      await user.click(
        await screen.findByRole("button", { name: "Refund this booking" }),
      );
      await user.type(screen.getByLabelText(/Amount to refund/), "9000");
      await user.type(screen.getByLabelText(/Reason/), "x");
      await user.click(screen.getByRole("button", { name: "Create refund" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(screen.getByTestId("manual-refund")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Create refund" })).toBeEnabled();
    });
  });
});
