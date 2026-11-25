import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as CatalogModule from "@/lib/api/admin-catalog";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { festival, listItem, makeApi, puja, taxon } from "./catalog-test-utils";

const api = vi.hoisted(() => ({}) as ReturnType<typeof makeApi>);
vi.mock("@/lib/api/admin-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogModule>()),
  adminCatalogApi: api,
}));

import { CatalogAdmin } from "./catalog-admin";

beforeEach(() => {
  Object.assign(api, makeApi());
  api.categories.list.mockResolvedValue([taxon()]);
  api.deities.list.mockResolvedValue([
    taxon({ id: "d1", slug: "ganesha", nameEn: "Ganesha" }),
  ]);
  api.festivals.list.mockResolvedValue([]);
  api.pujas.list.mockResolvedValue({ items: [listItem()], nextCursor: null });
});

describe("CatalogAdmin: hub and puja list", () => {
  it("opens on Pujas with status, price state and category", async () => {
    api.pujas.list.mockResolvedValue({
      items: [
        listItem(),
        listItem({
          id: "p2",
          slug: "vivah",
          nameEn: "Vivah",
          status: "published",
          priced: true,
        }),
      ],
      nextCursor: null,
    });
    renderWithIntl(<CatalogAdmin />);
    const row = await screen.findByTestId("puja-ganesh-puja");
    expect(within(row).getByText("Draft")).toBeInTheDocument();
    expect(within(row).getByText("No price yet")).toBeInTheDocument();
    expect(within(row).getByText(/Life events/)).toBeInTheDocument();
    const vivah = screen.getByTestId("puja-vivah");
    expect(within(vivah).getByText("Published")).toBeInTheDocument();
    expect(within(vivah).getByText("Priced")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Pujas" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("filters by status and searches by text, asking the API each time", async () => {
    const user = userEvent.setup();
    renderWithIntl(<CatalogAdmin />);
    await screen.findByTestId("puja-ganesh-puja");
    api.pujas.list.mockResolvedValue({ items: [], nextCursor: null });
    await user.selectOptions(screen.getByLabelText("Status"), "published");
    await waitFor(() =>
      expect(api.pujas.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "published" }),
      ),
    );
    expect(await screen.findByText("No pujas match these filters.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search pujas"), "ganesh{Enter}");
    await waitFor(() =>
      expect(api.pujas.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "published", q: "ganesh" }),
      ),
    );
  });

  it("loads more with the cursor and appends", async () => {
    const user = userEvent.setup();
    api.pujas.list
      .mockResolvedValueOnce({ items: [listItem()], nextCursor: "c2" })
      .mockResolvedValueOnce({
        items: [listItem({ id: "p3", slug: "havan", nameEn: "Havan" })],
        nextCursor: null,
      });
    renderWithIntl(<CatalogAdmin />);
    await screen.findByTestId("puja-ganesh-puja");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("puja-havan")).toBeInTheDocument();
    expect(screen.getByTestId("puja-ganesh-puja")).toBeInTheDocument();
    expect(api.pujas.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "c2" }),
    );
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows an empty state and a retryable error", async () => {
    api.pujas.list.mockResolvedValueOnce({ items: [], nextCursor: null });
    const { unmount } = renderWithIntl(<CatalogAdmin />);
    expect(
      await screen.findByText("No pujas yet. Add the first one."),
    ).toBeInTheDocument();
    unmount();

    const user = userEvent.setup();
    api.pujas.list.mockRejectedValueOnce(
      new IdentityApiError({ status: 500, code: "SERVER_ERROR", message: "x" }),
    );
    renderWithIntl(<CatalogAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong on our side",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("puja-ganesh-puja")).toBeInTheDocument();
  });

  it("opens the editor on the full record, and Back returns to the list", async () => {
    const user = userEvent.setup();
    api.pujas.get.mockResolvedValue(puja());
    renderWithIntl(<CatalogAdmin />);
    await user.click(await screen.findByRole("button", { name: /Edit\s*Ganesh Puja/ }));
    expect(
      await screen.findByRole("heading", { name: /Edit “Ganesh Puja”/ }),
    ).toBeInTheDocument();
    expect(api.pujas.get).toHaveBeenCalledWith("p1");
    await user.click(screen.getByRole("button", { name: "Back to pujas" }));
    expect(await screen.findByTestId("puja-ganesh-puja")).toBeInTheDocument();
  });

  it("after creating a puja it reopens on the saved record", async () => {
    const user = userEvent.setup();
    api.pujas.create.mockResolvedValue(
      puja({ id: "n1", slug: "new-puja", nameEn: "New Puja" }),
    );
    api.pujas.get.mockResolvedValue(
      puja({ id: "n1", slug: "new-puja", nameEn: "New Puja" }),
    );
    renderWithIntl(<CatalogAdmin />);
    await user.click(await screen.findByRole("button", { name: "New puja" }));
    await user.type(screen.getByLabelText(/Short name/), "new-puja");
    await user.type(screen.getByLabelText(/Name \(English\)/), "New Puja");
    await user.type(screen.getByLabelText(/Name \(Hindi\)/), "नई पूजा");
    await user.click(screen.getByRole("button", { name: "Create puja" }));
    expect(
      await screen.findByRole("heading", { name: /Edit “New Puja”/ }),
    ).toBeInTheDocument();
    expect(api.pujas.get).toHaveBeenCalledWith("n1");
  });

  it("tabs switch with the arrow keys", async () => {
    const user = userEvent.setup();
    renderWithIntl(<CatalogAdmin />);
    await screen.findByTestId("puja-ganesh-puja");
    screen.getByRole("tab", { name: "Pujas" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Categories" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Categories" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Festivals" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

describe("CatalogAdmin: categories and deities", () => {
  it("lists categories, creates one and stays on it for the picture", async () => {
    const user = userEvent.setup();
    const created = taxon({ id: "c9", slug: "daily", nameEn: "Daily", nameHi: "दैनिक" });
    api.categories.create.mockResolvedValue(created);
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Categories" }));
    expect(await screen.findByTestId("categories-life-events")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New category" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText("Enter a short name.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Short name/), "daily");
    await user.type(screen.getByLabelText(/Name \(English\)/), "Daily");
    await user.type(screen.getByLabelText(/Name \(Hindi\)/), "दैनिक");
    api.categories.list.mockResolvedValue([taxon(), created]);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.categories.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: "daily", nameEn: "Daily", position: 2 }),
      ),
    );
    // now editing the saved category: slug locked, picture can be uploaded
    expect(
      await screen.findByRole("heading", { name: /Edit “Daily”/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Short name/)).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Picture")).toBeInTheDocument();
  });

  it("an edit never sends the slug", async () => {
    const user = userEvent.setup();
    api.categories.update.mockResolvedValue(taxon({ nameEn: "Life events 2" }));
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Categories" }));
    await user.click(await screen.findByRole("button", { name: /Edit\s*Life events/ }));
    await user.type(screen.getByLabelText(/Name \(English\)/), " 2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.categories.update).toHaveBeenCalled());
    const [id, body] = api.categories.update.mock.calls[0]!;
    expect(id).toBe("c1");
    expect(body).not.toHaveProperty("slug");
  });

  it("shows IN_USE inside the delete confirmation and keeps the row", async () => {
    const user = userEvent.setup();
    api.deities.remove.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "IN_USE", message: "x" }),
    );
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Deities" }));
    await user.click(await screen.findByRole("button", { name: /Delete\s*Ganesha/ }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Yes, delete" }));
    expect(await within(dialog).findByText(/still used by pujas/)).toBeInTheDocument();
    expect(screen.getByTestId("deities-ganesha")).toBeInTheDocument();
  });

  it("deletes and reloads the list", async () => {
    const user = userEvent.setup();
    api.categories.remove.mockResolvedValue(undefined);
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Categories" }));
    await user.click(await screen.findByRole("button", { name: /Delete\s*Life events/ }));
    api.categories.list.mockResolvedValue([taxon({ active: false })]);
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByText("“Life events” was deleted.")).toBeInTheDocument();
    expect(api.categories.remove).toHaveBeenCalledWith("c1");
    expect(
      await within(screen.getByTestId("categories-life-events")).findByText("Deleted"),
    ).toBeInTheDocument();
  });
});

