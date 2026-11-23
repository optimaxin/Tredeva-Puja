import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  session: { roles: [] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { RequireAccess } from "./require-access";

const Secret = vi.fn(() => <p>secret page</p>);

beforeEach(() => {
  Secret.mockClear();
  h.session = { roles: ["staff"], permissions: [] };
});

describe("RequireAccess", () => {
  it("renders the page when the feature is held", () => {
    h.session = { roles: ["staff"], permissions: ["training.manage"] };
    renderWithIntl(
      <RequireAccess permission="training.manage">
        <Secret />
      </RequireAccess>,
    );
    expect(screen.getByText("secret page")).toBeInTheDocument();
  });

  it("shows a no-access state, never mounting the page (so nothing is fetched)", () => {
    renderWithIntl(
      <RequireAccess permission="training.manage">
        <Secret />
      </RequireAccess>,
    );
    expect(Secret).not.toHaveBeenCalled();
    expect(screen.getByTestId("no-access")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "You don’t have access to this section" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Needs: Manage training content")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the dashboard" })).toHaveAttribute(
      "href",
      "/admin",
    );
  });

  it("needs every listed feature", () => {
    h.session = { roles: ["staff"], permissions: ["pandits.view"] };
    renderWithIntl(
      <RequireAccess permission={["pandits.view", "pandits.documents"]}>
        <Secret />
      </RequireAccess>,
    );
    expect(screen.getByTestId("no-access")).toBeInTheDocument();
  });

  it("adminOnly: admins pass, staff do not (whatever they hold)", () => {
    h.session = { roles: ["admin"], permissions: [] };
    const { unmount } = renderWithIntl(
      <RequireAccess adminOnly>
        <Secret />
      </RequireAccess>,
    );
    expect(screen.getByText("secret page")).toBeInTheDocument();
    unmount();

    h.session = {
      roles: ["staff"],
      permissions: ["pandits.view", "users.view", "training.manage"],
    };
    renderWithIntl(
      <RequireAccess adminOnly>
        <Secret />
      </RequireAccess>,
    );
    expect(screen.getByText("Only admins can open this section.")).toBeInTheDocument();
  });

  it("speaks Hindi", () => {
    renderWithIntl(
      <RequireAccess permission="users.view">
        <Secret />
      </RequireAccess>,
      { locale: "hi" },
    );
    expect(
      screen.getByRole("heading", { name: "इस हिस्से तक आपकी पहुँच नहीं है" }),
    ).toBeInTheDocument();
  });
});
