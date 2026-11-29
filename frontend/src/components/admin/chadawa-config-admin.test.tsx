import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConfigResponse } from "@/lib/api/admin-bookings";
import { renderWithIntl } from "@/test/intl";
import { ChadawaConfigAdmin } from "./chadawa-config-admin";

const DEFAULT_NOTE =
  "This receipt acknowledges the offering and is NOT a GST tax invoice for the offering. It is a computer generated document.";

const config = (
  isPlaceholder: boolean,
  data: Record<string, unknown> = {},
): ConfigResponse => ({
  active: {
    version: 1,
    isActive: true,
    isPlaceholder,
    note: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    data: {
      feeBps: 500,
      feeMinPaise: 1000,
      feeMaxPaise: 10000,
      gstOnFeeBps: 1800,
      minOfferingPaise: 10100,
      maxOfferingPaise: 10000000,
      ...data,
    },
  },
  history: [],
});

function setup(c: ConfigResponse) {
  const api = {
    chadawaConfig: {
      get: vi.fn().mockResolvedValue(c),
      save: vi.fn().mockResolvedValue(c),
    },
  };
  renderWithIntl(<ChadawaConfigAdmin api={api as never} />);
  return api;
}
const section = async () => screen.findByTestId("tax-section");

describe("ChadawaConfigAdmin: fee numbers", () => {
  it("shows percents and rupees, and warns while the numbers are placeholders", async () => {
    setup(config(true));
    expect(await screen.findByTestId("chadawa-placeholder")).toHaveTextContent(
      "placeholders",
    );
    expect(screen.getByLabelText(/^Fee \(%\)/)).toHaveValue("5");
    expect(screen.getByLabelText(/^Min offering/)).toHaveValue("101");
  });

  it("keeps GST and the tax text out of the generic fee editor", async () => {
    setup(config(false));
    const tax = await section();
    // GST is edited only inside the tax card
    expect(screen.getAllByRole("textbox", { name: /GST/ })).toHaveLength(1);
    expect(within(tax).getByLabelText(/GST on the convenience fee/)).toHaveValue("18");
  });

  it("saves an edited fee as a new version in basis points", async () => {
    const user = userEvent.setup();
    const api = setup(config(false));
    const fee = await screen.findByLabelText(/^Fee \(%\)/);
    await user.clear(fee);
    await user.type(fee, "7");
    await user.click(screen.getByRole("checkbox", { name: /confirmed/i }));
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalled());
    const input = api.chadawaConfig.save.mock.calls[0]![0];
    expect(input.data.feeBps).toBe(700);
    expect(input.data.gstOnFeeBps).toBe(1800); // untouched
    expect(input.confirmedByBusiness).toBe(true);
  });
});

