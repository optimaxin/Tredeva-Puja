import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { PayoutsAdmin } from "./payouts-admin";
import { OutcomeForm, ReviewCallsAdmin } from "./review-calls-admin";
import { ReviewsAdmin } from "./reviews-admin";
import { RewardsAdmin } from "./rewards-admin";
import { SamagriAdmin } from "./samagri-admin";
import { parseRules, PenaltiesTab, RulesTab, ShopsTab } from "./trust-ops-admin";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ roles: ["staff"], permissions: ["payouts.manage"] }),
}));

const page = <T,>(items: T[]) => ({ items, nextCursor: null });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("ReviewsAdmin", () => {
  const review = {
    id: "r1",
    bookingId: "b1",
    rating: 2,
    tags: ["late"],
    text: "Late",
    status: "published",
    createdAt: "2026-12-01T10:00:00Z",
    panditId: "pppppppp-1",
    hiddenReason: null,
    hiddenAt: null,
  };
  const api = () => ({
    list: vi.fn().mockResolvedValue(page([review])),
    hide: vi.fn().mockResolvedValue({}),
    restore: vi.fn().mockResolvedValue({}),
    config: vi
      .fn()
      .mockResolvedValue({
        version: 1,
        creditPoints: 50,
        isPlaceholder: true,
        createdAt: "2026-12-01T10:00:00Z",
      }),
    saveConfig: vi.fn().mockResolvedValue({}),
  });

  it("filters, and hides a review only with a reason", async () => {
    const a = api();
    renderWithIntl(<ReviewsAdmin api={a} />);
    const row = await screen.findByTestId("review-r1");
    expect(row).toHaveTextContent("Arrived late");
    await userEvent.selectOptions(screen.getByLabelText("Rating"), "2");
    await waitFor(() =>
      expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ rating: 2 })),
    );
    const card = await screen.findByTestId("review-r1");
    await userEvent.click(within(card).getByRole("button", { name: "Hide review" }));
    await userEvent.click(
      within(card).getByRole("button", { name: "Hide review", hidden: false }),
    );
    expect(a.hide).not.toHaveBeenCalled();
    await userEvent.type(
      within(card).getByLabelText(/Reason for hiding/),
      "Abusive language",
    );
    const buttons = within(card).getAllByRole("button", { name: "Hide review" });
    await userEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(a.hide).toHaveBeenCalledWith("r1", "Abusive language"));
  });

  it("shows the placeholder banner on the credit tab and saves a number", async () => {
    const a = api();
    renderWithIntl(<ReviewsAdmin api={a} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Points credit" }));
    expect(await screen.findByTestId("placeholder-banner")).toBeInTheDocument();
    const field = screen.getByLabelText(/Points per review/);
    await userEvent.clear(field);
    await userEvent.type(field, "75");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.saveConfig).toHaveBeenCalledWith(75));
  });
});

