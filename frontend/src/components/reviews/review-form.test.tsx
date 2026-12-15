import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { detail } from "@/components/bookings/test-utils";
import { ReviewPrompt } from "./review-prompt";
import { ReviewForm } from "./review-form";

const tags = [
  { key: "punctual", labelEn: "Punctual", labelHi: "समय के पाबंद" },
  { key: "late", labelEn: "Arrived late", labelHi: "देर से आए" },
];
const notFound = () =>
  new IdentityApiError({ status: 404, code: "REVIEW_NOT_FOUND", message: "x" });

function apis(over: { status?: string; review?: unknown } = {}) {
  return {
    api: {
      tags: vi.fn().mockResolvedValue(tags),
      get: vi
        .fn()
        .mockImplementation(() =>
          over.review ? Promise.resolve(over.review) : Promise.reject(notFound()),
        ),
      create: vi
        .fn()
        .mockResolvedValue({
          id: "r1",
          bookingId: "b1",
          rating: 4,
          tags: ["punctual"],
          text: "Lovely",
          status: "published",
          createdAt: "2026-12-01T10:00:00Z",
        }),
    },
    bookings: {
      get: vi
        .fn()
        .mockResolvedValue(detail({ status: (over.status ?? "completed") as never })),
    },
  };
}

describe("ReviewForm", () => {
  it("needs a rating, then sends rating, tags and text", async () => {
    const { api, bookings } = apis();
    renderWithIntl(<ReviewForm bookingId="b1" api={api} bookings={bookings as never} />);
    const form = await screen.findByTestId("review-form");
    await userEvent.click(screen.getByRole("button", { name: "Send review" }));
    expect(
      await screen.findByText("Choose a rating from 1 to 5 stars."),
    ).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    await userEvent.click(form.querySelector('input[aria-label="4 stars"]')!);
    await userEvent.click(screen.getByLabelText("Punctual"));
    await userEvent.type(screen.getByLabelText(/Tell us more/), " Lovely ");
    await userEvent.click(screen.getByRole("button", { name: "Send review" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith("b1", {
        rating: 4,
        tags: ["punctual"],
        text: "Lovely",
      }),
    );
    expect(await screen.findByTestId("existing-review")).toHaveTextContent("Lovely");
  });

  it("shows the API error, e.g. the closed window", async () => {
    const { api, bookings } = apis();
    api.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "REVIEW_WINDOW_CLOSED", message: "x" }),
    );
    renderWithIntl(<ReviewForm bookingId="b1" api={api} bookings={bookings as never} />);
    const form = await screen.findByTestId("review-form");
    await userEvent.click(form.querySelector('input[aria-label="5 stars"]')!);
    await userEvent.click(screen.getByRole("button", { name: "Send review" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("14 days");
  });

  it("shows an existing review read only, and a notice before completion", async () => {
    const existing = {
      id: "r1",
      bookingId: "b1",
      rating: 5,
      tags: ["late"],
      text: "Great",
      status: "published",
      createdAt: "2026-12-01T10:00:00Z",
    };
    const a = apis({ status: "reviewed", review: existing });
    const { unmount } = renderWithIntl(
      <ReviewForm bookingId="b1" api={a.api} bookings={a.bookings as never} />,
    );
    expect(await screen.findByTestId("existing-review")).toHaveTextContent(
      "Arrived late",
    );
    expect(screen.queryByTestId("review-form")).not.toBeInTheDocument();
    unmount();
    const b = apis({ status: "in_progress" });
    renderWithIntl(
      <ReviewForm bookingId="b1" api={b.api} bookings={b.bookings as never} />,
    );
    expect(await screen.findByTestId("review-not-ready")).toBeInTheDocument();
  });
});

describe("ReviewPrompt", () => {
  const events = (at: string) => [
    {
      event: "complete",
      fromStatus: "in_progress",
      toStatus: "completed",
      at,
      reason: null,
    },
  ];
  it("links to the review page for a fresh completion and says so when the window closed", () => {
    const fresh = new Date(Date.now() - 86_400_000).toISOString();
    const { unmount } = renderWithIntl(
      <ReviewPrompt booking={{ id: "b1", status: "completed", events: events(fresh) }} />,
    );
    expect(screen.getByRole("link", { name: "Write a review" })).toHaveAttribute(
      "href",
      "/account/bookings/b1/review",
    );
    unmount();
    renderWithIntl(
      <ReviewPrompt
        booking={{
          id: "b1",
          status: "completed",
          events: events("2020-01-01T00:00:00Z"),
        }}
      />,
    );
    expect(screen.getByText("The review window has closed")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
  it("renders nothing for other statuses", () => {
    renderWithIntl(
      <ReviewPrompt booking={{ id: "b1", status: "confirmed", events: [] }} />,
    );
    expect(screen.queryByTestId("review-prompt")).not.toBeInTheDocument();
  });
});
