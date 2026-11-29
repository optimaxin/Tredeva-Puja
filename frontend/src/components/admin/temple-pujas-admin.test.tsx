import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { AdminSlot, AdminTemplePuja } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/admin/temples/t1/pujas",
}));

import {
  TemplePujasAdmin,
  pujaDraftToFields,
  slotDraftToFields,
} from "./temple-pujas-admin";

const puja = (over: Partial<AdminTemplePuja> = {}): AdminTemplePuja => ({
  id: "p1",
  pujaTypeId: "pt1",
  name: "Rudrabhishek",
  nameHi: null,
  description: null,
  descriptionHi: null,
  pricePaise: 150_000,
  viewingModes: ["live"],
  capacity: 50,
  isActive: true,
  ...over,
});
const slot = (over: Partial<AdminSlot> = {}): AdminSlot => ({
  id: "s1",
  startsAt: "2099-12-01T01:00:00.000Z",
  endsAt: "2099-12-01T02:00:00.000Z",
  capacity: 50,
  booked: 3,
  streamUrl: null,
  recordingUrl: null,
  status: "open",
  ...over,
});

function setup() {
  const api = {
    temples: {
      get: vi.fn().mockResolvedValue({
        id: "t1",
        slug: "kashi",
        name: "Kashi Temple",
        legalName: "Trust",
        status: "active",
      }),
    },
    pujas: {
      list: vi.fn().mockResolvedValue({ items: [puja()] }),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    slots: {
      list: vi.fn().mockResolvedValue({ items: [slot()] }),
      create: vi.fn().mockResolvedValue(slot()),
      update: vi.fn(),
      remove: vi.fn(),
    },
  };
  const catalog = {
    pujas: {
      list: vi.fn().mockResolvedValue({
        items: [{ id: "pt1", nameEn: "Rudrabhishek" }],
        nextCursor: null,
      }),
    },
  };
  renderWithIntl(
    <TemplePujasAdmin id="t1" api={api as never} catalog={catalog as never} />,
  );
  return api;
}

describe("draft validation", () => {
  it("slot drafts need both times in order and at least one seat; the IST times become instants", () => {
    const base = {
      starts: "2099-12-01T06:30",
      ends: "2099-12-01T07:30",
      capacity: "20",
      streamUrl: " https://www.youtube.com/live/abcDEF12345 ",
      recordingUrl: "",
      status: "open" as const,
    };
    expect(slotDraftToFields(base)).toEqual({
      ok: true,
      fields: {
        startsAt: "2099-12-01T01:00:00.000Z",
        endsAt: "2099-12-01T02:00:00.000Z",
        capacity: 20,
        streamUrl: "https://www.youtube.com/live/abcDEF12345",
        recordingUrl: null,
        status: "open",
      },
    });
    expect(slotDraftToFields({ ...base, starts: "" })).toEqual({
      ok: false,
      problem: "times",
    });
    expect(slotDraftToFields({ ...base, ends: "2099-12-01T06:30" })).toEqual({
      ok: false,
      problem: "order",
    });
    expect(slotDraftToFields({ ...base, capacity: "0" })).toEqual({
      ok: false,
      problem: "capacity",
    });
  });
  it("puja drafts need a puja, a price, seats and a viewing mode", () => {
    const base = {
      pujaTypeId: "pt1",
      price: "1500",
      capacity: "50",
      modes: ["recording" as const, "live" as const],
      description: "",
      descriptionHi: " हिंदी विवरण ",
      isActive: true,
    };
    expect(pujaDraftToFields(base)).toMatchObject({
      ok: true,
      fields: {
        pricePaise: 150_000,
        viewingModes: ["live", "recording"],
        description: null,
        descriptionHi: "हिंदी विवरण",
      },
    });
    expect(pujaDraftToFields({ ...base, pujaTypeId: "" })).toEqual({
      ok: false,
      problem: "puja",
    });
    expect(pujaDraftToFields({ ...base, price: "abc" })).toEqual({
      ok: false,
      problem: "price",
    });
    expect(pujaDraftToFields({ ...base, modes: [] })).toEqual({
      ok: false,
      problem: "modes",
    });
  });
});

describe("TemplePujasAdmin slots", () => {
  async function openSlotForm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Show slots" }));
    await user.click(await screen.findByRole("button", { name: "New slot" }));
    return screen.getByTestId("slot-form");
  }

  it("creates a slot with a stream link", async () => {
    const user = userEvent.setup();
    const api = setup();
    const form = await openSlotForm(user);
    await user.type(within(form).getByLabelText(/Starts/), "2099-12-01T06:30");
    await user.type(within(form).getByLabelText(/Ends/), "2099-12-01T07:30");
    await user.type(
      within(form).getByLabelText(/Live stream link/),
      "https://www.youtube.com/live/abcDEF12345",
    );
    await user.click(within(form).getByRole("button", { name: "Create slot" }));
    await waitFor(() => expect(api.slots.create).toHaveBeenCalled());
    expect(api.slots.create.mock.calls[0]![0]).toBe("p1");
    expect(api.slots.create.mock.calls[0]![1]).toMatchObject({
      startsAt: "2099-12-01T01:00:00.000Z",
      streamUrl: "https://www.youtube.com/live/abcDEF12345",
      capacity: 50,
    });
  });

  it("shows STREAM_URL_REJECTED on the stream field, keeps the form open and clears the message when the link is edited", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.slots.create.mockRejectedValue(
      new IdentityApiError({ status: 422, code: "STREAM_URL_REJECTED", message: "x" }),
    );
    const form = await openSlotForm(user);
    await user.type(within(form).getByLabelText(/Starts/), "2099-12-01T06:30");
    await user.type(within(form).getByLabelText(/Ends/), "2099-12-01T07:30");
    const stream = within(form).getByLabelText(/Live stream link/);
    await user.type(stream, "https://evil.example/live");
    await user.click(within(form).getByRole("button", { name: "Create slot" }));
    const message = await within(form).findByText(/This link is not allowed/);
    expect(stream).toHaveAttribute("aria-invalid", "true");
    expect(within(form).getByRole("button", { name: "Create slot" })).toBeInTheDocument();
    // not shown as a second, generic banner
    expect(within(form).queryAllByRole("alert")).toHaveLength(1);
    await user.type(stream, "x");
    await waitFor(() => expect(message).not.toBeInTheDocument());
  });

  it("validates the times before calling the API", async () => {
    const user = userEvent.setup();
    const api = setup();
    const form = await openSlotForm(user);
    await user.click(within(form).getByRole("button", { name: "Create slot" }));
    expect(
      await within(form).findByText("Enter both a start and an end time."),
    ).toBeInTheDocument();
    expect(api.slots.create).not.toHaveBeenCalled();
  });
});

