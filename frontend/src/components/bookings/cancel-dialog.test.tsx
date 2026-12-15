import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { CancelDialog } from "./cancel-dialog";
import { cancelPreview, detail, refundPreview } from "./test-utils";

function setup(preview: unknown = cancelPreview()) {
  const api = {
    cancelPreview: vi.fn().mockResolvedValue(preview),
    cancel: vi.fn(),
  };
  const onCancelled = vi.fn();
  const onOpenChange = vi.fn();
  const booking = detail();
  renderWithIntl(
    <CancelDialog
      booking={booking}
      open
      onOpenChange={onOpenChange}
      onCancelled={onCancelled}
      api={api}
    />,
  );
  return { api, onCancelled, onOpenChange, booking };
}

describe("CancelDialog", () => {
  it("shows what the cancel would refund before anything is cancelled", async () => {
    const { api } = setup();
    expect(await screen.findByTestId("refund-preview")).toHaveTextContent(
      "You will get back ₹2,499",
    );
    expect(screen.getByText("100% of the ₹2,499 you paid.")).toBeInTheDocument();
    expect(api.cancelPreview).toHaveBeenCalledWith("b1");
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it("says plainly when no refund applies", async () => {
    setup(cancelPreview({ amountPaise: 0, percentBps: 0, rule: "after_start" }));
    expect(await screen.findByTestId("refund-none")).toHaveTextContent(
      "No refund applies right now.",
    );
  });

  it("says nothing was charged for an unpaid booking", async () => {
    setup(
      cancelPreview({ amountPaise: 0, percentBps: 0, capturedPaise: 0, rule: "none" }),
    );
    expect(await screen.findByTestId("refund-none")).toHaveTextContent(
      "You have not been charged",
    );
  });

  it("notes when the refund needs approval", async () => {
    setup(
      cancelPreview({
        amountPaise: 600000,
        capturedPaise: 600000,
        requiresApproval: true,
      }),
    );
    expect(await screen.findByText(/needs approval from our team/)).toBeInTheDocument();
  });

  it("shows the share the policy gives, from percentBps", async () => {
    setup(
      cancelPreview({ amountPaise: 187425, percentBps: 7500, rule: "after_assignment" }),
    );
    expect(await screen.findByTestId("refund-preview")).toHaveTextContent("₹1,874.25");
    expect(screen.getByText("75% of the ₹2,499 you paid.")).toBeInTheDocument();
  });

  it("canCancel false explains why and blocks the confirm button", async () => {
    const user = userEvent.setup();
    setup(cancelPreview({ amountPaise: 0, percentBps: 0, rule: "after_start" }, false));
    expect(await screen.findByTestId("not-cancellable")).toHaveTextContent(
      "can’t be cancelled any more",
    );
    await user.type(screen.getByLabelText(/Why are you cancelling/), "Plans changed");
    expect(screen.getByRole("button", { name: "Cancel booking" })).toBeDisabled();
  });

  it("needs a reason before the confirm button works", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId("refund-preview");
    const confirm = screen.getByRole("button", { name: "Cancel booking" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Why are you cancelling/), "Plans changed");
    expect(confirm).toBeEnabled();
  });

  it("cancels with the trimmed reason, hands back the updated booking and closes", async () => {
    const user = userEvent.setup();
    const { api, onCancelled, onOpenChange, booking } = setup();
    const cancelled = { ...booking, status: "cancelled" as const, canCancel: false };
    api.cancel.mockResolvedValue({ booking: cancelled, refundPreview: refundPreview() });
    await screen.findByTestId("refund-preview");
    await user.type(screen.getByLabelText(/Why are you cancelling/), "  Plans changed ");
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(onCancelled).toHaveBeenCalledWith(cancelled));
    expect(api.cancel).toHaveBeenCalledWith("b1", "Plans changed");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API error and keeps the dialog open", async () => {
    const user = userEvent.setup();
    const { api, onCancelled, onOpenChange } = setup();
    api.cancel.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "NOT_CANCELLABLE", message: "x" }),
    );
    await screen.findByTestId("refund-preview");
    await user.type(screen.getByLabelText(/Why are you cancelling/), "x");
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "can’t be cancelled any more",
    );
    expect(onCancelled).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("keeps the booking when asked to", async () => {
    const user = userEvent.setup();
    const { onOpenChange, api } = setup();
    await screen.findByTestId("refund-preview");
    await user.click(screen.getByRole("button", { name: "Keep booking" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it("will not confirm while the preview could not load", async () => {
    const api = {
      cancelPreview: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }),
        ),
      cancel: vi.fn(),
    };
    renderWithIntl(
      <CancelDialog
        booking={detail()}
        open
        onOpenChange={vi.fn()}
        onCancelled={vi.fn()}
        api={api}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn’t reach the server",
    );
    expect(screen.getByRole("button", { name: "Cancel booking" })).toBeDisabled();
  });
});