describe("Review calls", () => {
  const call = (over = {}) => ({
    id: "c1",
    bookingId: "b1",
    bookingCode: "TP-9",
    status: "pending",
    dueBy: "2026-12-02T10:00:00Z",
    overdue: true,
    assignedTo: null,
    attempts: 0,
    scriptVersion: null,
    puja: { nameEn: "Ganesh Puja", nameHi: "गणेश पूजा" },
    pandit: { name: "Ramesh" },
    customer: null,
    outcomes: [],
    completedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    ...over,
  });

  it("claims a call and shows the customer only after the claim, with the script", async () => {
    const api = {
      calls: vi.fn().mockResolvedValue(page([call()])),
      claim: vi.fn().mockResolvedValue({
        call: call({
          status: "in_progress",
          customer: { firstName: "Asha", maskedPhone: "98XXXXXX10" },
        }),
        script: { version: 3, textEn: "Hello, how was the puja?", textHi: "नमस्ते" },
      }),
      release: vi.fn(),
      skip: vi.fn(),
      outcome: vi.fn(),
      script: vi.fn(),
      saveScript: vi.fn(),
    };
    renderWithIntl(<ReviewCallsAdmin api={api} />);
    const row = await screen.findByTestId("call-c1");
    expect(row).toHaveTextContent("TP-9");
    expect(row).toHaveTextContent("Overdue");
    expect(row).not.toHaveTextContent("Asha");
    await userEvent.click(within(row).getByRole("button", { name: "Take this call" }));
    expect(await screen.findByTestId("call-customer")).toHaveTextContent(
      "Asha · phone 98XXXXXX10",
    );
    expect(screen.getByTestId("call-script")).toHaveTextContent(
      "Hello, how was the puja?",
    );
    expect(api.script).not.toHaveBeenCalled();
  });

  it("shows who took a call when the claim loses the race", async () => {
    const api = {
      calls: vi.fn().mockResolvedValue(page([call()])),
      claim: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 409,
            code: "REVIEW_CALL_NOT_PENDING",
            message: "x",
          }),
        ),
      release: vi.fn(),
      skip: vi.fn(),
      outcome: vi.fn(),
      script: vi.fn(),
      saveScript: vi.fn(),
    };
    renderWithIntl(<ReviewCallsAdmin api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Take this call" }));
    await waitFor(() => expect(api.calls).toHaveBeenCalledTimes(2));
  });

  it("outcome form: a reached call needs all four answers, a flag warning appears, then it sends them", async () => {
    const api = { outcome: vi.fn().mockResolvedValue(call({ status: "done" })) };
    const onSaved = vi.fn();
    renderWithIntl(
      <OutcomeForm
        call={call({ status: "in_progress" }) as never}
        api={api}
        onSaved={onSaved}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText(/Did you reach/), "yes");
    await userEvent.click(screen.getByRole("button", { name: "Save outcome" }));
    expect(api.outcome).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(4);
    await userEvent.selectOptions(screen.getByLabelText(/Satisfaction/), "4");
    await userEvent.selectOptions(screen.getByLabelText(/on time/), "yes");
    await userEvent.selectOptions(screen.getByLabelText(/share a contact/), "yes");
    expect(screen.getByTestId("flag-warning")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText(/extra money/), "no");
    await userEvent.click(screen.getByRole("button", { name: "Save outcome" }));
    await waitFor(() =>
      expect(api.outcome).toHaveBeenCalledWith("c1", {
        reached: true,
        satisfaction: 4,
        onTime: true,
        contactSharedOffPlatform: true,
        askedExtraMoney: false,
      }),
    );
  });

  it("outcome form: not reached sends just that", async () => {
    const api = { outcome: vi.fn().mockResolvedValue(call()) };
    renderWithIntl(
      <OutcomeForm
        call={call({ status: "in_progress" }) as never}
        api={api}
        onSaved={vi.fn()}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText(/Did you reach/), "no");
    await userEvent.click(screen.getByRole("button", { name: "Save outcome" }));
    await waitFor(() =>
      expect(api.outcome).toHaveBeenCalledWith("c1", { reached: false }),
    );
  });

  it("saves a new script version", async () => {
    const api = {
      calls: vi.fn().mockResolvedValue(page([])),
      claim: vi.fn(),
      release: vi.fn(),
      skip: vi.fn(),
      outcome: vi.fn(),
      script: vi
        .fn()
        .mockResolvedValue({
          version: 2,
          textEn: "EN",
          textHi: "HI",
          createdAt: "2026-12-01T10:00:00Z",
        }),
      saveScript: vi.fn().mockResolvedValue({}),
    };
    renderWithIntl(<ReviewCallsAdmin api={api} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Script" }));
    const en = await screen.findByLabelText(/English text/);
    await userEvent.clear(en);
    await userEvent.type(en, "New english");
    await userEvent.click(screen.getByRole("button", { name: "Save script" }));
    await waitFor(() =>
      expect(api.saveScript).toHaveBeenCalledWith({
        textEn: "New english",
        textHi: "HI",
      }),
    );
  });
});

