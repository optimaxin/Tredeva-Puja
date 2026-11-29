import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TempleBookingView } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import {
  STREAM_POLL_MS,
  MyTempleBookings,
  TempleBookingDetail,
} from "./temple-booking-view";

const booking = (over: Partial<TempleBookingView> = {}): TempleBookingView => ({
  id: "tb1",
  reference: "TB-ABC123",
  status: "confirmed",
  viewingMode: "live",
  temple: {
    id: "t1",
    slug: "kashi",
    name: "Kashi Temple",
    nameHi: null,
    city: "Varanasi",
  },
  puja: { id: "p1", name: "Rudrabhishek", nameHi: null },
  slot: {
    id: "s1",
    startsAt: "2099-12-01T06:00:00.000Z",
    endsAt: "2099-12-01T07:00:00.000Z",
  },
  pricePaise: 150_000,
  sankalpNames: "Asha Rao",
  holdExpiresAt: null,
  streamUrl: null,
  recordingUrl: null,
  createdAt: "2099-11-01T00:00:00.000Z",
  ...over,
});

describe("TempleBookingDetail", () => {
  afterEach(() => vi.useRealTimers());

  it("shows the booking and the 'link appears 30 minutes before' state, with no iframe, when the API sends no streamUrl", async () => {
    const api = { bookingMine: vi.fn().mockResolvedValue(booking()) };
    const { container } = renderWithIntl(<TempleBookingDetail id="tb1" api={api} />);
    const card = await screen.findByTestId("temple-booking");
    expect(card).toHaveTextContent("Rudrabhishek");
    expect(card).toHaveTextContent("TB-ABC123");
    expect(card).toHaveTextContent("Asha Rao");
    expect(card).toHaveTextContent("₹1,500");
    expect(screen.getByTestId("stream-pending")).toHaveTextContent("30 minutes before");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("embeds the stream only when the API returns a streamUrl", async () => {
    const api = {
      bookingMine: vi.fn().mockResolvedValue(
        booking({
          streamUrl: "https://www.youtube.com/embed/abcDEF12345",
          slot: {
            id: "s1",
            startsAt: "2020-01-01T00:00:00.000Z",
            endsAt: "2099-01-01T00:00:00.000Z",
          },
        }),
      ),
    };
    const { container } = renderWithIntl(<TempleBookingDetail id="tb1" api={api} />);
    await screen.findByTestId("temple-booking");
    expect(container.querySelector("iframe")).toHaveAttribute(
      "src",
      "https://www.youtube.com/embed/abcDEF12345",
    );
  });

  it("does not show any stream area for an in-person booking", async () => {
    const api = {
      bookingMine: vi.fn().mockResolvedValue(booking({ viewingMode: "in_person" })),
    };
    const { container } = renderWithIntl(<TempleBookingDetail id="tb1" api={api} />);
    expect(
      await screen.findByText("Please be at the temple at the booked time."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("stream-pending")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("re-reads quietly while it waits for the link, so the stream appears without a reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = Date.now();
    const slot = {
      id: "s1",
      startsAt: new Date(now + 10 * 60_000).toISOString(), // inside the 30-minute window
      endsAt: new Date(now + 70 * 60_000).toISOString(),
    };
    const api = {
      bookingMine: vi
        .fn()
        .mockResolvedValueOnce(booking({ slot }))
        .mockResolvedValue(
          booking({ slot, streamUrl: "https://www.youtube.com/embed/abcDEF12345" }),
        ),
    };
    const { container } = renderWithIntl(<TempleBookingDetail id="tb1" api={api} />);
    await screen.findByTestId("stream-pending");
    expect(container.querySelector("iframe")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STREAM_POLL_MS + 100);
    });
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    expect(api.bookingMine.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("an expired hold", () => {
  it("reads as Expired with no hold note and no stream area", async () => {
    const api = {
      bookingMine: vi
        .fn()
        .mockResolvedValue(booking({ status: "expired", holdExpiresAt: null })),
    };
    const { container } = renderWithIntl(<TempleBookingDetail id="tb1" api={api} />);
    const card = await screen.findByTestId("temple-booking");
    expect(card).toHaveTextContent("Expired");
    expect(card).not.toHaveTextContent("Your seat is held");
    expect(screen.queryByTestId("stream-pending")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("MyTempleBookings", () => {
  it("lists bookings and links each to its page; empty state otherwise", async () => {
    const api = {
      bookingsMine: vi.fn().mockResolvedValue({ items: [booking()], nextCursor: null }),
    };
    const { unmount } = renderWithIntl(<MyTempleBookings api={api} />);
    expect(
      await screen.findByRole("link", { name: /Rudrabhishek · Kashi Temple/ }),
    ).toHaveAttribute("href", "/account/temple-bookings/tb1");
    unmount();
    renderWithIntl(
      <MyTempleBookings
        api={{ bookingsMine: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) }}
      />,
    );
    expect(await screen.findByTestId("temple-bookings-empty")).toBeInTheDocument();
  });
});
