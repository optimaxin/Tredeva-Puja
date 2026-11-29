import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { Overview } from "@/lib/temple-portal/types";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { TempleDashboard } from "./dashboard";

const block = (k: number) => ({
  chadawa: {
    receivedCount: 10 * k,
    offeringPaise: 500_000 * k,
    transferredPaise: 400_000 * k,
    pendingTransferPaise: 100_000 * k,
    failedTransferCount: k === 1 ? 1 : 3,
    reversedPaise: 0,
    refundedCount: 1,
    refundedPaise: 50_000,
    avgOfferingPaise: 50_000,
    uniqueDevotees: 7 * k,
  },
  pujas: {
    bookingsConfirmed: 4 * k,
    grossPaise: 600_000 * k,
    commissionPaise: 60_000 * k,
    netPaise: 540_000 * k,
    seatsSold: 12 * k,
    seatsOffered: 40,
    fillRateBps: 3000 * k,
    cancelledCount: 0,
    refundedPaise: 0,
  },
  upcoming: { slots: 5, seatsBooked: 9 },
});

const overview = (): Overview => ({
  range: { from: "2026-11-01", to: "2026-11-30" },
  ...block(2),
  previous: block(1),
});

function api(over: Record<string, unknown> = {}) {
  return makeApi({
    stats: {
      overview: vi.fn().mockResolvedValue(overview()),
      timeseries: vi.fn().mockResolvedValue({
        points: [
          { bucket: "2026-11-01", value: 100_000 },
          { bucket: "2026-11-02", value: 0 },
          { bucket: "2026-11-03", value: 300_000 },
        ],
      }),
      offerings: vi.fn().mockResolvedValue({
        items: [
          {
            offeringId: "o1",
            name: "Flowers",
            nameHi: "फूल",
            count: 6,
            offeringPaise: 300_000,
            shareBps: 6000,
            avgPaise: 50_000,
            isActive: true,
          },
          {
            offeringId: "o2",
            name: "Lamp",
            nameHi: null,
            count: 4,
            offeringPaise: 200_000,
            shareBps: 4000,
            avgPaise: 50_000,
            isActive: false,
          },
        ],
      }),
      pujas: vi.fn().mockResolvedValue({
        items: [
          {
            templePujaId: "p1",
            name: "Rudrabhishek",
            bookings: 4,
            grossPaise: 600_000,
            seatsSold: 12,
            seatsOffered: 40,
            fillRateBps: 3000,
            isActive: true,
          },
        ],
      }),
    },
    ...over,
  });
}

