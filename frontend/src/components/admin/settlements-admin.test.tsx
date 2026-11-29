import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SettlementReport } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";

const saved = vi.hoisted(() => vi.fn());
vi.mock("@/lib/bookings/download", () => ({ saveBlob: saved }));

import { SettlementsAdmin } from "./settlements-admin";

const report = (over: Partial<SettlementReport> = {}): SettlementReport => ({
  temple: { id: "t1", name: "Kashi Temple" },
  from: "2026-11-01",
  to: "2026-11-30",
  totals: {
    chadawaCount: 12,
    offeringsCapturedPaise: 1_200_000,
    transferredPaise: 1_100_000,
    refundedPaise: 100_000,
    feesKeptPaise: 60_000,
    feeGstPaise: 9_153,
    pujaGrossPaise: 300_000,
    commissionPaise: 30_000,
    netTransferredPaise: 1_370_000,
  },
  lines: [
    {
      kind: "chadawa",
      reference: "TC-1",
      at: "2026-11-02T05:00:00.000Z",
      grossPaise: 26_600,
      retainedPaise: 1_500,
      transferredPaise: 25_100,
      refundedPaise: 0,
      transferStatus: "processed",
      feeGstPaise: 229,
    },
    {
      kind: "temple_puja",
      reference: "TB-1",
      at: "2026-11-03T05:00:00.000Z",
      grossPaise: 150_000,
      retainedPaise: 0,
      transferredPaise: 150_000,
      refundedPaise: 0,
      transferStatus: "processed",
    },
  ],
  drift: [
    {
      kind: "chadawa",
      reference: "TC-9",
      transferStatus: "pending",
      capturedAt: "2026-11-05T05:00:00.000Z",
    },
  ],
  ...over,
});

function setup() {
  const api = {
    lookup: vi.fn().mockResolvedValue({ items: [{ id: "t1", name: "Kashi Temple" }] }),
    settlements: {
      report: vi.fn().mockResolvedValue(report()),
      exportCsv: vi.fn().mockResolvedValue(new Blob(["a,b"])),
    },
  };
  renderWithIntl(<SettlementsAdmin api={api as never} />);
  return api;
}
const setDates = async (
  user: ReturnType<typeof userEvent.setup>,
  from: string,
  to: string,
) => {
  const f = screen.getByLabelText(/^From/);
  const t = screen.getByLabelText(/^To/);
  await user.clear(f);
  await user.type(f, from);
  await user.clear(t);
  await user.type(t, to);
};

beforeEach(() => saved.mockClear());

describe("SettlementsAdmin", () => {
  it("fills the temple list from the read-only lookup, not from /admin/temples", async () => {
    const api = setup();
    await screen.findByRole("option", { name: "Kashi Temple" });
    expect(api.lookup).toHaveBeenCalledTimes(1);
  });

  it("needs a temple, then shows the totals, drift and lines from the API without recomputing", async () => {
    const user = userEvent.setup();
    const api = setup();
    const run = screen.getByRole("button", { name: "Show report" });
    expect(run).toBeDisabled();
    await user.selectOptions(await screen.findByLabelText(/^Temple/), "t1");
    await setDates(user, "2026-11-01", "2026-11-30");
    expect(run).toBeEnabled();
    await user.click(run);
    const out = await screen.findByTestId("settlement-report");
    expect(api.settlements.report).toHaveBeenCalledWith({
      temple: "t1",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(out).toHaveTextContent("₹12,000"); // offerings collected
    expect(out).toHaveTextContent("₹13,700"); // net transferred, as sent (not recomputed)
    expect(out).toHaveTextContent("GST included in fees");
    expect(out).toHaveTextContent("₹91.53");
    expect(screen.getByTestId("gst-note")).toHaveTextContent("covers chadawa fees only");
    // chadawa lines show the GST in their fee; puja lines have none
    expect(within(out).getAllByTestId("line-fee-gst")).toHaveLength(1);
    expect(within(screen.getByTestId("drift")).getByText(/TC-9/)).toBeInTheDocument();
    expect(out).toHaveTextContent("TC-1");
  });

  it("refuses a range over 92 days or backwards, and does not call the API", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.selectOptions(await screen.findByLabelText(/^Temple/), "t1");
    const run = screen.getByRole("button", { name: "Show report" });
    await setDates(user, "2026-01-01", "2026-12-01");
    expect(
      await screen.findByText("The range can be at most 92 days."),
    ).toBeInTheDocument();
    expect(run).toBeDisabled();
    await setDates(user, "2026-12-02", "2026-12-01");
    expect(await screen.findByText(/Enter a valid range/)).toBeInTheDocument();
    expect(run).toBeDisabled();
    expect(api.settlements.report).not.toHaveBeenCalled();
  });

  it("exports the CSV for the chosen range as a file", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.selectOptions(await screen.findByLabelText(/^Temple/), "t1");
    await setDates(user, "2026-11-01", "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Show report" }));
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() =>
      expect(api.settlements.exportCsv).toHaveBeenCalledWith({
        temple: "t1",
        from: "2026-11-01",
        to: "2026-11-30",
      }),
    );
    expect(saved).toHaveBeenCalledWith(
      expect.any(Blob),
      "settlement-2026-11-01-to-2026-11-30.csv",
    );
  });

  it("says when a range has no transactions", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.settlements.report.mockResolvedValue(report({ lines: [], drift: [] }));
    await user.selectOptions(await screen.findByLabelText(/^Temple/), "t1");
    await setDates(user, "2026-11-01", "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Show report" }));
    expect(await screen.findByTestId("no-lines")).toBeInTheDocument();
    expect(screen.queryByTestId("drift")).toBeNull();
  });
});
