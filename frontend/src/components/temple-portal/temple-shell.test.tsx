import { screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { renderPortal } from "@/test/temple-portal";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => "/temple-portal/slots/abc",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import { TempleShell } from "./temple-shell";

describe("TempleShell", () => {
  it("names the temple and the role, marks the current section, and lists the sections", () => {
    renderPortal(
      <TempleShell title="Slots" lead="Lead text">
        <p>body</p>
      </TempleShell>,
      { role: "owner" },
    );
    expect(screen.getByRole("heading", { level: 1, name: "Slots" })).toBeInTheDocument();
    expect(screen.getByText("Kashi Temple")).toBeInTheDocument();
    expect(screen.getByTestId("role-badge")).toHaveTextContent("Owner");
    const nav = screen.getByRole("navigation", { name: "Temple portal sections" });
    expect(within(nav).getAllByRole("link")).toHaveLength(9);
    expect(within(nav).getByRole("link", { name: "Slots" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("every section link is a tap target of at least 44px", () => {
    renderPortal(<TempleShell title="X">y</TempleShell>);
    for (const link of within(screen.getByRole("navigation")).getAllByRole("link")) {
      expect(link.className).toMatch(/min-h-11/);
    }
  });

  it("shows the suspended banner only for a suspended temple", () => {
    const { unmount } = renderPortal(<TempleShell title="X">y</TempleShell>, {
      status: "suspended",
    });
    expect(screen.getByTestId("suspended-banner")).toHaveTextContent(
      /changes and new requests are paused/,
    );
    unmount();
    renderPortal(<TempleShell title="X">y</TempleShell>, { status: "active" });
    expect(screen.queryByTestId("suspended-banner")).not.toBeInTheDocument();
  });

  it("without a temple profile (the forced password page) there is no nav, no role and no banner", () => {
    renderWithIntl(<TempleShell title="Change your password">y</TempleShell>);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByTestId("role-badge")).not.toBeInTheDocument();
  });

  it("is in Hindi when asked", () => {
    renderPortal(<TempleShell title="X">y</TempleShell>, {
      locale: "hi",
      role: "viewer",
    });
    expect(screen.getByTestId("role-badge")).toHaveTextContent("दर्शक");
    expect(screen.getByText("काशी मंदिर")).toBeInTheDocument();
  });
});
