import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  session: { roles: [] as string[], permissions: [] as Permission[] },
  counts: vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));
vi.mock("@/lib/api/admin-pandits", () => ({ adminPanditsApi: { counts: h.counts } }));

import { AdminOverview } from "./admin-overview";

beforeEach(() => {
  h.counts.mockReset();
  h.counts.mockResolvedValue({
    pending: 1,
    documents_submitted: 5,
    interview_scheduled: 0,
    trial_puja: 0,
    approved: 2,
    rejected: 0,
    suspended: 0,
    deactivated: 0,
  });
});

describe("AdminOverview", () => {
  it("shows the onboarding counts to anyone who may see pandits", async () => {
    h.session = { roles: ["staff"], permissions: ["pandits.view"] };
    renderWithIntl(<AdminOverview />);
    expect(await screen.findByText("5")).toBeInTheDocument();
    expect(h.counts).toHaveBeenCalled();
  });

  it("never asks for counts, and lists their sections, when pandits are not theirs to see", async () => {
    h.session = { roles: ["staff"], permissions: ["training.manage", "users.view"] };
    renderWithIntl(<AdminOverview />);
    expect(await screen.findByRole("link", { name: "Training content" })).toHaveAttribute(
      "href",
      "/admin/training",
    );
    expect(screen.getByRole("link", { name: "Users" })).toBeInTheDocument();
    expect(h.counts).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Staff and access" }),
    ).not.toBeInTheDocument();
  });

  it("says plainly when nothing is turned on", () => {
    h.session = { roles: ["staff"], permissions: [] };
    renderWithIntl(<AdminOverview />);
    expect(
      screen.getByText(/No sections are turned on for your account yet/),
    ).toBeInTheDocument();
  });
});
