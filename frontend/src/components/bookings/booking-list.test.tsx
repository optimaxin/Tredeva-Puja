import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { BookingList } from "./booking-list";
import { summary } from "./test-utils";

describe("BookingList", () => {
  it("lists bookings newest first with status, date, city and total, linking to the detail page", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({
        items: [
          summary(),
          summary({
            id: "b2",
            code: "TP-2",
            status: "payment_pending",
            mode: "online",
            city: "",
          }),
        ],
        nextCursor: null,
      }),
    };
    renderWithIntl(<BookingList api={api} />);
    const list = await screen.findByRole("list", { name: "Your bookings" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Confirmed")).toBeInTheDocument();
    expect(within(items[0]!).getByText("Varanasi")).toBeInTheDocument();
    expect(within(items[0]!).getByText("₹2,499")).toBeInTheDocument();
    expect(within(items[0]!).getByRole("link", { name: "Ganesh Puja" })).toHaveAttribute(
      "href",
      "/account/bookings/b1",
    );
    expect(within(items[1]!).getByText("Awaiting payment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("filters by status by asking the API again", async () => {
    const user = userEvent.setup();
    const api = {
      list: vi.fn().mockResolvedValue({ items: [summary()], nextCursor: null }),
    };
    renderWithIntl(<BookingList api={api} />);
    await screen.findByRole("list");
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    await user.selectOptions(screen.getByLabelText("Show"), "cancelled");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith({ status: "cancelled", limit: 20 }),
    );
    expect(await screen.findByTestId("bookings-empty")).toHaveTextContent(
      "You have no bookings with this status.",
    );
  });

  it("follows the cursor with Load more and appends the next page", async () => {
    const user = userEvent.setup();
    const api = {
      list: vi
        .fn()
        .mockResolvedValueOnce({ items: [summary()], nextCursor: "c1" })
        .mockResolvedValueOnce({
          items: [summary({ id: "b2", code: "TP-2" })],
          nextCursor: null,
        }),
    };
    renderWithIntl(<BookingList api={api} />);
    await screen.findByRole("list");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(api.list).toHaveBeenLastCalledWith({
      status: undefined,
      cursor: "c1",
      limit: 20,
    });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("explains an empty account and links to the pujas", async () => {
    const api = { list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) };
    renderWithIntl(<BookingList api={api} />);
    expect(await screen.findByText("No bookings yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse pujas" })).toHaveAttribute(
      "href",
      "/pujas",
    );
  });

  it("shows an error with retry", async () => {
    const user = userEvent.setup();
    const api = {
      list: vi
        .fn()
        .mockRejectedValueOnce(new Error("x"))
        .mockResolvedValue({ items: [summary()], nextCursor: null }),
    };
    renderWithIntl(<BookingList api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn’t load your bookings",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list")).toBeInTheDocument();
  });

  it("renders in Hindi", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({ items: [summary()], nextCursor: null }),
    };
    renderWithIntl(<BookingList api={api} />, { locale: "hi" });
    expect(await screen.findByText("गणेश पूजा")).toBeInTheDocument();
    expect(within(screen.getByRole("list")).getByText("पक्की")).toBeInTheDocument();
  });
});