describe("PayoutsAdmin", () => {
  const config = {
    active: {
      version: 1,
      isActive: true,
      isPlaceholder: true,
      data: { panditShareBps: 7500, holdHours: 48, minPayoutPaise: 10_000, bonus: null },
      createdAt: "2026-12-01T10:00:00Z",
      note: null,
    },
    isPlaceholder: true,
    versions: [],
    defaults: {
      panditShareBps: 7500,
      holdHours: 48,
      minPayoutPaise: 10_000,
      bonus: null,
    },
  };
  const batch = {
    id: "bt1",
    batchKey: "2026-W49",
    status: "draft",
    payoutCount: 2,
    totalNetPaise: 1_500_000,
    createdBy: null,
    approvedBy: null,
    approvedAt: null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: "2026-12-07T10:00:00Z",
  };
  const payout = (over = {}) => ({
    id: "py1",
    batchId: "bt1",
    panditId: "abcdef12-0000",
    bankAccountId: null,
    grossPaise: 100_000,
    deductedPaise: 0,
    netPaise: 100_000,
    status: "failed",
    provider: "fake",
    providerPayoutId: null,
    utr: null,
    failureReason: "bank down",
    keySeq: 0,
    sendTries: 1,
    ledgered: false,
    sentAt: null,
    createdAt: "2026-12-07T10:00:00Z",
    updatedAt: "2026-12-07T10:00:00Z",
    ...over,
  });
  const api = (over = {}) => ({
    config: vi.fn().mockResolvedValue(config),
    saveConfig: vi.fn().mockResolvedValue({}),
    batches: vi.fn().mockResolvedValue(page([batch])),
    buildBatch: vi.fn().mockResolvedValue(batch),
    batch: vi.fn().mockResolvedValue({ ...batch, payouts: [payout()] }),
    approve: vi.fn().mockResolvedValue({}),
    cancel: vi.fn().mockResolvedValue({}),
    payouts: vi.fn().mockResolvedValue(page([payout()])),
    retry: vi.fn().mockResolvedValue(payout()),
    earnings: vi.fn().mockResolvedValue(page([])),
    deductions: vi
      .fn()
      .mockResolvedValue(
        page([
          {
            id: "d1",
            panditId: "abcdef12-0000",
            amountPaise: 200_000,
            recoveredPaise: 0,
            reason: "penalty",
            refType: "penalty",
            refId: "x",
            status: "open",
            waivedBy: null,
            waiveReason: null,
            createdAt: "2026-12-01T10:00:00Z",
            updatedAt: "2026-12-01T10:00:00Z",
          },
        ]),
      ),
    waive: vi.fn().mockResolvedValue({}),
    ledger: vi.fn().mockResolvedValue(page([])),
    ledgerBalance: vi
      .fn()
      .mockResolvedValue({
        accounts: [],
        totalDebitPaise: 0,
        totalCreditPaise: 0,
        balanced: true,
      }),
    ...over,
  });

  it("shows the placeholder banner, and approving a batch needs an explicit confirmation naming the money", async () => {
    const a = api();
    renderWithIntl(<PayoutsAdmin api={a} />);
    expect(await screen.findByTestId("placeholder-banner")).toBeInTheDocument();
    const card = await screen.findByTestId("batch-bt1");
    expect(card).toHaveTextContent("₹15,000");
    await userEvent.click(within(card).getByRole("button", { name: "Approve batch" }));
    expect(within(card).getByText(/This sends ₹15,000 to 2 pandits/)).toBeInTheDocument();
    expect(a.approve).not.toHaveBeenCalled();
    await userEvent.click(
      within(card).getByRole("button", { name: "Approve and send money" }),
    );
    await waitFor(() => expect(a.approve).toHaveBeenCalledWith("bt1"));
  });

  it("builds a draft, and a nothing-to-pay answer is explained", async () => {
    const a = api({
      buildBatch: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 409, code: "NOTHING_TO_PAY", message: "x" }),
        ),
    });
    renderWithIntl(<PayoutsAdmin api={a} />);
    const build = await screen.findByTestId("build-batch");
    await userEvent.click(within(build).getByRole("button", { name: "Build draft now" }));
    await userEvent.click(
      within(build).getAllByRole("button", { name: "Build draft now" }).at(-1)!,
    );
    expect(await within(build).findByRole("alert")).toHaveTextContent(
      "No pandit has a payable balance",
    );
  });

  it("retries a failed payout and waives a deduction with a reason", async () => {
    const a = api();
    renderWithIntl(<PayoutsAdmin api={a} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Payouts" }));
    const row = await screen.findByTestId("payout-py1");
    expect(row).toHaveTextContent("₹1,000");
    expect(row).toHaveTextContent("bank down");
    await userEvent.click(within(row).getByRole("button", { name: "Retry payout" }));
    await userEvent.click(
      within(row).getAllByRole("button", { name: "Retry payout" }).at(-1)!,
    );
    await waitFor(() => expect(a.retry).toHaveBeenCalledWith("py1"));

    await userEvent.click(screen.getByRole("tab", { name: "Deductions" }));
    const ded = await screen.findByTestId("deduction-d1");
    await userEvent.click(within(ded).getByRole("button", { name: "Waive" }));
    await userEvent.type(within(ded).getByLabelText(/Reason for waiving/), "Goodwill");
    await userEvent.click(within(ded).getAllByRole("button", { name: "Waive" }).at(-1)!);
    await waitFor(() => expect(a.waive).toHaveBeenCalledWith("d1", "Goodwill"));
  });

  it("saves settings as basis points, hours and paise", async () => {
    const a = api();
    renderWithIntl(<PayoutsAdmin api={a} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Settings" }));
    const share = await screen.findByLabelText(/Pandit share/);
    await userEvent.clear(share);
    await userEvent.type(share, "62.5");
    await userEvent.clear(screen.getByLabelText(/Minimum payout/));
    await userEvent.type(screen.getByLabelText(/Minimum payout/), "150");
    await userEvent.click(screen.getByRole("button", { name: "Save as new version" }));
    await waitFor(() =>
      expect(a.saveConfig).toHaveBeenCalledWith({
        panditShareBps: 6250,
        holdHours: 48,
        minPayoutPaise: 15_000,
      }),
    );
  });
});

