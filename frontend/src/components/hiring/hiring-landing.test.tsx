import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { HiringLanding } from "./hiring-landing";

describe("HiringLanding", () => {
  it("lets people who already have credentials reach the pandit login", () => {
    renderWithIntl(<HiringLanding />);
    expect(
      screen.getByRole("link", { name: "I already have a pandit login" }),
    ).toHaveAttribute("href", "/pandit/sign-in");
    expect(screen.getByRole("link", { name: "Start your application" })).toHaveAttribute(
      "href",
      "/become-a-pandit/apply",
    );
  });
});