describe("TempleDashboard", () => {
  it("shows chadawa and puja stat cards with the change against the previous period", async () => {
    renderPortal(<TempleDashboard />, { api: api() });
    const received = await screen.findByTestId("stat-received");
    expect(within(received).getByText("20")).toBeInTheDocument();
    // 20 vs 10: +100%, more is good
    expect(within(received).getByTestId("stat-received-delta")).toHaveTextContent(
      "+100%",
    );
    expect(within(received).getByTestId("stat-received-delta")).toHaveTextContent(
      "vs the previous period",
    );
    expect(
      within(screen.getByTestId("stat-offering")).getByText("₹10,000"),
    ).toBeInTheDocument();
    // failed transfers 3 vs 1: up, and that is bad
    const failed = screen.getByTestId("stat-failed-delta");
    expect(failed).toHaveTextContent("+200%");
    expect(failed.className).toMatch(/error/);
    expect(screen.getByTestId("stat-received-delta").className).toMatch(/success/);
    expect(screen.getByTestId("stat-bookings")).toHaveTextContent("8");
    expect(screen.getByTestId("stat-fill")).toHaveTextContent("60%");
    expect(screen.getByTestId("upcoming")).toHaveTextContent("5 upcoming slots");
  });

  it("asks the API for the last 30 days in IST with compare=true by default, and drops the deltas when comparison is off", async () => {
    const a = api();
    renderPortal(<TempleDashboard />, { api: a });
    await screen.findByTestId("stat-received");
    const [range, compare] = a.stats.overview.mock.calls[0]!;
    expect(range.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(compare).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /compare/i }));
    await waitFor(() => expect(a.stats.overview).toHaveBeenLastCalledWith(range, false));
    await waitFor(() =>
      expect(screen.queryByTestId("stat-received-delta")).not.toBeInTheDocument(),
    );
  });

  it("choosing a preset reloads every block for the new range", async () => {
    const a = api();
    renderPortal(<TempleDashboard />, { api: a });
    await screen.findByTestId("stat-received");
    await userEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    await waitFor(() => {
      const last = a.stats.overview.mock.calls.at(-1)![0];
      expect(last.from < last.to).toBe(true);
      expect(a.stats.offerings.mock.calls.at(-1)![0]).toEqual(last);
      expect(a.stats.pujas.mock.calls.at(-1)![0]).toEqual(last);
    });
    expect(screen.getByRole("button", { name: "Last 7 days" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("a custom range over 366 days is refused before any request", async () => {
    const a = api();
    renderPortal(<TempleDashboard />, { api: a });
    await screen.findByTestId("stat-received");
    await userEvent.click(screen.getByRole("button", { name: "Custom range" }));
    const from = screen.getByLabelText("From");
    const to = screen.getByLabelText("To");
    await userEvent.clear(from);
    await userEvent.type(from, "2024-01-01");
    await userEvent.clear(to);
    await userEvent.type(to, "2026-01-01");
    const calls = a.stats.overview.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("at most 366 days");
    expect(a.stats.overview.mock.calls.length).toBe(calls);
  });

  it("every chart has a table with the same numbers", async () => {
    renderPortal(<TempleDashboard />, { api: api() });
    const frames = await screen.findAllByTestId("chart-frame");
    expect(frames).toHaveLength(3);
    // time series -> table
    await userEvent.click(within(frames[0]!).getByRole("button", { name: "Table" }));
    const series = within(frames[0]!).getByRole("table");
    expect(within(series).getAllByRole("row")).toHaveLength(4); // header + 3 days
    expect(within(series).getByText("₹3,000")).toBeInTheDocument();
    // offerings breakdown: bars, then the table
    expect(within(frames[1]!).getByTestId("bar-list")).toBeInTheDocument();
    await userEvent.click(within(frames[1]!).getByRole("button", { name: "Table" }));
    const t = within(frames[1]!).getByRole("table");
    expect(within(t).getByText("Flowers")).toBeInTheDocument();
    expect(within(t).getByText("Paused")).toBeInTheDocument();
    expect(within(t).getByText("60%")).toBeInTheDocument();
  });

  it("empty breakdowns say so instead of drawing empty bars", async () => {
    renderPortal(<TempleDashboard />, {
      api: api({
        stats: {
          overview: vi.fn().mockResolvedValue(overview()),
          timeseries: vi
            .fn()
            .mockResolvedValue({ points: [{ bucket: "2026-11-01", value: 0 }] }),
          offerings: vi.fn().mockResolvedValue({ items: [] }),
          pujas: vi.fn().mockResolvedValue({ items: [] }),
        },
      }),
    });
    expect(
      await screen.findByText("No offerings were received in this period."),
    ).toBeInTheDocument();
    expect(screen.getByText("No bookings in this period.")).toBeInTheDocument();
    expect(screen.getByText("Nothing in this period.")).toBeInTheDocument();
  });

  it("a failed block shows a translated error with a retry that reloads only it", async () => {
    const a = api();
    a.stats.offerings
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 500, code: "SERVER_ERROR", message: "x" }),
      )
      .mockResolvedValue({ items: [] });
    renderPortal(<TempleDashboard />, { api: a });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t load this.");
    expect(screen.getByTestId("stat-received")).toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(a.stats.offerings).toHaveBeenCalledTimes(2));
    expect(a.stats.overview).toHaveBeenCalledTimes(1);
  });

  it("a viewer is told downloads are for managers; a manager is not", async () => {
    const { unmount } = renderPortal(<TempleDashboard />, { api: api(), role: "viewer" });
    expect(await screen.findByText(/Downloads \(CSV and receipts\)/)).toBeInTheDocument();
    unmount();
    renderPortal(<TempleDashboard />, { api: api(), role: "manager" });
    await screen.findByTestId("stat-received");
    expect(screen.queryByText(/Downloads \(CSV and receipts\)/)).not.toBeInTheDocument();
  });

  it("renders in Hindi", async () => {
    renderPortal(<TempleDashboard />, { api: api(), locale: "hi" });
    expect(await screen.findByText("प्राप्त चढ़ावा")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "पिछले 7 दिन" })).toBeInTheDocument();
  });
});