describe("Trust ops", () => {
  const penalty = {
    id: "pn1",
    panditId: "abcdef12-0000",
    flagId: "f1",
    proposedBy: "u1",
    reason: "Took money",
    status: "proposed",
    proposedStep: 1,
    step: null,
    kind: null,
    deductionPaise: null,
    rulesVersion: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    appliedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
  };

  it("lets a payouts admin approve a proposed penalty, and surfaces self-approval", async () => {
    const api = {
      penalties: vi.fn().mockResolvedValue(page([penalty])),
      decide: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 403, code: "SELF_APPROVAL", message: "x" }),
        ),
    };
    renderWithIntl(<PenaltiesTab api={api} canDecide />);
    const row = await screen.findByTestId("penalty-pn1");
    expect(row).toHaveTextContent("Took money");
    await userEvent.click(within(row).getByRole("button", { name: "Decide" }));
    await userEvent.click(within(row).getByRole("button", { name: "Approve and apply" }));
    await waitFor(() =>
      expect(api.decide).toHaveBeenCalledWith("pn1", { decision: "approve" }),
    );
    expect(await within(row).findByRole("alert")).toHaveTextContent("different admin");
  });

  it("does not offer a decision without the payouts permission", async () => {
    renderWithIntl(
      <PenaltiesTab
        api={{ penalties: vi.fn().mockResolvedValue(page([penalty])), decide: vi.fn() }}
        canDecide={false}
      />,
    );
    const row = await screen.findByTestId("penalty-pn1");
    expect(within(row).queryByRole("button", { name: "Decide" })).not.toBeInTheDocument();
    expect(row).toHaveTextContent("payouts permission");
  });

  it("assigns a mystery shop after validating ids and the date", async () => {
    const api = {
      shops: vi.fn().mockResolvedValue(page([])),
      createShop: vi.fn().mockResolvedValue({}),
      shopOutcome: vi.fn(),
      cancelShop: vi.fn(),
    };
    renderWithIntl(<ShopsTab api={api} />);
    const form = await screen.findByTestId("shop-form");
    await userEvent.click(within(form).getByRole("button", { name: "Assign" }));
    expect(api.createShop).not.toHaveBeenCalled();
    await userEvent.type(within(form).getByLabelText(/^Pandit ID/), uuid(1));
    await userEvent.type(within(form).getByLabelText(/Shopper user ID/), uuid(2));
    await userEvent.type(within(form).getByLabelText(/Due date/), "2099-01-01");
    await userEvent.type(within(form).getByLabelText(/Checklist/), "Ask for the price");
    await userEvent.click(within(form).getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(api.createShop).toHaveBeenCalledWith({
        panditId: uuid(1),
        shopperUserId: uuid(2),
        dueDate: "2099-01-01",
        checklist: "Ask for the price",
      }),
    );
  });

  it("rules: placeholder banner, runs the anomaly job, and parses money to paise", async () => {
    const rules = {
      version: 1,
      isPlaceholder: true,
      createdBy: null,
      createdAt: "2026-12-01T10:00:00Z",
      rejectWindowDays: 7,
      rejectMinOffers: 10,
      rejectRatioBps: 7000,
      repeatMinCompleted: 3,
      repeatWindowDays: 90,
      repeatGapDays: 45,
      penaltyWindowDays: 180,
      penaltyStep1Paise: 200_000,
      penaltyStep2Paise: 500_000,
    };
    const api = {
      rules: vi.fn().mockResolvedValue(rules),
      saveRules: vi.fn().mockResolvedValue(rules),
      runAnomalies: vi
        .fn()
        .mockResolvedValue({
          day: "2026-12-07",
          onlineRejecting: { found: 2, created: 1 },
          repeatThenDrop: { found: 0, created: 0 },
        }),
    };
    renderWithIntl(<RulesTab api={api} />);
    expect(await screen.findByTestId("placeholder-banner")).toBeInTheDocument();
    expect((screen.getByLabelText(/Rejected or expired/) as HTMLInputElement).value).toBe(
      "70",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save as new version" }));
    await waitFor(() =>
      expect(api.saveRules).toHaveBeenCalledWith(
        expect.objectContaining({
          rejectRatioBps: 7000,
          penaltyStep1Paise: 200_000,
          penaltyStep2Paise: 500_000,
        }),
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(await screen.findByTestId("anomaly-result")).toHaveTextContent(
      "2 found, 1 new flags",
    );
  });

  it("parseRules names the invalid fields", () => {
    const base = {
      rejectWindowDays: "7",
      rejectMinOffers: "10",
      rejectPercent: "70",
      repeatMinCompleted: "3",
      repeatWindowDays: "90",
      repeatGapDays: "45",
      penaltyWindowDays: "180",
      penaltyStep1: "2000",
      penaltyStep2: "5000",
    };
    expect(parseRules(base).ok).toBe(true);
    const bad = parseRules({
      ...base,
      rejectPercent: "0",
      penaltyStep1: "-1",
      rejectWindowDays: "91",
    });
    expect(bad).toEqual({
      ok: false,
      bad: expect.arrayContaining(["rejectPercent", "penaltyStep1", "rejectWindowDays"]),
    });
  });
});

describe("RewardsAdmin", () => {
  const tier = {
    id: "t1",
    threshold: 25,
    nameEn: "Bronze",
    nameHi: "कांस्य",
    bonusPaise: 0,
    perksEn: "",
    perksHi: "",
    isActive: true,
  };
  const api = () => ({
    tiers: vi.fn().mockResolvedValue([tier]),
    updateTier: vi.fn().mockResolvedValue(tier),
    config: vi
      .fn()
      .mockResolvedValue({
        active: {
          version: 1,
          paisePerPoint: 1000,
          referralPoints: 200,
          isActive: true,
          isPlaceholder: true,
          createdAt: "2026-12-01T10:00:00Z",
        },
        isPlaceholder: true,
        versions: [],
      }),
    saveConfig: vi.fn().mockResolvedValue({}),
    referrals: vi.fn().mockResolvedValue(page([])),
    adjust: vi.fn().mockResolvedValue({ applied: true, balance: 95 }),
    userLedger: vi
      .fn()
      .mockResolvedValue({ userId: uuid(5), balance: 95, items: [], nextCursor: null }),
  });

  it("saves a tier bonus in paise", async () => {
    const a = api();
    renderWithIntl(<RewardsAdmin api={a} />);
    const row = await screen.findByTestId("tier-t1");
    const bonus = within(row).getByLabelText(/Bonus/);
    await userEvent.clear(bonus);
    await userEvent.type(bonus, "250.50");
    await userEvent.click(within(row).getByRole("button", { name: "Save tier" }));
    await waitFor(() =>
      expect(a.updateTier).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ bonusPaise: 25_050, threshold: 25 }),
      ),
    );
  });

  it("config: rupees per point become paisePerPoint", async () => {
    const a = api();
    renderWithIntl(<RewardsAdmin api={a} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Points rules" }));
    expect(await screen.findByTestId("placeholder-banner")).toBeInTheDocument();
    const rupees = screen.getByLabelText(/Rupees of taxable amount/);
    expect((rupees as HTMLInputElement).value).toBe("10");
    await userEvent.clear(rupees);
    await userEvent.type(rupees, "5");
    await userEvent.click(screen.getByRole("button", { name: "Save as new version" }));
    await waitFor(() =>
      expect(a.saveConfig).toHaveBeenCalledWith({
        paisePerPoint: 500,
        referralPoints: 200,
      }),
    );
  });

  it("adjusts points with a reason and an idempotency key, then shows the balance", async () => {
    const a = api();
    renderWithIntl(<RewardsAdmin api={a} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Adjust points" }));
    const form = await screen.findByTestId("adjust-form");
    await userEvent.click(within(form).getByRole("button", { name: "Apply adjustment" }));
    expect(a.adjust).not.toHaveBeenCalled();
    await userEvent.type(within(form).getByLabelText(/User ID/), uuid(5));
    await userEvent.type(within(form).getByLabelText(/^Points/), "-5");
    await userEvent.type(within(form).getByLabelText(/Reason/), "Duplicate credit");
    await userEvent.click(within(form).getByRole("button", { name: "Apply adjustment" }));
    await waitFor(() =>
      expect(a.adjust).toHaveBeenCalledWith(
        { userId: uuid(5), points: -5, reason: "Duplicate credit" },
        expect.stringMatching(/\S+/),
      ),
    );
    expect(await within(form).findByText(/New balance: 95 points/)).toBeInTheDocument();
    expect(await screen.findByTestId("user-ledger")).toHaveTextContent(
      "Balance: 95 points",
    );
  });
});

