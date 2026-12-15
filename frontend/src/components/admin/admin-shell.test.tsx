import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  pathname: "/admin",
  session: { roles: [] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => h.pathname,
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { AdminShell } from "./admin-shell";

const labels = () => screen.getAllByRole("link").map((a) => a.textContent?.trim());

beforeEach(() => {
  h.pathname = "/admin";
});

describe("AdminShell sidebar", () => {
  it("shows every section to an admin, including Staff and access", () => {
    h.session = {
      roles: ["admin"],
      permissions: [
        "pandits.view",
        "pandits.documents",
        "pandits.review",
        "pandits.approve",
        "pandits.manage",
        "training.manage",
        "policies.manage",
        "users.view",
        "hiring.view",
        "hiring.documents",
        "hiring.review",
        "hiring.accounts",
      ],
    };
    renderWithIntl(<AdminShell>page</AdminShell>);
    expect(labels()).toEqual([
      "Dashboard",
      "Hiring",
      "Pandits",
      "Training content",
      "Policies",
      "Users",
      "Staff and access",
      "Platform links",
    ]);
  });

  it("shows staff only the sections their features allow", () => {
    h.session = { roles: ["staff"], permissions: ["pandits.view", "users.view"] };
    renderWithIntl(<AdminShell>page</AdminShell>);
    expect(labels()).toEqual(["Dashboard", "Pandits", "Users", "Platform links"]);
    expect(
      screen.queryByRole("link", { name: "Staff and access" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Training content" }),
    ).not.toBeInTheDocument();
  });

  it("shows Hiring to staff who hold hiring.view, separately from Pandits", () => {
    h.session = { roles: ["staff"], permissions: ["hiring.view"] };
    renderWithIntl(<AdminShell>page</AdminShell>);
    expect(labels()).toEqual(["Dashboard", "Hiring", "Platform links"]);
  });

  it("marks the current section", () => {
    h.pathname = "/admin/pandits/abc";
    h.session = { roles: ["staff"], permissions: ["pandits.view"] };
    renderWithIntl(<AdminShell>page</AdminShell>);
    expect(screen.getByRole("link", { name: "Pandits" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("renders the page content", () => {
    h.session = { roles: ["staff"], permissions: ["users.view"] };
    renderWithIntl(<AdminShell>hello page</AdminShell>);
    expect(screen.getByText("hello page")).toBeInTheDocument();
  });
});
