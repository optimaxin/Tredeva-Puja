import { describe, expect, it } from "vitest";
import type { TrainingOverview } from "@/lib/api/pandit";
import { awaitingApproval, buildOnboardingItems, ONBOARDING_KEYS } from "./onboarding";

const bank = {
  accountHolder: "Ravi",
  bankName: null,
  ifsc: "SBIN0001234",
  last4: "1234",
  status: "unverified" as const,
  statusNote: null,
  updatedAt: "2026-11-23T05:00:00Z",
};

const trainingModule = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  slug: "m1",
  title: "Basics",
  description: null,
  videoUrl: "https://v",
  required: true,
  position: 1,
  videoCompleted: true,
  quiz: {
    questionCount: 3,
    passPercent: 70,
    attempts: 1,
    passed: true,
    bestScorePercent: 90,
  },
  ...over,
});

const policy = (acked: boolean, required = true) => ({
  id: "p1",
  kind: "pandit_agreement" as const,
  version: 1,
  title: "Agreement",
  bodyMarkdown: "x",
  required,
  acknowledgedAt: acked ? "2026-11-23T05:00:00Z" : null,
});

const training = (modules: unknown[], policies: unknown[]): TrainingOverview =>
  ({ modules, policies, prerequisitesMet: false }) as TrainingOverview;

const done = (items: ReturnType<typeof buildOnboardingItems>, key: string) =>
  items.find((i) => i.key === key)?.done;

describe("onboarding checklist", () => {
  it("lists the six items in order", () => {
    const items = buildOnboardingItems({
      mustChangePassword: true,
      app: { status: "trial_puja", bank: null },
      training: null,
      availability: null,
    });
    expect(items.map((i) => i.key)).toEqual([...ONBOARDING_KEYS]);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it("sends the password item to the change-password page until it is done", () => {
    const todo = buildOnboardingItems({
      mustChangePassword: true,
      app: { status: "trial_puja", bank: null },
      training: null,
      availability: null,
    });
    expect(todo[0]).toMatchObject({
      key: "password",
      done: false,
      href: "/pandit/change-password",
    });
    const finished = buildOnboardingItems({
      mustChangePassword: false,
      app: { status: "trial_puja", bank: null },
      training: null,
      availability: null,
    });
    expect(finished[0]).toMatchObject({ done: true, href: null });
  });

  it("counts required training modules and policies", () => {
    const items = buildOnboardingItems({
      mustChangePassword: false,
      app: { status: "trial_puja", bank },
      training: training(
        [
          trainingModule(),
          trainingModule({ id: "m2", quiz: { passed: false } }),
          trainingModule({ id: "m3", required: false, videoCompleted: false }),
        ],
        [policy(true), policy(false), policy(false, false)],
      ),
      availability: { weekly: [{ weekday: 1, start: "06:00", end: "12:00" }] },
    });
    expect(done(items, "bank")).toBe(true);
    expect(done(items, "training")).toBe(false);
    expect(items.find((i) => i.key === "training")?.detail).toEqual({
      done: 1,
      total: 2,
    });
    expect(items.find((i) => i.key === "policies")?.detail).toEqual({
      done: 1,
      total: 2,
    });
    expect(done(items, "schedule")).toBe(true);
  });

  it("treats a video-only module (no quiz) as done once watched", () => {
    const items = buildOnboardingItems({
      mustChangePassword: false,
      app: { status: "trial_puja", bank },
      training: training([trainingModule({ quiz: null })], []),
      availability: null,
    });
    expect(done(items, "training")).toBe(true);
    expect(done(items, "schedule")).toBe(false);
  });

  it("only the admin can finish the last item, and waiting is detected", () => {
    const base = {
      mustChangePassword: false,
      app: { status: "trial_puja" as const, bank },
      training: training([trainingModule()], [policy(true)]),
      availability: { weekly: [{ weekday: 1, start: "06:00", end: "12:00" }] },
    };
    const waiting = buildOnboardingItems(base);
    expect(awaitingApproval(waiting)).toBe(true);
    expect(done(waiting, "approval")).toBe(false);
    const approved = buildOnboardingItems({ ...base, app: { status: "approved", bank } });
    expect(done(approved, "approval")).toBe(true);
    expect(awaitingApproval(approved)).toBe(false);
    expect(
      awaitingApproval(
        buildOnboardingItems({ ...base, app: { status: "trial_puja", bank: null } }),
      ),
    ).toBe(false);
  });
});
