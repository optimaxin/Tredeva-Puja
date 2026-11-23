import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AdminModule from "@/lib/api/admin-pandits";
import type { DocumentSummary } from "@/lib/api/pandit";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  documentUrl: vi.fn(),
  reviewDocument: vi.fn(),
}));
vi.mock("@/lib/api/admin-pandits", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminModule>()),
  adminPanditsApi: api,
}));

import { DocumentViewer } from "./document-viewer";

const doc: DocumentSummary = {
  id: "d1",
  kind: "aadhaar",
  mimeType: "application/pdf",
  sizeBytes: 2048,
  review: "uploaded",
  reviewNote: null,
  uploadedAt: "2026-11-23T05:00:00Z",
};

beforeEach(() => vi.clearAllMocks());

describe("DocumentViewer", () => {
  it("does not mint a signed URL until the admin asks, and never shows one in the page", () => {
    renderWithIntl(
      <DocumentViewer panditId="p1" doc={doc} canReview onReviewed={vi.fn()} />,
    );
    expect(api.documentUrl).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View document" })).toBeInTheDocument();
  });

  it("mints on click and offers an external link that does not leak the opener", async () => {
    api.documentUrl.mockResolvedValue({
      url: "https://storage.example/signed?token=abc",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    renderWithIntl(
      <DocumentViewer panditId="p1" doc={doc} canReview onReviewed={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "View document" }));
    const link = await screen.findByRole("link", { name: /Open document/ });
    expect(api.documentUrl).toHaveBeenCalledWith("p1", "d1");
    expect(link).toHaveAttribute("href", "https://storage.example/signed?token=abc");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByText(/expires in 5 minutes/)).toBeInTheDocument();
  });

  it("drops the link once it has expired", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.documentUrl.mockResolvedValue({
        url: "https://storage.example/signed?token=abc",
        expiresAt: new Date(Date.now() + 1000).toISOString(),
      });
      renderWithIntl(
        <DocumentViewer panditId="p1" doc={doc} canReview onReviewed={vi.fn()} />,
      );
      await userEvent
        .setup({ advanceTimers: vi.advanceTimersByTime })
        .click(screen.getByRole("button", { name: "View document" }));
      await screen.findByRole("link", { name: /Open document/ });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(
        screen.queryByRole("link", { name: /Open document/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "View document" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts and rejects with a note", async () => {
    api.reviewDocument.mockImplementation(
      async (_p: string, _d: string, input: { review: string }) => ({
        ...doc,
        review: input.review,
      }),
    );
    const onReviewed = vi.fn();
    renderWithIntl(
      <DocumentViewer panditId="p1" doc={doc} canReview onReviewed={onReviewed} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(api.reviewDocument).toHaveBeenCalledWith("p1", "d1", { review: "accepted" });
    expect(onReviewed).toHaveBeenCalledWith(
      expect.objectContaining({ review: "accepted" }),
    );

    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(screen.getByLabelText("Reason for rejecting"), "Blurry");
    await user.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(api.reviewDocument).toHaveBeenLastCalledWith("p1", "d1", {
      review: "rejected",
      note: "Blurry",
    });
  });

  it("hides the review controls when review is not allowed", () => {
    renderWithIntl(
      <DocumentViewer panditId="p1" doc={doc} canReview={false} onReviewed={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("without the documents feature: details only, no way to open or judge the file", () => {
    renderWithIntl(
      <DocumentViewer
        panditId="p1"
        doc={doc}
        canView={false}
        canReview
        onReviewed={vi.fn()}
      />,
    );
    expect(screen.getByText("Aadhaar card")).toBeInTheDocument();
    expect(
      screen.getByText("You don’t have access to open documents."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "View document" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(api.documentUrl).not.toHaveBeenCalled();
  });
});
