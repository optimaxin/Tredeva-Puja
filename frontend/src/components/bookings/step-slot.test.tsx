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
  endsAt: startsAt,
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
  it("sets muhurat times apart in a highlighted, named group with the +6% price", async () => {
    setup([
      slot("2026-12-16T04:30:00.000Z"), // 10:00 am
      slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT }), // 11:40 am
      slot("2026-12-16T06:30:00.000Z", { muhurat: MUHURAT }), // 12:00 pm
    ]);
    const group = await screen.findByTestId("muhurat-group");
    expect(within(group).getByText("Shubh Muhurat: Abhijit Muhurat")).toBeVisible();
    expect(within(group).getByText(/Prices for these times are 6% higher/)).toBeVisible();
    const inGroup = within(group).getAllByRole("button");
    expect(inGroup).toHaveLength(2);
    expect(inGroup[0]).toHaveAccessibleName(
      "11:40 am, Shubh Muhurat Abhijit Muhurat, price 6% higher",
    );
    expect(inGroup[0]).toHaveAttribute("data-muhurat", "true");
    // the regular time stays outside the group, under its own heading, with no premium mark
    expect(screen.getByRole("heading", { name: "Other times" })).toBeVisible();
    const regular = screen.getByRole("button", { name: "10:00 am" });
    expect(group).not.toContainElement(regular);
    expect(regular).not.toHaveAttribute("data-muhurat");
  });

  it("selecting a muhurat time reports that slot", async () => {
    const user = userEvent.setup();
    const { onChange } = setup([slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT })]);
    await user.click(
      await screen.findByRole("button", { name: /11:40 am, Shubh Muhurat/ }),
    );
    expect(onChange).toHaveBeenCalledWith({ slotStartsAt: "2026-12-16T06:10:00.000Z" });
  });

  it("shows no muhurat group and no 'Other times' heading when there is none", async () => {
    setup([slot("2026-12-16T04:30:00.000Z")]);
    await screen.findByRole("button", { name: "10:00 am" });
    expect(screen.queryByTestId("muhurat-group")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Other times" })).toBeNull();
  });

  it("an unavailable muhurat time is disabled", async () => {
    setup([slot("2026-12-16T06:10:00.000Z", { muhurat: MUHURAT, available: false })]);
    expect(
      await screen.findByRole("button", { name: "11:40 am, not available" }),
    ).toBeDisabled();
  });
});
