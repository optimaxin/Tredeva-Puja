import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AdminModule from "@/lib/api/admin-pandits";
import type { AdminPanditRow } from "@/lib/api/admin-pandits";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({ list: vi.fn(), counts: vi.fn() }));
vi.mock("@/lib/api/admin-pandits", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminModule>()),
  adminPanditsApi: api,
}));

import { PanditQueue } from "./pandit-queue";

const row = (id: string, fullName: string): AdminPanditRow => ({
  id,
  userId: `u-${id}`,
  fullName,
  status: "documents_submitted",
  serviceAddressText: "Delhi",
  specializations: ["havan"],
  languages: ["hi"],
  submittedAt: "2026-11-23T05:00:00Z",
  createdAt: "2026-11-22T05:00:00Z",
  documentsAccepted: 1,
  documentsTotal: 3,
});

const counts = {
  pending: 4,
  documents_submitted: 2,
  interview_scheduled: 1,
  trial_puja: 0,
  approved: 7,
  rejected: 0,
  suspended: 0,
  deactivated: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  api.counts.mockResolvedValue(counts);
});

describe("PanditQueue", () => {
  it("opens on the review queue and shows counts per tab", async () => {
    api.list.mockResolvedValue({ items: [row("p1", "Ravi Sharma")], nextCursor: null });
    renderWithIntl(<PanditQueue />);
    expect(await screen.findByText("Ravi Sharma")).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "documents_submitted", q: "" }),
    );
    expect(screen.getByRole("tab", { name: /Documents submitted/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() =>
      expect(screen.getByTestId("count-approved")).toHaveTextContent("7"),
    );
    expect(screen.getByTestId("count-all")).toHaveTextContent("14");
    expect(screen.getByRole("link", { name: /Ravi Sharma/ })).toHaveAttribute(
      "href",
      "/admin/pandits/p1",
    );
  });

  it("starts on the status given in the URL", async () => {
    window.history.replaceState(null, "", "/?status=approved");
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    renderWithIntl(<PanditQueue />);
    expect(await screen.findByText("No applications match.")).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "approved" }),
    );
  });

  it("switching tabs reloads the list for that status", async () => {
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    renderWithIntl(<PanditQueue />);
    await screen.findByText("No applications match.");
    await userEvent.click(screen.getByRole("tab", { name: /Approved/ }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "approved" }),
      ),
    );
    await userEvent.click(screen.getByRole("tab", { name: /^All/ }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: undefined }),
      ),
    );
  });

  it("searches by name", async () => {
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    renderWithIntl(<PanditQueue />);
    await screen.findByText("No applications match.");
    await userEvent.type(screen.getByLabelText("Search by name"), "rav");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: "rav" })),
    );
  });

  it("loads more with the cursor and appends", async () => {
    api.list
      .mockResolvedValueOnce({ items: [row("p1", "Ravi")], nextCursor: "c1" })
      .mockResolvedValueOnce({ items: [row("p2", "Mohan")], nextCursor: null });
    renderWithIntl(<PanditQueue />);
    await screen.findByText("Ravi");
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Mohan")).toBeInTheDocument();
    expect(screen.getByText("Ravi")).toBeInTheDocument();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c1" }));
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows a translated error with retry", async () => {
    api.list.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({
      items: [row("p1", "Ravi")],
      nextCursor: null,
    });
    renderWithIntl(<PanditQueue />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong");
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ravi")).toBeInTheDocument();
  });
});
