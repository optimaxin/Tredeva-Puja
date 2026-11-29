import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { AdminChangeRequest } from "@/lib/temple-portal/types";
import { renderWithIntl } from "@/test/intl";
import { TempleRequestDetail, TempleRequestsAdmin } from "./temple-requests-admin";

const req = (over: Partial<AdminChangeRequest> = {}): AdminChangeRequest => ({
  id: "r1",
  templeId: "t1",
  templeName: "Kashi Temple",
  kind: "offering_create",
  payload: {
    slug: "rose-garland",
    name: "Rose Garland",
    nameHi: null,
    description: "Fresh roses",
    amountPaise: null,
    minPaise: 10_100,
    maxPaise: 500_000,
  },
  reason: "Devotees ask for it",
  status: "pending",
  createdAt: "2026-11-20T05:00:00.000Z",
  requestedByName: "Asha",
  ...over,
});

function api(over: Record<string, unknown> = {}) {
  return {
    requests: {
      list: vi.fn().mockResolvedValue({ items: [req()], nextCursor: null }),
      get: vi.fn().mockResolvedValue(req()),
      approve: vi.fn().mockResolvedValue(req({ status: "approved" })),
      reject: vi.fn().mockResolvedValue(req({ status: "rejected" })),
      ...over,
    },
  };
}
const templesApi = {
  lookup: vi.fn().mockResolvedValue({ items: [{ id: "t1", name: "Kashi Temple" }] }),
};

describe("TempleRequestsAdmin (inbox)", () => {
  it("lists pending requests first, with the temple, the kind and a link to the detail", async () => {
    const a = api();
    renderWithIntl(
      <TempleRequestsAdmin api={a as never} templesApi={templesApi as never} />,
    );
    const card = await screen.findByTestId("request-r1");
    expect(a.requests.list).toHaveBeenCalledWith({
      status: "pending",
      templeId: undefined,
      cursor: null,
    });
    expect(screen.getByTestId("request-temple")).toHaveTextContent("From Kashi Temple");
    expect(within(card).getByRole("link", { name: "New offering" })).toHaveAttribute(
      "href",
      "/admin/temple-requests/r1",
    );
  });
  it("filters by status and temple", async () => {
    const a = api();
    renderWithIntl(
      <TempleRequestsAdmin api={a as never} templesApi={templesApi as never} />,
    );
    await screen.findByTestId("request-r1");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "rejected");
    await waitFor(() =>
      expect(a.requests.list).toHaveBeenLastCalledWith({
        status: "rejected",
        templeId: undefined,
        cursor: null,
      }),
    );
    await userEvent.selectOptions(await screen.findByLabelText("Temple"), "t1");
    await waitFor(() =>
      expect(a.requests.list).toHaveBeenLastCalledWith({
        status: "rejected",
        templeId: "t1",
        cursor: null,
      }),
    );
  });
  it("says when there is nothing to decide", async () => {
    const a = api({ list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) });
    renderWithIntl(
      <TempleRequestsAdmin api={a as never} templesApi={templesApi as never} />,
    );
    expect(await screen.findByText("No requests match.")).toBeInTheDocument();
  });
});

describe("TempleRequestDetail", () => {
  it("renders the payload as readable rows, not JSON", async () => {
    renderWithIntl(<TempleRequestDetail id="r1" api={api() as never} />);
    const card = await screen.findByTestId("request-r1");
    expect(within(card).getByText("Name")).toBeInTheDocument();
    expect(within(card).getByText("Rose Garland")).toBeInTheDocument();
    expect(within(card).getByText("Amount")).toBeInTheDocument();
    expect(within(card).getByText(/Devotee chooses/)).toBeInTheDocument();
    expect(within(card).getByText("₹101")).toBeInTheDocument();
    expect(within(card).getByText("₹5,000")).toBeInTheDocument();
    expect(within(card).getByText("Devotees ask for it")).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/amountPaise|minPaise|\{|"/);
  });

  it("approves with an optional note", async () => {
    const a = api();
    renderWithIntl(<TempleRequestDetail id="r1" api={a as never} />);
    await screen.findByTestId("decision-form");
    await userEvent.type(screen.getByLabelText("Note to the temple"), "Looks good");
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(a.requests.approve).toHaveBeenCalledWith("r1", "Looks good"),
    );
    expect(
      await screen.findByText("The request was approved and applied."),
    ).toBeInTheDocument();
  });

  it("approves without a note", async () => {
    const a = api();
    renderWithIntl(<TempleRequestDetail id="r1" api={a as never} />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(a.requests.approve).toHaveBeenCalledWith("r1", undefined));
  });

  it("rejecting needs a note, and sends it", async () => {
    const a = api();
    renderWithIntl(<TempleRequestDetail id="r1" api={a as never} />);
    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await screen.findByText(/Write a note to reject/)).toBeInTheDocument();
    expect(a.requests.reject).not.toHaveBeenCalled();
    await userEvent.type(
      screen.getByLabelText("Note to the temple"),
      "Please lower the maximum",
    );
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(a.requests.reject).toHaveBeenCalledWith("r1", "Please lower the maximum"),
    );
    expect(await screen.findByText("The request was rejected.")).toBeInTheDocument();
  });

  it("when the change no longer applies (409) the reason is shown and the request stays decidable", async () => {
    const a = api({
      approve: vi.fn().mockRejectedValue(
        new IdentityApiError({
          status: 409,
          code: "TEMPLE_REQUEST_NOT_APPLICABLE",
          message: "x",
        }),
      ),
    });
    renderWithIntl(<TempleRequestDetail id="r1" api={a as never} />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "can no longer be applied",
    );
    expect(screen.getByTestId("decision-form")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("a decided request has no decision form but shows the decision", async () => {
    const a = api({
      get: vi.fn().mockResolvedValue(
        req({
          status: "rejected",
          decidedAt: "2026-11-21T05:00:00.000Z",
          decisionNote: "Too high",
        }),
      ),
    });
    renderWithIntl(<TempleRequestDetail id="r1" api={a as never} />);
    expect(await screen.findByText("Too high")).toBeInTheDocument();
    expect(screen.queryByTestId("decision-form")).not.toBeInTheDocument();
  });

  it("speaks Hindi", async () => {
    renderWithIntl(<TempleRequestDetail id="r1" api={api() as never} />, {
      locale: "hi",
    });
    expect(await screen.findByRole("button", { name: "मंज़ूर करें" })).toBeInTheDocument();
  });
});
