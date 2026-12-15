import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AdminModule from "@/lib/api/admin-bookings";
import type {
  ConfigResponse,
  PricingConfigData,
  RefundPolicyData,
  VersionedConfig,
} from "@/lib/api/admin-bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  pricing: {
    getConfig: vi.fn(),
    saveConfig: vi.fn(),
    getRefundPolicy: vi.fn(),
    saveRefundPolicy: vi.fn(),
    cityBands: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
    festivalSurges: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
    shubhMuhurats: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
  },
  pujas: vi.fn(),
}));
vi.mock("@/lib/api/catalog-lookup", () => ({ catalogLookupApi: { pujas: api.pujas } }));
vi.mock("@/lib/api/admin-bookings", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminModule>()),
  adminBookingsApi: api,
}));

import { PricingAdmin } from "./pricing-admin";

/** The seeded `pricing_config.data` shape (backend pricing/config.ts, strict). */
const pricingData: PricingConfigData = {
  gstBps: 1800,
  sacCode: "999799",
  minLeadMinutes: 120,
  quoteTtlMinutes: 15,
  slotStepMinutes: 30,
  dayStart: "05:00",
  dayEnd: "21:00",
  travelBufferMinutes: 45,
  tiers: [
    { tier: "standard", premiumBps: 0 },
    { tier: "senior", premiumBps: 2000 },
  ],
  urgencyRules: [
    { maxLeadMinutes: 360, premiumBps: 1500 },
    { maxLeadMinutes: 1440, premiumBps: 500 },
  ],
  timeOfDayWindows: [
    { code: "early_morning", startHour: 5, endHour: 7, premiumBps: 500 },
    { code: "late_night", startHour: 21, endHour: 4, premiumBps: 1500 },
  ],
};
const policyData: RefundPolicyData = {
  freeCancelHoursBefore: 24,
  beforeAssignmentBps: 10000,
  afterAssignmentBps: 7500,
  afterDispatchBps: 2500,
  afterStartBps: 0,
  adminApprovalAbovePaise: 500000,
};

const active = (
  data: Record<string, unknown>,
  over: Partial<VersionedConfig> = {},
): VersionedConfig => ({
  version: 3,
  isActive: true,
  isPlaceholder: true,
  note: null,
  createdAt: "2026-11-24T00:00:00Z",
  data,
  ...over,
});
/** GET and PUT answer `{ active, history[] }`. */
const config = (over: Partial<VersionedConfig> = {}): ConfigResponse => ({
  active: active(pricingData as unknown as Record<string, unknown>, over),
  history: [
    {
      version: 2,
      isActive: false,
      isPlaceholder: true,
      note: "first draft",
      createdAt: "2026-11-23T00:00:00Z",
    },
  ],
});
const policy = (over: Partial<VersionedConfig> = {}): ConfigResponse => ({
  active: active(policyData as unknown as Record<string, unknown>, {
    version: 1,
    ...over,
  }),
  history: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  api.pricing.getConfig.mockResolvedValue(config());
  api.pricing.getRefundPolicy.mockResolvedValue(policy({ isPlaceholder: false }));
  api.pricing.cityBands.list.mockResolvedValue([]);
  api.pricing.festivalSurges.list.mockResolvedValue([]);
  api.pricing.shubhMuhurats.list.mockResolvedValue([]);
  api.pujas.mockResolvedValue([{ id: "p1", nameEn: "Satyanarayan Puja" }]);
});

