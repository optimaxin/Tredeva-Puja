import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { RequestSheet } from "./request-sheet";

const filed = { id: "r1", kind: "offering_create", status: "pending" };
const catalog = {
  pujas: vi.fn().mockResolvedValue([
    { id: "pt1", nameEn: "Rudrabhishek", nameHi: "रुद्राभिषेक" },
    { id: "pt2", nameEn: "Satyanarayan", nameHi: "सत्यनारायण" },
  ]),
};

function open(kind: Parameters<typeof RequestSheet>[0]["kind"], extra = {}) {
  const api = makeApi();
  api.requests.create.mockResolvedValue(filed);
  const onFiled = vi.fn();
  const onOpenChange = vi.fn();
  renderPortal(
    <RequestSheet
      open
      onOpenChange={onOpenChange}
      kind={kind}
      onFiled={onFiled}
      catalog={catalog as never}
      {...extra}
    />,
    { api },
  );
  return { api, onFiled, onOpenChange };
}

const reason = () => screen.getByLabelText(/Why do you want this/);

describe("RequestSheet", () => {
  it("always explains that nothing changes until an administrator approves", () => {
    open("puja_change_price", { target: { id: "p1", label: "Rudrabhishek" } });
    expect(screen.getByText(/needs approval from Tredeva Puja/)).toBeInTheDocument();
    expect(screen.getByText("For: Rudrabhishek")).toBeInTheDocument();
  });

  it("offering_create files a strict payload with the slug from the name and no target", async () => {
    const { api, onFiled, onOpenChange } = open("offering_create");
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), "Rose Garland");
    await userEvent.type(screen.getByLabelText(/^Amount/), "251");
    await userEvent.type(reason(), "Devotees ask for it");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(api.requests.create).toHaveBeenCalledTimes(1));
    expect(api.requests.create).toHaveBeenCalledWith({
      kind: "offering_create",
      payload: {
        slug: "rose-garland",
        name: "Rose Garland",
        nameHi: null,
        description: null,
        descriptionHi: null,
        amountPaise: 25_100,
      },
      reason: "Devotees ask for it",
    });
    expect(onFiled).toHaveBeenCalledWith(filed);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("will not send without a reason or with an invalid amount, and says why on the field", async () => {
    const { api } = open("offering_create");
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), "Lamp");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText("Enter an amount in rupees, for example 501."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Please give a reason of at least 3 characters."),
    ).toBeInTheDocument();
    expect(api.requests.create).not.toHaveBeenCalled();
  });

  it("offering_change_amount targets the offering and is prefilled from its current amount", async () => {
    const { api } = open("offering_change_amount", {
      target: {
        id: "o1",
        label: "Flowers",
        currentAmount: { mode: "fixed", amount: "501", min: "", max: "" },
      },
    });
    const amount = screen.getByLabelText(/^Amount/);
    expect(amount).toHaveValue("501");
    await userEvent.clear(amount);
    await userEvent.type(amount, "601");
    await userEvent.type(reason(), "Cost went up");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith({
        kind: "offering_change_amount",
        targetId: "o1",
        payload: { amountPaise: 60_100 },
        reason: "Cost went up",
      }),
    );
  });

  it("a custom amount range needs a smallest not above the largest", async () => {
    const { api } = open("offering_change_amount", {
      target: { id: "o1", label: "Flowers" },
    });
    await userEvent.click(screen.getByRole("radio", { name: /Devotee chooses/ }));
    await userEvent.type(screen.getByLabelText(/Smallest amount/), "500");
    await userEvent.type(screen.getByLabelText(/Largest amount/), "100");
    await userEvent.type(reason(), "Because");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText(/the smallest not above the largest/),
    ).toBeInTheDocument();
    expect(api.requests.create).not.toHaveBeenCalled();
  });

  it("puja_create picks a catalogue puja, modes, price and seats", async () => {
    const { api } = open("puja_create");
    const select = await screen.findByLabelText(/^Puja/);
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(3));
    await userEvent.selectOptions(select, "pt2");
    await userEvent.type(screen.getByLabelText(/^Price/), "1500");
    await userEvent.type(screen.getByLabelText(/Seats per slot/), "30");
    await userEvent.click(screen.getByRole("checkbox", { name: "Recording" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Live online" }));
    await userEvent.type(reason(), "Popular puja");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith({
        kind: "puja_create",
        payload: {
          pujaTypeId: "pt2",
          pricePaise: 150_000,
          viewingModes: ["live", "recording"],
          capacity: 30,
          description: null,
          descriptionHi: null,
        },
        reason: "Popular puja",
      }),
    );
  });

  it("slot_cancel warns about refunds and sends an empty payload for the slot", async () => {
    const { api } = open("slot_cancel", {
      target: { id: "s1", label: "Rudrabhishek, 6:30 am" },
    });
    expect(
      screen.getByText(/every confirmed booking in it is refunded/),
    ).toBeInTheDocument();
    await userEvent.type(reason(), "Priest unwell");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith({
        kind: "slot_cancel",
        targetId: "s1",
        payload: {},
        reason: "Priest unwell",
      }),
    );
  });

  it("profile_change needs at least one language", async () => {
    const { api } = open("profile_change");
    await userEvent.type(reason(), "Update text");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText("Write the new description in at least one language."),
    ).toBeInTheDocument();
    await userEvent.type(
      screen.getAllByLabelText(/^Description \(English\)/)[0]!,
      "A very old temple",
    );
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith({
        kind: "profile_change",
        payload: { description: "A very old temple" },
        reason: "Update text",
      }),
    );
  });

  it("shows the API's reason for refusing (duplicate request) and stays open", async () => {
    const { api, onOpenChange } = open("puja_change_price", {
      target: { id: "p1", label: "R" },
    });
    api.requests.create.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "TEMPLE_REQUEST_DUPLICATE",
        message: "dup",
      }),
    );
    await userEvent.type(screen.getByLabelText(/New price/), "1800");
    await userEvent.type(reason(), "Costs");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already waiting for approval",
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
