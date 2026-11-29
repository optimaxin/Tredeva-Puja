import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { ChadawaView } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import { MyOfferings, OfferingDetail } from "./my-offerings";
import { receiptState } from "./receipt-panel";

const saved = vi.hoisted(() => vi.fn());
vi.mock("@/lib/bookings/download", () => ({ saveBlob: saved }));

const view = (over: Partial<ChadawaView> = {}): ChadawaView => ({
  id: "c1",
  reference: "TC-ABC123",
  status: "paid",
  temple: { id: "t1", slug: "kashi", name: "Kashi Temple", nameHi: null },
  offering: { id: "o1", name: "Flowers", nameHi: null },
  offeringPaise: 25_100,
  feePaise: 1_500,
  totalPaise: 26_600,
  currency: "INR",
  sankalpNames: "Asha Rao, Ravi Rao",
  paidAt: "2026-12-01T05:00:00.000Z",
  createdAt: "2026-12-01T04:59:00.000Z",
  receipt: {
    available: true,
    number: "TR/2026-27/000123",
    url: "/me/offerings/c1/receipt",
  },
  ...over,
});

beforeEach(() => saved.mockClear());

describe("MyOfferings", () => {
  it("lists offerings newest first with reference, status and total, linking to the detail", async () => {
    const api = {
      offeringsMine: vi.fn().mockResolvedValue({
        items: [view(), view({ id: "c2", reference: "TC-2", status: "refunded" })],
        nextCursor: null,
      }),
    };
    renderWithIntl(<MyOfferings api={api} />);
    const list = await screen.findByRole("list", { name: "Your offerings" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Paid")).toBeInTheDocument();
    expect(within(items[0]!).getByText("₹266")).toBeInTheDocument();
    expect(
      within(items[0]!).getByRole("link", { name: /Flowers · Kashi Temple/ }),
    ).toHaveAttribute("href", "/account/offerings/c1");
    expect(within(items[1]!).getByText("Refunded")).toBeInTheDocument();
  });

  it("follows the cursor with Load more", async () => {
    const user = userEvent.setup();
    const api = {
      offeringsMine: vi
        .fn()
        .mockResolvedValueOnce({ items: [view()], nextCursor: "c1" })
        .mockResolvedValueOnce({
          items: [view({ id: "c2", reference: "TC-2" })],
          nextCursor: null,
        }),
    };
    renderWithIntl(<MyOfferings api={api} />);
    await screen.findByRole("list");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(api.offeringsMine).toHaveBeenLastCalledWith({ cursor: "c1" });
  });

  it("has an honest empty state and an error state with retry", async () => {
    const user = userEvent.setup();
    const api = {
      offeringsMine: vi
        .fn()
        .mockRejectedValueOnce(
          new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }),
        )
        .mockResolvedValue({ items: [], nextCursor: null }),
    };
    renderWithIntl(<MyOfferings api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t load your offerings.",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("offerings-empty")).toHaveTextContent(
      "No offerings yet.",
    );
  });
});

describe("OfferingDetail and the receipt", () => {
  it("shows the lines separately, the names, and the receipt with its number and a download", async () => {
    const user = userEvent.setup();
    const api = {
      offering: vi.fn().mockResolvedValue(view()),
      receipt: vi.fn().mockResolvedValue(new Blob(["%PDF"])),
    };
    renderWithIntl(<OfferingDetail id="c1" api={api} />);
    const detail = await screen.findByTestId("offering-detail");
    expect(within(detail).getByTestId("view-offering")).toHaveTextContent("₹251");
    expect(within(detail).getByTestId("view-fee")).toHaveTextContent("₹15");
    expect(within(detail).getByTestId("view-total")).toHaveTextContent("₹266");
    expect(detail).toHaveTextContent("Asha Rao, Ravi Rao");
    expect(within(detail).getByTestId("receipt-hint")).toHaveTextContent(
      "Your receipt is ready, and we email it to you",
    );
    expect(detail).toHaveTextContent("TR/2026-27/000123");
    await user.click(within(detail).getByRole("button", { name: /Download receipt/ }));
    await waitFor(() => expect(api.receipt).toHaveBeenCalledWith("c1"));
    expect(saved).toHaveBeenCalledWith(
      expect.any(Blob),
      "offering-receipt-TC-ABC123.pdf",
    );
  });

  it("says the receipt is still being made, with no download, until the API says it is available", async () => {
    renderWithIntl(
      <OfferingDetail
        id="c1"
        api={{
          offering: vi
            .fn()
            .mockResolvedValue(
              view({ receipt: { available: false, number: null, url: null } }),
            ),
          receipt: vi.fn(),
        }}
      />,
    );
    expect(await screen.findByTestId("receipt-hint")).toHaveTextContent("being prepared");
    expect(screen.queryByRole("button", { name: /Download receipt/ })).toBeNull();
  });

  it("shows a download error without leaving the page", async () => {
    const user = userEvent.setup();
    const api = {
      offering: vi.fn().mockResolvedValue(view()),
      receipt: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 404,
            code: "RECEIPT_NOT_AVAILABLE",
            message: "x",
          }),
        ),
    };
    renderWithIntl(<OfferingDetail id="c1" api={api} />);
    await user.click(await screen.findByRole("button", { name: /Download receipt/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "receipt is not ready yet",
    );
    expect(saved).not.toHaveBeenCalled();
  });

  it("a refunded offering has no receipt panel and says so", async () => {
    renderWithIntl(
      <OfferingDetail
        id="c1"
        api={{
          offering: vi.fn().mockResolvedValue(view({ status: "refunded" })),
          receipt: vi.fn(),
        }}
      />,
    );
    expect(await screen.findByTestId("refunded-note")).toBeInTheDocument();
    expect(screen.queryByTestId("receipt-panel")).toBeNull();
  });

  it("receiptState reads the two states", () => {
    expect(receiptState(view())).toBe("ready");
    expect(
      receiptState(view({ receipt: { available: false, number: null, url: null } })),
    ).toBe("preparing");
  });
});
