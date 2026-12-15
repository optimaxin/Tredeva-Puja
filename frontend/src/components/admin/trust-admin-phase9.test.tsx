import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { TrustAdmin } from "./trust-admin";

const flag = (over = {}) => ({
  id: "f1",
  bookingId: null,
  bookingCode: null,
  subjectPanditId: "abcdef12-3456",
  userId: "u1",
  messageId: null,
  kind: "anomaly",
  severity: "normal",
  evidence: { offers: 12, rejected: 10, pandit: "abcdef12-3456-7890" },
  status: "reviewed",
  reviewedBy: null,
  reviewedAt: "2026-12-02T10:00:00Z",
  reviewNote: null,
  createdAt: "2026-12-01T10:00:00Z",
  ...over,
});

describe("TrustAdmin (Phase 9 additions)", () => {
  it("filters by kind and shows anomaly evidence as counts and ids", async () => {
    const api = {
      trust: {
        list: vi.fn().mockResolvedValue({ items: [flag()], nextCursor: null }),
        get: vi.fn(),
        resolve: vi.fn(),
      },
    };
    renderWithIntl(<TrustAdmin api={api as never} ops={{ propose: vi.fn() }} />);
    const row = await screen.findByTestId("flag-f1");
    expect(row).toHaveTextContent("About pandit abcdef12");
    expect(row).toHaveTextContent("Anomaly");
    expect(row).toHaveTextContent("offers: 12");
    await userEvent.selectOptions(screen.getByLabelText("Kind"), "mystery_shop");
    await waitFor(() =>
      expect(api.trust.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "mystery_shop" }),
      ),
    );
  });

  it("proposes a penalty from a reviewed flag about a pandit", async () => {
    const detail = { ...flag(), message: null };
    const api = {
      trust: {
        list: vi.fn().mockResolvedValue({ items: [flag()], nextCursor: null }),
        get: vi.fn().mockResolvedValue(detail),
        resolve: vi.fn(),
      },
    };
    const ops = { propose: vi.fn().mockResolvedValue({}) };
    renderWithIntl(<TrustAdmin api={api as never} ops={ops} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open" }));
    const card = await screen.findByTestId("propose-penalty");
    expect(screen.queryByTestId("flag-original")).not.toBeInTheDocument();
    await userEvent.click(
      within(card).getByRole("button", { name: "Propose a penalty" }),
    );
    await userEvent.type(within(card).getByLabelText(/Reason/), "Pattern of rejecting");
    await userEvent.click(
      within(card).getAllByRole("button", { name: "Propose a penalty" }).at(-1)!,
    );
    await waitFor(() =>
      expect(ops.propose).toHaveBeenCalledWith("f1", "Pattern of rejecting"),
    );
    expect(await screen.findByText(/Penalty proposed/)).toBeInTheDocument();
  });

  it("offers no penalty on an open flag or a flag about no pandit", async () => {
    const detail = { ...flag({ status: "open" }), message: null };
    const api = {
      trust: {
        list: vi
          .fn()
          .mockResolvedValue({ items: [flag({ status: "open" })], nextCursor: null }),
        get: vi.fn().mockResolvedValue(detail),
        resolve: vi.fn(),
      },
    };
    renderWithIntl(<TrustAdmin api={api as never} ops={{ propose: vi.fn() }} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByTestId("resolve-form");
    expect(screen.queryByTestId("propose-penalty")).not.toBeInTheDocument();
  });
});
