import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { job, offer, summary } from "./test-utils";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

import { JobsView } from "./jobs-view";
import { OFFERS_POLL_MS } from "./use-offers";

function makeApi() {
  return {
    offers: vi.fn().mockResolvedValue([]),
    accept: vi.fn().mockResolvedValue(job()),
    reject: vi.fn().mockResolvedValue(undefined),
    list: vi.fn().mockResolvedValue({ items: [summary()], nextCursor: null }),
  };
}

describe("JobsView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows live offers, today's schedule and an empty state", async () => {
    const api = makeApi();
    api.offers.mockResolvedValue([offer()]);
    renderWithIntl(<JobsView api={api} />);
    expect(await screen.findByTestId("offer-o1")).toHaveTextContent("Ganesh Puja");
    expect(await screen.findByTestId("job-TP-7K3Q9X")).toHaveTextContent("Asha");
    expect(api.list).toHaveBeenCalledWith({ scope: "today" });
  });

  it("says so when there are no offers", async () => {
    renderWithIntl(<JobsView api={makeApi()} />);
    expect(await screen.findByTestId("offers-empty")).toHaveTextContent(
      /No offers right now/,
    );
  });

  it("adds an offer from the socket, announces it, and drops it when it expires", async () => {
    const client = new FakeRealtimeClient();
    renderWithIntl(withRealtime(client, <JobsView api={makeApi()} />));
    await screen.findByTestId("offers-empty");
    act(() => client.emit("offer.new", offer({ id: "o9" })));
    expect(await screen.findByTestId("offer-o9")).toBeInTheDocument();
    const announcer = screen.getByTestId("offer-announcer");
    expect(announcer).toHaveAttribute("aria-live", "assertive");
    expect(announcer).toHaveTextContent("New offer: Ganesh Puja");
    act(() => client.emit("offer.expired", { offerId: "o9" }));
    await waitFor(() => expect(screen.queryByTestId("offer-o9")).toBeNull());
  });

  it("falls back to polling for offers when the socket is down", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = makeApi();
      const client = new FakeRealtimeClient();
      client.state = "reconnecting";
      renderWithIntl(withRealtime(client, <JobsView api={api} />));
      await waitFor(() => expect(api.offers).toHaveBeenCalledTimes(1));
      api.offers.mockResolvedValue([offer({ id: "o5" })]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(OFFERS_POLL_MS + 100);
      });
      expect(await screen.findByTestId("offer-o5")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches the schedule scope", async () => {
    const api = makeApi();
    renderWithIntl(<JobsView api={api} />);
    await screen.findByTestId("job-TP-7K3Q9X");
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    const group = screen.getByRole("group", { name: "Show jobs" });
    within(group).getByRole("button", { name: "Upcoming" }).click();
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ scope: "upcoming" }));
    expect(await screen.findByTestId("schedule-empty")).toHaveTextContent(
      "No upcoming jobs.",
    );
    expect(within(group).getByRole("button", { name: "Upcoming" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("never renders a customer phone number", async () => {
    const api = makeApi();
    renderWithIntl(<JobsView api={api} />);
    await screen.findByTestId("job-TP-7K3Q9X");
    expect(document.body.textContent).not.toMatch(/\+?\d{10}/);
  });
});