describe("ChadawaConfigAdmin: GST & tax section", () => {
  it("is its own card with its own heading, and says what saving does", async () => {
    setup(config(false));
    const tax = await section();
    expect(within(tax).getByRole("heading", { name: "GST & tax" })).toBeInTheDocument();
    expect(tax).toHaveTextContent("Saving creates a new version");
    expect(tax).toHaveTextContent("only to receipts issued afterwards");
    expect(tax).toHaveTextContent("audit");
  });

  it("shows the 'not confirmed by your CA' banner while the version is a placeholder, and not otherwise", async () => {
    setup(config(true));
    expect(await screen.findByTestId("tax-placeholder")).toHaveTextContent(
      "Tax treatment not confirmed by your CA yet: receipts use the default wording.",
    );
  });

  it("has no banner once the version is confirmed", async () => {
    setup(config(false));
    await section();
    expect(screen.queryByTestId("tax-placeholder")).toBeNull();
  });

  it("converts the GST percentage to basis points on save (18 -> 1800, 0 -> 0)", async () => {
    const user = userEvent.setup();
    const api = setup(config(false));
    const gst = await screen.findByLabelText(/GST on the convenience fee/);
    await user.clear(gst);
    await user.type(gst, "12.5");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalledTimes(1));
    expect(api.chadawaConfig.save.mock.calls[0]![0].data.gstOnFeeBps).toBe(1250);
    await user.clear(gst);
    await user.type(gst, "0");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalledTimes(2));
    expect(api.chadawaConfig.save.mock.calls[1]![0].data.gstOnFeeBps).toBe(0);
  });

  it("explains an invalid GST percentage and does not send it", async () => {
    const user = userEvent.setup();
    const api = setup(config(false));
    const gst = await screen.findByLabelText(/GST on the convenience fee/);
    await user.clear(gst);
    await user.type(gst, "60");
    expect(
      await screen.findByText(/Enter a percentage from 0 to 50/),
    ).toBeInTheDocument();
    // Save stays off while the entry is invalid, even though "6" on the way to "60" was a valid value
    expect(screen.getByRole("button", { name: /^Save/ })).toBeDisabled();
    expect(api.chadawaConfig.save).not.toHaveBeenCalled();
    await user.clear(gst);
    await user.type(gst, "6");
    expect(screen.getByRole("button", { name: /^Save/ })).toBeEnabled();
  });

  it("shows the default wording as the placeholder, in the hint and as the preview; a custom note replaces it in the preview", async () => {
    const user = userEvent.setup();
    setup(config(false));
    const tax = await section();
    const note = within(tax).getByLabelText(
      /Wording printed at the bottom of every receipt/,
    );
    expect(note).toHaveAttribute("placeholder", DEFAULT_NOTE);
    expect(within(tax).getByTestId("note-preview")).toHaveTextContent(DEFAULT_NOTE);
    expect(within(tax).getByTestId("note-preview")).toHaveTextContent("Default wording");
    await user.type(note, "GST exempt as per CA letter dated 1 Dec.");
    expect(within(tax).getByTestId("note-preview")).toHaveTextContent(
      "GST exempt as per CA letter dated 1 Dec.",
    );
    expect(within(tax).getByTestId("note-preview")).not.toHaveTextContent(DEFAULT_NOTE);
    expect(within(tax).getByTestId("note-preview")).toHaveTextContent("Your wording");
  });

  it("an empty receipt note is OMITTED from the saved data, not sent as an empty string", async () => {
    const user = userEvent.setup();
    const api = setup(config(false, { receiptTaxNote: "Old wording" }));
    const tax = await section();
    const note = within(tax).getByLabelText(
      /Wording printed at the bottom of every receipt/,
    );
    expect(note).toHaveValue("Old wording");
    await user.clear(note);
    await user.type(note, "   ");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalled());
    const data = api.chadawaConfig.save.mock.calls[0]![0].data;
    expect("receiptTaxNote" in data).toBe(false);
    expect(JSON.stringify(data)).not.toContain('""');
  });

  it("limits the receipt note to 600 characters and counts them live", async () => {
    setup(config(false));
    const tax = await section();
    const note = within(tax).getByLabelText(
      /Wording printed at the bottom of every receipt/,
    ) as HTMLTextAreaElement;
    expect(note).toHaveAttribute("maxlength", "600");
    expect(within(tax).getByTestId("note-counter")).toHaveTextContent(
      "0 of 600 characters",
    );
    fireEvent.change(note, { target: { value: "a".repeat(120) } });
    expect(within(tax).getByTestId("note-counter")).toHaveTextContent(
      "120 of 600 characters",
    );
    fireEvent.change(note, { target: { value: "b".repeat(600) } });
    expect(within(tax).getByTestId("note-counter")).toHaveTextContent(
      "600 of 600 characters",
    );
  });

  it("labels the tax notes as internal, limits them to 1000 characters, and saves them trimmed", async () => {
    const user = userEvent.setup();
    const api = setup(config(true));
    const tax = await section();
    const internal = within(tax).getByLabelText(
      /Internal notes \(never printed or sent to devotees\)/,
    );
    expect(internal).toHaveAttribute("maxlength", "1000");
    await user.type(internal, "  Confirmed by CA Mehta, email 2 Dec  ");
    expect(within(tax).getByTestId("internal-counter")).toHaveTextContent(
      "of 1000 characters",
    );
    await user.click(screen.getByRole("checkbox", { name: /confirmed/i }));
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalled());
    const input = api.chadawaConfig.save.mock.calls[0]![0];
    expect(input.data.taxNotes).toBe("Confirmed by CA Mehta, email 2 Dec");
    expect(input.confirmedByBusiness).toBe(true);
  });

  it("reads an older version without the new fields cleanly (empty fields, default preview, nothing extra sent)", async () => {
    const user = userEvent.setup();
    const api = setup(config(false));
    const tax = await section();
    expect(within(tax).getByLabelText(/Wording printed/)).toHaveValue("");
    expect(within(tax).getByLabelText(/Internal notes/)).toHaveValue("");
    expect(within(tax).getByTestId("note-preview")).toHaveTextContent(DEFAULT_NOTE);
    // change something else and save: the new keys are not invented
    const fee = screen.getByLabelText(/^Fee \(%\)/);
    await user.clear(fee);
    await user.type(fee, "6");
    await user.click(screen.getByRole("checkbox", { name: /confirmed/i }));
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(api.chadawaConfig.save).toHaveBeenCalled());
    const data = api.chadawaConfig.save.mock.calls[0]![0].data;
    expect("receiptTaxNote" in data).toBe(false);
    expect("taxNotes" in data).toBe(false);
  });
});
