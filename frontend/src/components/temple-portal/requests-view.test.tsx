import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PortalRequest } from "@/lib/temple-portal/types";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { RequestDetailView, RequestsView } from "./requests-view";

const req = (over: Partial<PortalRequest> = {}): PortalRequest => ({
  id: "r1",
  kind: "puja_change_price",
  targetLabel: "Rudrabhishek",
  payload: { pricePaise: 180_000 },
  reason: "Costs rose",
  status: "pending",
  createdAt: "2026-11-20T05:00:00.000Z",
  ...over,
});

function setup(items: PortalRequest[], role: "owner" | "manager" | "viewer" = "manager") {
  const api = makeApi({
    requests: {
      create: vi.fn(),
      list: vi.fn().mockResolvedValue({ items, nextCursor: null }),
      get: vi.fn().mockResolvedValue(items[0]),
      withdraw: vi.fn().mockResolvedValue({ ...items[0], status: "withdrawn" }),
    },
  });
  return renderPortal(<RequestsView />, { api, role });
}

describe("RequestsView", () => {
  it("shows what was asked as readable rows, the reason, and that nothing has changed yet", async () => {
    setup([req()]);
    const card = await screen.findByTestId("request-r1");
    expect(within(card).getByText("Change a puja price")).toBeInTheDocument();
    expect(within(card).getByText("Waiting for approval")).toBeInTheDocument();
    expect(within(card).getByText("Price")).toBeInTheDocument();
    expect(within(card).getByText("₹1,800")).toBeInTheDocument();
    expect(within(card).getByText("Costs rose")).toBeInTheDocument();
    expect(within(card).getByText(/Nothing has changed yet/)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/pricePaise|\{/);
  });

  it("shows the admin's decision note on a rejected request and no withdraw button", async () => {
    setup([
      req({
        status: "rejected",
        decidedAt: "2026-11-21T05:00:00.000Z",
        decisionNote: "Price too high",
      }),
    ]);
    const card = await screen.findByTestId("request-r1");
    expect(within(card).getByText("Price too high")).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Withdraw request" }),
    ).not.toBeInTheDocument();
  });

  it("withdraws a pending request", async () => {
    const { api } = setup([req()]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Withdraw request" }),
    );
    await waitFor(() => expect(api.requests.withdraw).toHaveBeenCalledWith("r1"));
    expect(await screen.findByText("The request was withdrawn.")).toBeInTheDocument();
  });

  it("filters by status", async () => {
    const { api } = setup([req()]);
    await screen.findByTestId("request-r1");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "approved");
    await waitFor(() =>
      expect(api.requests.list).toHaveBeenLastCalledWith({
        status: "approved",
        cursor: null,
      }),
    );
  });

  it("a viewer is told requests are for managers: no request is fetched, nothing can be filed", async () => {
    const { api } = setup([req()], "viewer");
    expect(await screen.findByTestId("requests-viewer-note")).toHaveTextContent(
      "Requests are for managers and owners",
    );
    expect(api.requests.list).not.toHaveBeenCalled();
    expect(screen.queryByTestId("request-r1")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Ask to change the description" }),
    ).not.toBeInTheDocument();
  });

  it("the Requests tab is only offered to managers and owners", async () => {
    const { unmount } = setup([], "viewer");
    await screen.findByTestId("requests-viewer-note");
    expect(screen.queryByRole("link", { name: "Requests" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Slots" })).toBeInTheDocument();
    unmount();
    setup([], "manager");
    expect(await screen.findByRole("link", { name: "Requests" })).toBeInTheDocument();
  });

  it("a manager can withdraw only their own request, an owner any", async () => {
    const mine = req({ id: "r1", requestedByName: "Asha" });
    const theirs = req({ id: "r2", requestedByName: "Someone Else" });
    const { unmount } = setup([mine, theirs], "manager");
    await screen.findByTestId("request-r1");
    expect(
      within(screen.getByTestId("request-r1")).getByRole("button", {
        name: "Withdraw request",
      }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("request-r2")).queryByRole("button", {
        name: "Withdraw request",
      }),
    ).not.toBeInTheDocument();
    unmount();
    setup([mine, theirs], "owner");
    await screen.findByTestId("request-r2");
    expect(screen.getAllByRole("button", { name: "Withdraw request" })).toHaveLength(2);
  });

  it("explains the empty state and the pending limit", async () => {
    setup([]);
    expect(await screen.findByText("No requests yet.")).toBeInTheDocument();
    expect(screen.getByText(/up to 20 requests waiting/)).toBeInTheDocument();
  });

  it("a manager can ask for a description change", async () => {
    const { api } = setup([]);
    api.requests.create.mockResolvedValue(req({ kind: "profile_change", id: "r2" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Ask to change the description" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getAllByLabelText(/^Description \(English\)/)[0]!,
      "New text",
    );
    await userEvent.type(
      within(dialog).getByLabelText(/Why do you want this/),
      "Outdated",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(api.requests.create).toHaveBeenCalled());
    expect(await screen.findByText(/Your request was sent/)).toBeInTheDocument();
  });
});

describe("RequestDetailView", () => {
  it("loads one request by id", async () => {
    const api = makeApi({
      requests: {
        create: vi.fn(),
        list: vi.fn(),
        get: vi.fn().mockResolvedValue(req({ id: "r7" })),
        withdraw: vi.fn(),
      },
    });
    renderPortal(<RequestDetailView id="r7" />, { api });
    expect(await screen.findByTestId("request-r7")).toBeInTheDocument();
    expect(api.requests.get).toHaveBeenCalledWith("r7");
  });
});
