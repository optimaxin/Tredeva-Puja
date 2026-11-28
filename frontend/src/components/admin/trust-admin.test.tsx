import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrustFlag, TrustFlagDetail } from "@/lib/api/admin-dispatch";
import { IdentityApiError } from "@/lib/api/identity";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const session = vi.hoisted(() => ({
  value: { roles: ["staff"] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/lib/session", () => ({ useSession: () => session.value }));

import { RequireAccess } from "./require-access";
import { evidenceCategories, TrustAdmin } from "./trust-admin";

const flag = (over: Partial<TrustFlag> = {}): TrustFlag => ({
  id: "f1",
  bookingId: "b1",
  bookingCode: "TP-7K3Q9X",
  userId: "u1",
  messageId: "m1",
  kind: "contact_sharing",
  severity: "normal",
  evidence: { categories: ["phone", "phrase"], senderRole: "pandit" },
  status: "open",
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  createdAt: "2026-12-01T03:00:00.000Z",
  ...over,
});
const flagDetail = (over: Partial<TrustFlagDetail> = {}): TrustFlagDetail => ({
  ...flag(),
  message: {
    id: "m1",
    senderRole: "pandit",
    body: "call me on 9876543210",
    createdAt: "2026-12-01T02:59:00.000Z",
    purged: false,
  },
  ...over,
});

function makeApi() {
  return {
    trust: {
      list: vi.fn().mockResolvedValue({ items: [flag()], nextCursor: null }),
      get: vi.fn().mockResolvedValue(flagDetail()),
      resolve: vi
        .fn()
        .mockResolvedValue(
          flag({ status: "reviewed", reviewedAt: "2026-12-01T04:00:00.000Z" }),
        ),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.value = { roles: ["staff"], permissions: ["trust.review"] };
});

describe("evidenceCategories", () => {
  it("keeps only string categories", () => {
    expect(evidenceCategories({ categories: ["phone", 3, "upi"] })).toEqual([
      "phone",
      "upi",
    ]);
    expect(evidenceCategories({})).toEqual([]);
    expect(evidenceCategories({ categories: "phone" })).toEqual([]);
  });
});

describe("TrustAdmin", () => {
  it("lists open flags by default, with severity, status and the matched categories (no raw text)", async () => {
    const api = makeApi();
    api.trust.list.mockResolvedValue({
      items: [flag(), flag({ id: "f2", severity: "high", bookingCode: "TP-AAAAAA" })],
      nextCursor: null,
    });
    renderWithIntl(<TrustAdmin api={api} />);
    expect(await screen.findByTestId("flag-f1")).toHaveTextContent(
      "phone number, contact phrase",
    );
    expect(screen.getByTestId("flag-f2")).toHaveTextContent("High");
    expect(api.trust.list).toHaveBeenCalledWith({ status: "open" });
    expect(document.body.textContent).not.toContain("9876543210");
  });

  it("filters by status, including all", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<TrustAdmin api={api} />);
    await screen.findByTestId("flag-f1");
    await user.selectOptions(screen.getByLabelText("Show"), "dismissed");
    await waitFor(() =>
      expect(api.trust.list).toHaveBeenLastCalledWith({ status: "dismissed" }),
    );
    await user.selectOptions(screen.getByLabelText("Show"), "");
    await waitFor(() =>
      expect(api.trust.list).toHaveBeenLastCalledWith({ status: undefined }),
    );
  });

  it("opens a flag with the original message and says that reading it is audited", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<TrustAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(await screen.findByTestId("flag-original")).toHaveTextContent(
      "call me on 9876543210",
    );
    expect(screen.getByText(/recorded in the audit log/)).toBeInTheDocument();
    expect(screen.getByText(/Sent by the pandit/)).toBeInTheDocument();
    expect(api.trust.get).toHaveBeenCalledWith("f1");
  });

  it("shows a purged original as removed", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.trust.get.mockResolvedValue(
      flagDetail({
        message: {
          id: "m1",
          senderRole: "customer",
          body: null,
          createdAt: "2026-12-01T02:59:00.000Z",
          purged: true,
        },
      }),
    );
    renderWithIntl(<TrustAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(
      await screen.findByText(/text was removed 24 hours after the puja/),
    ).toBeInTheDocument();
  });

  it("resolves a flag with an outcome and a note", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<TrustAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.selectOptions(await screen.findByLabelText("Outcome"), "dismissed");
    await user.type(screen.getByLabelText(/Note/), "A price, not a number");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.trust.resolve).toHaveBeenCalledWith("f1", {
        status: "dismissed",
        note: "A price, not a number",
      }),
    );
    expect(await screen.findByText("The flag was saved.")).toBeInTheDocument();
    expect(screen.getByTestId("flag-resolution")).toBeInTheDocument();
    expect(screen.queryByTestId("resolve-form")).toBeNull();
  });

  it("shows an already settled flag read-only", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.trust.get.mockResolvedValue(
      flagDetail({
        status: "reviewed",
        reviewNote: "Confirmed attempt",
        reviewedAt: "2026-12-01T04:00:00.000Z",
      }),
    );
    renderWithIntl(<TrustAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(await screen.findByTestId("flag-resolution")).toHaveTextContent(
      "Confirmed attempt",
    );
    expect(screen.queryByTestId("resolve-form")).toBeNull();
  });

  it("reports FLAG_NOT_FOUND from a failed resolve", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.trust.resolve.mockRejectedValue(
      new IdentityApiError({ status: 404, code: "FLAG_NOT_FOUND", message: "x" }),
    );
    renderWithIntl(<TrustAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer exists");
  });
});

describe("trust gating (trust.review)", () => {
  it("is not mounted, and fetches nothing, without the permission", () => {
    session.value = { roles: ["staff"], permissions: ["dispatch.manage"] };
    const api = makeApi();
    renderWithIntl(
      <RequireAccess permission="trust.review">
        <TrustAdmin api={api} />
      </RequireAccess>,
    );
    expect(screen.getByTestId("no-access")).toHaveTextContent("Review trust flags");
    expect(api.trust.list).not.toHaveBeenCalled();
  });

  it("opens for staff who hold it", async () => {
    const api = makeApi();
    renderWithIntl(
      <RequireAccess permission="trust.review">
        <TrustAdmin api={api} />
      </RequireAccess>,
    );
    expect(await screen.findByTestId("flag-f1")).toBeInTheDocument();
  });
});