describe("TemplePujasAdmin: 7b behaviours", () => {
  it("offers no Edit for a cancelled slot (saving it would reopen it)", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.slots.list.mockResolvedValue({
      items: [slot({ id: "s9", status: "cancelled" }), slot({ id: "s1" })],
    });
    await user.click(await screen.findByRole("button", { name: "Show slots" }));
    const cancelled = await screen.findByTestId("slot-s9");
    expect(within(cancelled).getByText(/Cancelled/)).toBeInTheDocument();
    expect(within(cancelled).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(
      within(screen.getByTestId("slot-s1")).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
  });

  it("shows STREAM_URL_REJECTED on the recording link when only a recording link was entered", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.slots.create.mockRejectedValue(
      new IdentityApiError({ status: 422, code: "STREAM_URL_REJECTED", message: "x" }),
    );
    await user.click(await screen.findByRole("button", { name: "Show slots" }));
    await user.click(await screen.findByRole("button", { name: "New slot" }));
    const form = screen.getByTestId("slot-form");
    await user.type(within(form).getByLabelText(/Starts/), "2099-12-01T06:30");
    await user.type(within(form).getByLabelText(/Ends/), "2099-12-01T07:30");
    const rec = within(form).getByLabelText(/Recording link/);
    await user.type(rec, "https://example.org/rec.mp4");
    await user.click(within(form).getByRole("button", { name: "Create slot" }));
    expect(
      await within(form).findByText(/The same rule applies to the recording link/),
    ).toBeInTheDocument();
    expect(rec).toHaveAttribute("aria-invalid", "true");
    expect(within(form).getByLabelText(/Live stream link/)).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("a puja type already offered by the temple is explained (TEMPLE_PUJA_EXISTS)", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.pujas.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "TEMPLE_PUJA_EXISTS", message: "x" }),
    );
    await user.click(await screen.findByRole("button", { name: "New puja" }));
    const form = screen.getByTestId("puja-new");
    await user.selectOptions(await within(form).findByLabelText(/^Puja/), "pt1");
    await user.type(within(form).getByLabelText(/^Price/), "1500");
    await user.click(within(form).getByRole("button", { name: "Create puja" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "already offers that puja",
    );
  });
});