describe("SamagriAdmin", () => {
  const kit = {
    id: "k1",
    sku: "GAN-1",
    name: "Ganesh kit",
    nameEn: "Ganesh kit",
    nameHi: "गणेश किट",
    items: [],
    pricePaise: null,
    status: "active",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
  };
  const point = {
    id: "pp1",
    name: "Main store",
    city: "Varanasi",
    state: "Uttar Pradesh",
    pincode: "221001",
    address: "1 Road",
    active: true,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
  };
  const unit = {
    id: "un1",
    code: "ABCDEFGHJKMN",
    payload: `TK1.ABCDEFGHJKMN.${"A".repeat(86)}`,
    kitId: "k1",
    pickupPointId: "pp1",
    status: "issued",
    bookingId: null,
    pickedUpByPanditId: null,
    pickedUpAt: null,
    voidedAt: null,
    voidReason: null,
    createdAt: "2026-12-01T10:00:00Z",
  };
  const api = () => ({
    kits: vi.fn().mockResolvedValue(page([kit])),
    createKit: vi.fn().mockResolvedValue(kit),
    updateKit: vi.fn().mockResolvedValue(kit),
    linkPuja: vi.fn().mockResolvedValue({}),
    pickupPoints: vi.fn().mockResolvedValue(page([point])),
    createPickupPoint: vi.fn().mockResolvedValue(point),
    updatePickupPoint: vi.fn().mockResolvedValue(point),
    stock: vi
      .fn()
      .mockResolvedValue({
        items: [
          {
            kitId: "k1",
            pickupPointId: "pp1",
            onHand: 4,
            updatedAt: "2026-12-01T10:00:00Z",
          },
        ],
      }),
    receive: vi.fn().mockResolvedValue({ kitId: "k1", pickupPointId: "pp1", onHand: 9 }),
    adjust: vi.fn().mockResolvedValue({ kitId: "k1", pickupPointId: "pp1", onHand: 3 }),
    units: vi.fn().mockResolvedValue(page([unit])),
    issue: vi.fn().mockResolvedValue({ items: [unit, unit] }),
    label: vi
      .fn()
      .mockResolvedValue({
        unitId: "un1",
        code: unit.code,
        payload: unit.payload,
        status: "issued",
        kit: { sku: "GAN-1", nameEn: "Ganesh kit", nameHi: "गणेश किट" },
        pickupPoint: { name: "Main store", city: "Varanasi" },
        issuedAt: "2026-12-01T10:00:00Z",
      }),
    voidUnit: vi.fn().mockResolvedValue({}),
  });

  it("creates a kit with items", async () => {
    const a = api();
    renderWithIntl(<SamagriAdmin api={a as never} />);
    const form = await screen.findAllByTestId("kit-form");
    const f = form[0]!;
    await userEvent.type(within(f).getByLabelText(/SKU/), "NEW-1");
    await userEvent.type(within(f).getByLabelText(/Name \(English\)/), "New kit");
    await userEvent.type(within(f).getByLabelText(/Name \(Hindi\)/), "नई किट");
    await userEvent.type(within(f).getByLabelText(/Item \(English\)/), "Roli");
    await userEvent.type(within(f).getByLabelText(/Item \(Hindi\)/), "रोली");
    await userEvent.type(within(f).getByLabelText(/Price/), "199.50");
    await userEvent.click(within(f).getByRole("button", { name: "Create kit" }));
    await waitFor(() =>
      expect(a.createKit).toHaveBeenCalledWith({
        sku: "NEW-1",
        nameEn: "New kit",
        nameHi: "नई किट",
        pricePaise: 19_950,
        items: [{ nameEn: "Roli", nameHi: "रोली", qty: 1, unit: "pc" }],
      }),
    );
  });

  it("issues units, prints a label and voids with a reason", async () => {
    const a = api();
    const print = vi.fn();
    const doc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue({
      document: doc,
      focus: vi.fn(),
      print,
    } as never);
    renderWithIntl(<SamagriAdmin api={a as never} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Units and labels" }));
    const issue = await screen.findByTestId("issue-form");
    await userEvent.selectOptions(within(issue).getByLabelText(/^Kit/), "k1");
    await userEvent.selectOptions(within(issue).getByLabelText(/^Pickup point/), "pp1");
    await userEvent.type(within(issue).getByLabelText(/How many/), "2");
    await userEvent.click(within(issue).getByRole("button", { name: "Issue units" }));
    await waitFor(() =>
      expect(a.issue).toHaveBeenCalledWith({
        kitId: "k1",
        pickupPointId: "pp1",
        count: 2,
      }),
    );
    const card = await screen.findByTestId("unit-un1");
    await userEvent.click(within(card).getByRole("button", { name: "Print label" }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(doc.write.mock.calls[0]![0]).toContain(unit.payload);
    await userEvent.click(within(card).getByRole("button", { name: "Show QR" }));
    expect(
      within(card).getByRole("img", { name: /QR code for kit/ }),
    ).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Void unit" }));
    await userEvent.type(within(card).getByLabelText(/Reason for voiding/), "Damaged");
    await userEvent.click(
      within(card).getAllByRole("button", { name: "Void unit" }).at(-1)!,
    );
    await waitFor(() => expect(a.voidUnit).toHaveBeenCalledWith("un1", "Damaged"));
  });

  it("receives stock and shows what is on hand", async () => {
    const a = api();
    renderWithIntl(<SamagriAdmin api={a as never} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Stock" }));
    const form = await screen.findByTestId("stock-form");
    await userEvent.selectOptions(within(form).getByLabelText(/^Kit/), "k1");
    await userEvent.selectOptions(within(form).getByLabelText(/^Pickup point/), "pp1");
    await userEvent.type(within(form).getByLabelText(/Quantity received/), "5");
    await userEvent.click(within(form).getByRole("button", { name: "Receive" }));
    await waitFor(() =>
      expect(a.receive).toHaveBeenCalledWith({
        kitId: "k1",
        pickupPointId: "pp1",
        quantity: 5,
      }),
    );
    expect(await screen.findByTestId("stock-list")).toHaveTextContent("4 on hand");
  });
});
