import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BookablePuja } from "@/lib/bookings/bookable";
import type { BookingDraft } from "@/lib/bookings/stepper";
import { renderWithIntl } from "@/test/intl";
import { StepSlot } from "./step-slot";

const puja: BookablePuja = {
  id: "p1",
  slug: "satyanarayan",
  nameEn: "Satyanarayan Puja",
  nameHi: "सत्यनारायण पूजा",
  modes: [{ mode: "online", durationMinutes: 60, basePricePaise: 200000 }],
};
// 15 Dec 2026, 10:00 IST
const NOW = new Date("2026-12-15T04:30:00Z");
const MUHURAT = {
  id: "m1",
  nameEn: "Abhijit Muhurat",
  nameHi: "अभिजित मुहूर्त",
  premiumBps: 600,
};
const slot = (startsAt: string, over = {}) => ({
  startsAt,
  endsAt: new Date(new Date(startsAt).getTime() + 60 * 60_000).toISOString(),
  available: true,
  muhurat: null,
  ...over,
});

function setup(slots: ReturnType<typeof slot>[]) {
  const api = { slots: vi.fn().mockResolvedValue({ date: "2026-12-16", slots }) };
  const onChange = vi.fn();
  const draft = { mode: "online", date: "2026-12-16" } as BookingDraft;
  renderWithIntl(
    <StepSlot puja={puja} draft={draft} onChange={onChange} api={api} now={NOW} />,
  );
  return { api, onChange };
}

describe("StepSlot calendar", () => {
  it("offers today and the next 29 days only, across both months", () => {
    setup([]);
    const dates = screen.getByRole("group", { name: "Date" });
    expect(within(dates).getAllByRole("button")).toHaveLength(30);
    expect(within(dates).getByRole("heading", { name: "December 2026" })).toBeVisible();
    expect(within(dates).getByRole("heading", { name: "January 2027" })).toBeVisible();
    expect(
      within(dates).getByRole("button", { name: /Today, Tuesday, 15 December/ }),
    ).toBeVisible();
    expect(
      within(dates).getByRole("button", { name: /Wednesday, 13 January/ }),
    ).toBeVisible();
    expect(within(dates).queryByRole("button", { name: /14 January/ })).toBeNull();
  });
});

describe("StepSlot Shubh Muhurat", () => {
  it("sets muhurat times apart in a highlighted, named group, with no percentage shown", async () => {
    setup([
      slot("2026-12-16T04:30:00.000Z"), // 10:00 am
      slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT }), // 11:40 am
      slot("2026-12-16T06:30:00.000Z", { muhurat: MUHURAT }), // 12:00 pm
    ]);
    const group = await screen.findByTestId("muhurat-group");
    expect(within(group).getByText("Shubh Muhurat: Abhijit Muhurat")).toBeVisible();
    expect(within(group).getByText(/The price for these times is higher/)).toBeVisible();
    // the percentage is an admin matter: customers never see it
    expect(within(group).queryByText(/%/)).toBeNull();
    expect(screen.queryByText(/\+\s?6/)).toBeNull();
    const inGroup = within(group).getAllByRole("button");
    expect(inGroup).toHaveLength(2);
    expect(inGroup[0]).toHaveAccessibleName(
      "11:40 am – 12:40 pm, Shubh Muhurat Abhijit Muhurat",
    );
    expect(inGroup[0]).toHaveAttribute("data-muhurat", "true");
    // the regular time stays outside the group, under its own heading
    expect(screen.getByRole("heading", { name: "Other times" })).toBeVisible();
    const regular = screen.getByRole("button", { name: "10:00 am – 11:00 am" });
    expect(group).not.toContainElement(regular);
    expect(regular).not.toHaveAttribute("data-muhurat");
  });

  it("selecting a muhurat time reports that slot", async () => {
    const user = userEvent.setup();
    const { onChange } = setup([slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT })]);
    await user.click(
      await screen.findByRole("button", { name: /11:40 am – 12:40 pm, Shubh Muhurat/ }),
    );
    expect(onChange).toHaveBeenCalledWith({ slotStartsAt: "2026-12-16T06:10:00.000Z" });
  });

  it("shows no muhurat group and no 'Other times' heading when there is none", async () => {
    setup([slot("2026-12-16T04:30:00.000Z")]);
    await screen.findByRole("button", { name: "10:00 am – 11:00 am" });
    expect(screen.queryByTestId("muhurat-group")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Other times" })).toBeNull();
  });

  it("an unavailable muhurat time is disabled", async () => {
    setup([slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT, available: false })]);
    expect(
      await screen.findByRole("button", { name: "11:40 am – 12:40 pm, not available" }),
    ).toBeDisabled();
  });
});

describe("StepSlot slot length follows the puja duration", () => {
  it("shows one-hour ranges for a 1-hour puja", async () => {
    setup([slot("2026-12-16T04:30:00.000Z")]);
    expect(await screen.findByTestId("slot-length")).toHaveTextContent(
      "Each time slot is for a 1 hr puja.",
    );
    expect(screen.getByRole("button", { name: "10:00 am – 11:00 am" })).toBeVisible();
  });

  it("shows two-hour ranges for a 2-hour puja", async () => {
    setup([slot("2026-12-16T04:30:00.000Z", { endsAt: "2026-12-16T06:30:00.000Z" })]);
    expect(await screen.findByTestId("slot-length")).toHaveTextContent("a 2 hr puja");
    expect(screen.getByRole("button", { name: "10:00 am – 12:00 pm" })).toBeVisible();
  });

  it("words a 90-minute puja as 1 hr 30 min", async () => {
    setup([slot("2026-12-16T04:30:00.000Z", { endsAt: "2026-12-16T06:00:00.000Z" })]);
    expect(await screen.findByTestId("slot-length")).toHaveTextContent("1 hr 30 min");
  });
});