describe("PricingAdmin", () => {
  it("shows a banner while the pricing config is still a placeholder", async () => {
    renderWithIntl(<PricingAdmin />);
    const banner = await screen.findByTestId("placeholder-banner");
    expect(banner).toHaveTextContent("These numbers are placeholders");
    expect(banner).toHaveTextContent("Pricing");
    expect(banner).not.toHaveTextContent("Refund policy");
    expect(await screen.findByText("Placeholder")).toBeInTheDocument();
  });

  it("lists the refund policy in the banner too when it is a placeholder", async () => {
    api.pricing.getRefundPolicy.mockResolvedValue(policy({ isPlaceholder: true }));
    renderWithIntl(<PricingAdmin />);
    const banner = await screen.findByTestId("placeholder-banner");
    await waitFor(() => expect(banner).toHaveTextContent("Refund policy"));
  });

  it("hides the banner once everything is confirmed", async () => {
    api.pricing.getConfig.mockResolvedValue(config({ isPlaceholder: false }));
    renderWithIntl(<PricingAdmin />);
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    expect(screen.queryByTestId("placeholder-banner")).toBeNull();
  });

  it("edits the backend's fields with their units: percent, minutes, IST hours, rows", async () => {
    renderWithIntl(<PricingAdmin />);
    expect(await screen.findByLabelText("GST rate (%)")).toHaveValue("18");
    expect(screen.getByLabelText("Gap between start times (minutes)")).toHaveValue("30");
    expect(screen.getByLabelText("SAC code (tax code for the service)")).toHaveValue(
      "999799",
    );
    expect(screen.getByLabelText("First start time (IST, HH:MM)")).toHaveValue("05:00");
    // tiers (2) + urgency rules (2) + time-of-day windows (2)
    expect(screen.getAllByLabelText("Premium (%)")).toHaveLength(6);
    expect(screen.getAllByLabelText("Up to (minutes ahead)")).toHaveLength(2);
    // Windows are hours (not bps) and say they are IST.
    expect(screen.getAllByLabelText("From hour (IST, 0 to 23)")).toHaveLength(2);
    expect(screen.getAllByLabelText(/^Until hour \(IST/)).toHaveLength(2);
  });

  it("the tier list is fixed: names are read-only and rows cannot be added or removed", async () => {
    renderWithIntl(<PricingAdmin />);
    await screen.findByLabelText("GST rate (%)");
    const names = screen.getAllByLabelText("Tier");
    expect(names).toHaveLength(2);
    for (const n of names) expect(n).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /Add to Pandit tiers/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove Pandit tiers/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Add to Short-notice premiums" }),
    ).toBeInTheDocument();
  });

  it("a new urgency rule and a new window start from values the backend accepts", async () => {
    const user = userEvent.setup();
    api.pricing.saveConfig.mockResolvedValue(config({ version: 4 }));
    renderWithIntl(<PricingAdmin />);
    await user.click(
      await screen.findByRole("button", { name: "Add to Short-notice premiums" }),
    );
    await user.click(screen.getByRole("button", { name: "Add to Time-of-day premiums" }));
    await user.click(screen.getByRole("button", { name: "Save new version" }));
    await waitFor(() => expect(api.pricing.saveConfig).toHaveBeenCalled());
    const data = api.pricing.saveConfig.mock.calls[0]![0].data as PricingConfigData;
    expect(data.urgencyRules.map((r) => r.maxLeadMinutes)).toEqual([360, 1440, 2880]);
    expect(data.timeOfDayWindows[2]).toEqual({
      code: "window_3",
      startHour: 4,
      endHour: 5,
      premiumBps: 0,
    });
    expect(Object.keys(data).sort()).toEqual(Object.keys(pricingData).sort());
  });

  it("saves a new version with the edited data, and the business-confirmed flag only if ticked", async () => {
    const user = userEvent.setup();
    api.pricing.saveConfig.mockResolvedValue(
      config({ version: 4, isPlaceholder: false }),
    );
    renderWithIntl(<PricingAdmin />);
    const save = await screen.findByRole("button", { name: "Save new version" });
    expect(save).toBeDisabled();
    const gst = screen.getByLabelText("GST rate (%)");
    await user.clear(gst);
    await user.type(gst, "12.5");
    await user.click(screen.getByRole("checkbox", { name: /Confirmed by business/ }));
    await user.click(save);
    await waitFor(() => expect(api.pricing.saveConfig).toHaveBeenCalled());
    const sent = api.pricing.saveConfig.mock.calls[0]![0];
    expect(sent.confirmedByBusiness).toBe(true);
    expect(sent.data.gstBps).toBe(1250);
    expect(sent.data.urgencyRules).toHaveLength(2);
    expect(sent.data.tiers).toEqual(pricingData.tiers);
    expect(await screen.findByText("Saved as version 4.")).toBeInTheDocument();
  });

  it("does not claim business confirmation unless the box is ticked", async () => {
    const user = userEvent.setup();
    api.pricing.saveConfig.mockResolvedValue(config({ version: 4 }));
    renderWithIntl(<PricingAdmin />);
    const slot = await screen.findByLabelText("Gap between start times (minutes)");
    await user.clear(slot);
    await user.type(slot, "45");
    await user.click(screen.getByRole("button", { name: "Save new version" }));
    await waitFor(() => expect(api.pricing.saveConfig).toHaveBeenCalled());
    expect(api.pricing.saveConfig.mock.calls[0]![0]).toMatchObject({
      confirmedByBusiness: false,
      data: { slotStepMinutes: 45 },
    });
  });

  it("whole-number fields reject decimals", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PricingAdmin />);
    const slot = await screen.findByLabelText("Gap between start times (minutes)");
    await user.clear(slot);
    await user.type(slot, "7.5");
    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
  });

  it("warns that saving a confirmed version without the tick makes it a placeholder again", async () => {
    const user = userEvent.setup();
    api.pricing.getConfig.mockResolvedValue(config({ isPlaceholder: false }));
    renderWithIntl(<PricingAdmin />);
    expect(screen.queryByTestId("confirm-warning")).toBeNull();
    const slot = await screen.findByLabelText("Gap between start times (minutes)");
    await user.clear(slot);
    await user.type(slot, "60");
    expect(screen.getByTestId("confirm-warning")).toHaveTextContent("placeholder again");
    await user.click(screen.getByRole("checkbox", { name: /Confirmed by business/ }));
    expect(screen.queryByTestId("confirm-warning")).toBeNull();
  });

  it("lists earlier versions from `history`", async () => {
    renderWithIntl(<PricingAdmin />);
    const history = await screen.findByRole("region", { name: "Earlier versions" });
    expect(history).toHaveTextContent("Version 2");
    expect(history).toHaveTextContent("placeholder");
    expect(history).toHaveTextContent("first draft");
  });

  it("shows each rule the backend says the document broke", async () => {
    const user = userEvent.setup();
    api.pricing.saveConfig.mockRejectedValue(
      new IdentityApiError({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Configuration is not valid",
        details: [
          {
            path: "urgencyRules.1.maxLeadMinutes",
            message: "must be strictly increasing",
          },
        ],
      }),
    );
    renderWithIntl(<PricingAdmin />);
    const slot = await screen.findByLabelText("Gap between start times (minutes)");
    await user.clear(slot);
    await user.type(slot, "60");
    await user.click(screen.getByRole("button", { name: "Save new version" }));
    expect(await screen.findByTestId("config-issues")).toHaveTextContent(
      "urgencyRules.1.maxLeadMinutes: must be strictly increasing",
    );
  });

  it("shows the refund policy percentages and rupee threshold in human units", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PricingAdmin />);
    await screen.findByLabelText("GST rate (%)");
    await user.click(screen.getByRole("tab", { name: "Refund policy" }));
    expect(
      await screen.findByLabelText("Refund before a pandit is assigned (%)"),
    ).toHaveValue("100");
    expect(screen.getByLabelText("Refunds above this need approval (₹)")).toHaveValue(
      "5000",
    );
    expect(screen.getByLabelText("Free cancellation until (hours before)")).toHaveValue(
      "24",
    );
    expect(
      screen.getByLabelText("Refund after the pandit is on the way (%)"),
    ).toHaveValue("25");
  });

  it("creates a city band: the body has no `active` and the multiplier is x1 to x3", async () => {
    const user = userEvent.setup();
    api.pricing.cityBands.create.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "City bands" }));
    await user.click(await screen.findByRole("button", { name: "Add a city band" }));
    await user.type(screen.getByRole("textbox", { name: /^Match/ }), "2210");
    const mult = screen.getByLabelText("Price multiplier");
    await user.clear(mult);
    await user.type(mult, "0.8");
    expect(screen.getByText("Enter a number from 1 to 3.")).toBeInTheDocument();
    await user.clear(mult);
    await user.type(mult, "3.5");
    expect(screen.getByText("Enter a number from 1 to 3.")).toBeInTheDocument();
    await user.clear(mult);
    await user.type(mult, "1.25");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.cityBands.create).toHaveBeenCalledWith({
        matchType: "pincode_prefix",
        matchValue: "2210",
        band: "A",
        multiplierBps: 12500,
      }),
    );
  });

  it("creates the default band: match type `default`, value `*`", async () => {
    const user = userEvent.setup();
    api.pricing.cityBands.create.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "City bands" }));
    await user.click(await screen.findByRole("button", { name: "Add a city band" }));
    await user.selectOptions(screen.getByLabelText("Match by"), "default");
    expect(screen.getByLabelText(/^Match$/)).toHaveValue("*");
    expect(screen.getByLabelText(/^Match$/)).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.cityBands.create).toHaveBeenCalledWith({
        matchType: "default",
        matchValue: "*",
        band: "A",
        multiplierBps: 10000,
      }),
    );
  });

  it("shows a default band as 'Default (any other place)' and edits only band, multiplier and active", async () => {
    const user = userEvent.setup();
    api.pricing.cityBands.list.mockResolvedValue([
      {
        id: "cb1",
        matchType: "default",
        matchValue: "*",
        band: "B",
        multiplierBps: 10000,
        active: true,
      },
    ]);
    api.pricing.cityBands.update.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "City bands" }));
    expect(await screen.findByText("Default (any other place)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Match by")).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Band"), "C");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.cityBands.update).toHaveBeenCalledWith("cb1", {
        band: "C",
        multiplierBps: 10000,
        active: false,
      }),
    );
  });

  it("shows CITY_BAND_EXISTS when an active band already uses the match", async () => {
    const user = userEvent.setup();
    api.pricing.cityBands.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "CITY_BAND_EXISTS", message: "x" }),
    );
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "City bands" }));
    await user.click(await screen.findByRole("button", { name: "Add a city band" }));
    await user.selectOptions(screen.getByLabelText("Match by"), "city");
    await user.type(screen.getByRole("textbox", { name: /^Match/ }), "Pune");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(/An active city band already uses this match/),
    ).toBeInTheDocument();
  });

  it("creates a festival surge for every puja: both ids null, no `active`", async () => {
    const user = userEvent.setup();
    api.pricing.festivalSurges.create.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "Festival surges" }));
    await user.click(await screen.findByRole("button", { name: "Add a surge" }));
    await user.type(screen.getByLabelText(/^Name/), "Diwali");
    const mult = screen.getByLabelText("Price multiplier");
    await user.clear(mult);
    await user.type(mult, "1.5");
    await user.type(screen.getByLabelText(/Starts on/), "2026-11-08");
    await user.type(screen.getByLabelText(/Ends on/), "2026-11-12");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.festivalSurges.create).toHaveBeenCalledWith({
        name: "Diwali",
        startsOn: "2026-11-08",
        endsOn: "2026-11-12",
        multiplierBps: 15000,
        pujaTypeId: null,
        categoryId: null,
      }),
    );
  });

  it("a surge covers one puja or one category, never both", async () => {
    const user = userEvent.setup();
    const pujaId = "11111111-2222-4333-8444-555555555555";
    api.pricing.festivalSurges.create.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "Festival surges" }));
    await user.click(await screen.findByRole("button", { name: "Add a surge" }));
    await user.type(screen.getByLabelText(/^Name/), "Ganesh Chaturthi");
    await user.type(screen.getByLabelText(/Starts on/), "2026-09-14");
    await user.type(screen.getByLabelText(/Ends on/), "2026-09-14");
    await user.selectOptions(screen.getByLabelText("Applies to"), "puja");
    // One id field at a time: choosing a puja hides the category field.
    expect(screen.queryByLabelText(/^Category ID/)).toBeNull();
    await user.type(screen.getByLabelText(/^Puja ID/), "not-an-id");
    expect(screen.getByText(/Enter the ID exactly/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Puja ID/));
    await user.type(screen.getByLabelText(/^Puja ID/), pujaId);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.festivalSurges.create).toHaveBeenCalledWith(
        expect.objectContaining({ pujaTypeId: pujaId, categoryId: null }),
      ),
    );
  });

  it("switching an existing surge from puja to category clears the puja id (PATCH)", async () => {
    const user = userEvent.setup();
    const pujaId = "11111111-2222-4333-8444-555555555555";
    const catId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    api.pricing.festivalSurges.list.mockResolvedValue([
      {
        id: "s1",
        name: "Diwali",
        startsOn: "2026-11-08",
        endsOn: "2026-11-12",
        multiplierBps: 15000,
        pujaTypeId: pujaId,
        categoryId: null,
        active: true,
      },
    ]);
    api.pricing.festivalSurges.update.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "Festival surges" }));
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.selectOptions(screen.getByLabelText("Applies to"), "category");
    await user.type(screen.getByLabelText(/^Category ID/), catId);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.festivalSurges.update).toHaveBeenCalledWith("s1", {
        name: "Diwali",
        startsOn: "2026-11-08",
        endsOn: "2026-11-12",
        multiplierBps: 15000,
        pujaTypeId: null,
        categoryId: catId,
        active: true,
      }),
    );
  });

  it("creates a Shubh Muhurat from IST wall-clock with the default +6% premium", async () => {
    const user = userEvent.setup();
    api.pricing.shubhMuhurats.create.mockResolvedValue({});
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "Shubh Muhurat" }));
    await user.click(await screen.findByRole("button", { name: "Add a Shubh Muhurat" }));
    await user.selectOptions(await screen.findByLabelText(/^Puja/), "p1");
    await user.type(screen.getByLabelText(/^Muhurat name(?! in)/), "Abhijit Muhurat");
    await user.type(screen.getByLabelText(/^Date/), "2026-12-20");
    await user.type(screen.getByLabelText(/^From/), "11:40");
    await user.type(screen.getByLabelText(/^Until/), "12:30");
    expect(screen.getByLabelText(/Price increase/)).toHaveValue("6");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.pricing.shubhMuhurats.create).toHaveBeenCalledWith({
        pujaTypeId: "p1",
        nameEn: "Abhijit Muhurat",
        nameHi: null,
        startsAt: "2026-12-20T11:40:00+05:30",
        endsAt: "2026-12-20T12:30:00+05:30",
        premiumBps: 600,
      }),
    );
  });

  it("refuses a muhurat whose end is before its start", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PricingAdmin />);
    await user.click(await screen.findByRole("tab", { name: "Shubh Muhurat" }));
    await user.click(await screen.findByRole("button", { name: "Add a Shubh Muhurat" }));
    await user.type(screen.getByLabelText(/^Date/), "2026-12-20");
    await user.type(screen.getByLabelText(/^From/), "12:30");
    await user.type(screen.getByLabelText(/^Until/), "11:40");
    expect(await screen.findByText(/within 24 hours/)).toBeVisible();
    expect(api.pricing.shubhMuhurats.create).not.toHaveBeenCalled();
  });
});
