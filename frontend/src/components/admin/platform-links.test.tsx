import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  session: { roles: [] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/admin/links",
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { PlatformLinks } from "./platform-links";

beforeEach(() => {
  h.session = { roles: ["staff"], permissions: ["pandits.view", "temples.manage"] };
});

describe("PlatformLinks", () => {
  it("lists the pandit form, the temple portal and the sign-in pages with full addresses", () => {
    renderWithIntl(<PlatformLinks />);
    const apply = screen.getByTestId("link-panditApply");
    expect(within(apply).getByText("Pandit application form")).toBeInTheDocument();
    expect(
      within(apply).getByText(`${window.location.origin}/en/become-a-pandit/apply`),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("link-templeSignIn")).getByRole("link", {
        name: /Temple sign-in/,
      }),
    ).toHaveAttribute("href", "/temple-portal/sign-in");
    expect(screen.getByTestId("link-panditSignIn")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Temples" })).toBeInTheDocument();
  });

  it("opens in a new tab and copies the full address", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    renderWithIntl(<PlatformLinks />);
    const row = screen.getByTestId("link-panditApply");
    expect(
      within(row).getByRole("link", { name: /Open Pandit application form/ }),
    ).toHaveAttribute("target", "_blank");
    await user.click(
      within(row).getByRole("button", { name: /Copy link to Pandit application form/ }),
    );
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/en/become-a-pandit/apply`,
    );
    expect(await within(row).findByText("Copied")).toBeInTheDocument();
  });

  it("lists only the admin sections this person may open", () => {
    renderWithIntl(<PlatformLinks />);
    expect(screen.getByTestId("link-admin-pandits")).toBeInTheDocument();
    expect(screen.getByTestId("link-admin-temples")).toBeInTheDocument();
    expect(screen.queryByTestId("link-admin-payouts")).toBeNull();
    expect(screen.queryByTestId("link-admin-staff")).toBeNull();
  });

  it("filters by what was typed and says so when nothing matches", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PlatformLinks />);
    await user.type(
      screen.getByRole("searchbox", { name: "Search links" }),
      "temple portal",
    );
    expect(screen.getByTestId("link-templePortal")).toBeInTheDocument();
    expect(screen.queryByTestId("link-panditApply")).toBeNull();
    await user.clear(screen.getByRole("searchbox", { name: "Search links" }));
    await user.type(screen.getByRole("searchbox", { name: "Search links" }), "zzzz");
    expect(screen.getByTestId("links-empty")).toBeInTheDocument();
  });

  it("shows the Hindi labels in Hindi", () => {
    renderWithIntl(<PlatformLinks />, { locale: "hi" });
    expect(
      within(screen.getByTestId("link-panditApply")).getByText("पंडित आवेदन फ़ॉर्म"),
    ).toBeInTheDocument();
  });
});
