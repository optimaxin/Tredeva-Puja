import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { LiveInfo } from "@/lib/live/types";
import { renderWithIntl } from "@/test/intl";
import { LiveBookingCard } from "./live-booking-card";

const info = (over: Partial<LiveInfo> = {}): LiveInfo => ({
  state: "scheduled",
  opensAt: "2026-12-01T10:30:00Z",
  closesAt: "2026-12-01T13:00:00Z",
  canJoin: false,
  room: "booking-b1",
  recording: {
    enabled: true,
    customerConsent: false,
    panditConsent: false,
    state: "none",
  },
  ...over,
});
const api = (i: LiveInfo | Error, recording = vi.fn()) => ({
  info: i instanceof Error ? vi.fn().mockRejectedValue(i) : vi.fn().mockResolvedValue(i),
  recording,
});

describe("LiveBookingCard", () => {
  it("shows the opening time before the room opens and links to the live page", async () => {
    renderWithIntl(<LiveBookingCard role="customer" bookingId="b1" api={api(info())} />);
    const card = await screen.findByTestId("live-booking-card");
    expect(card).toHaveTextContent("opens at");
    expect(within(card).getByRole("link", { name: "Session details" })).toHaveAttribute(
      "href",
      "/account/bookings/b1/live",
    );
  });

  it("offers Join when the room is open; the pandit link goes to the pandit route", async () => {
    renderWithIntl(
      <LiveBookingCard
        role="pandit"
        bookingId="b1"
        api={api(info({ state: "open", canJoin: true }))}
      />,
    );
    expect(await screen.findByRole("link", { name: "Join live video" })).toHaveAttribute(
      "href",
      "/pandit/jobs/b1/live",
    );
  });

  it("is quiet when the booking has no live session", async () => {
    const { container } = renderWithIntl(
      <LiveBookingCard
        role="customer"
        bookingId="b1"
        api={api(
          new IdentityApiError({
            status: 409,
            code: "LIVE_NOT_ONLINE_BOOKING",
            message: "x",
          }),
        )}
      />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("an ended session without a recording shows nothing", async () => {
    const { container } = renderWithIntl(
      <LiveBookingCard
        role="customer"
        bookingId="b1"
        api={api(info({ state: "ended" }))}
      />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("a ready recording can be downloaded through a fresh signed link", async () => {
    const recording = vi
      .fn()
      .mockResolvedValue({ url: "https://r2.test/signed", expiresAt: "x" });
    const open = vi.fn();
    renderWithIntl(
      <LiveBookingCard
        role="customer"
        bookingId="b1"
        open={open}
        api={api(
          info({
            state: "ended",
            recording: {
              enabled: true,
              customerConsent: true,
              panditConsent: true,
              state: "ready",
            },
          }),
          recording,
        )}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Download recording" }),
    );
    expect(recording).toHaveBeenCalledWith("b1");
    expect(open).toHaveBeenCalledWith("https://r2.test/signed");
  });

  it("never offers the recording to the pandit", async () => {
    renderWithIntl(
      <LiveBookingCard
        role="pandit"
        bookingId="b1"
        api={api(
          info({
            state: "ended",
            recording: {
              enabled: true,
              customerConsent: true,
              panditConsent: true,
              state: "ready",
            },
          }),
        )}
      />,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Download recording" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows RECORDING_NOT_AVAILABLE when the link request fails", async () => {
    const recording = vi
      .fn()
      .mockRejectedValue(
        new IdentityApiError({
          status: 404,
          code: "RECORDING_NOT_AVAILABLE",
          message: "x",
        }),
      );
    renderWithIntl(
      <LiveBookingCard
        role="customer"
        bookingId="b1"
        api={api(
          info({
            state: "ended",
            recording: {
              enabled: true,
              customerConsent: true,
              panditConsent: true,
              state: "ready",
            },
          }),
          recording,
        )}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Download recording" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("no recording available");
  });
});