describe("CatalogAdmin: festivals", () => {
  beforeEach(() => {
    api.pujas.list.mockResolvedValue({
      items: [
        listItem(),
        listItem({ id: "p2", slug: "vivah", nameEn: "Vivah" }),
        listItem({ id: "p3", slug: "old", nameEn: "Old", status: "archived" }),
      ],
      nextCursor: null,
    });
  });

  it("creates a festival with dates and ordered pujas, and checks the date range", async () => {
    const user = userEvent.setup();
    api.festivals.create.mockResolvedValue(festival({ id: "f9" }));
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Festivals" }));
    expect(
      await screen.findByText("No festivals yet. Add the first one."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New festival" }));
    await user.type(screen.getByLabelText(/Short name/), "diwali");
    await user.type(screen.getByLabelText(/Name \(English\)/), "Diwali");
    await user.type(screen.getByLabelText(/Name \(Hindi\)/), "दीवाली");
    await user.type(screen.getByLabelText(/First day/), "2026-11-08");
    await user.type(screen.getByLabelText(/Last day/), "2026-11-07");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      screen.getByText("The last day can’t be before the first day."),
    ).toBeInTheDocument();
    expect(api.festivals.create).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Last day/));
    await user.type(screen.getByLabelText(/Last day/), "2026-11-12");
    // pick pujas: archived ones are not offered; order is the order added
    const select = await screen.findByLabelText("Add a puja");
    expect(within(select).queryByRole("option", { name: "Old" })).not.toBeInTheDocument();
    await user.selectOptions(select, "p2");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.selectOptions(screen.getByLabelText("Add a puja"), "p1");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Move Ganesh Puja up" }));
    await user.click(
      screen.getByRole("checkbox", { name: "Show this festival page on the site" }),
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.festivals.create).toHaveBeenCalled());
    expect(api.festivals.create).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "diwali",
        startsOn: "2026-11-08",
        endsOn: "2026-11-12",
        published: true,
        pujaIds: ["p1", "p2"],
      }),
    );
  });

  it("lists festivals with their dates and puja count", async () => {
    const user = userEvent.setup();
    api.festivals.list.mockResolvedValue([
      festival({ pujaIds: ["p1", "p2"], published: true }),
    ]);
    renderWithIntl(<CatalogAdmin />);
    await user.click(screen.getByRole("tab", { name: "Festivals" }));
    const row = await screen.findByTestId("festival-diwali");
    expect(within(row).getByText("Published")).toBeInTheDocument();
    expect(within(row).getByText(/2 pujas/)).toBeInTheDocument();
    expect(within(row).getByText(/8 Nov 2026/)).toBeInTheDocument();
  });
});
