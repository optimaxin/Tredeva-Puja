import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { effectivePermissions, type Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  session: { roles: [] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ push: h.push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/admin/temples",
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { RequireAccess } from "./require-access";
import { TemplesAdmin } from "./temples-admin";

const row = {
  id: "t1",
  slug: "kashi",
  name: "Kashi Temple",
  nameHi: null,
  legalName: "Trust",
  registrationNo: null,
  city: "Varanasi",
  state: "Uttar Pradesh",
  status: "onboarding" as const,
  commissionBps: 0,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

describe("TemplesAdmin", () => {
  it("lists temples with status and place, linking to the detail page", async () => {
    const api = {
      temples: {
        list: vi.fn().mockResolvedValue({ items: [row], nextCursor: null }),
        create: vi.fn(),
      },
    };
    renderWithIntl(<TemplesAdmin api={api as never} />);
    const card = await screen.findByTestId("temple-t1");
    expect(card).toHaveTextContent("Onboarding");
    expect(card).toHaveTextContent("Varanasi, Uttar Pradesh");
    expect(screen.getByRole("link", { name: "Kashi Temple" })).toHaveAttribute(
      "href",
      "/admin/temples/t1",
    );
  });

  it("creates a temple from the form and opens its onboarding", async () => {
    const user = userEvent.setup();
    const api = {
      temples: {
        list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
        create: vi.fn().mockResolvedValue({ ...row, id: "new1" }),
      },
    };
    renderWithIntl(<TemplesAdmin api={api as never} />);
    expect(await screen.findByTestId("temples-admin-empty")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /New temple/ }));
    const form = screen.getByTestId("new-temple");
    const create = screen.getByRole("button", { name: "Create temple" });
    expect(create).toBeDisabled();
    await user.type(screen.getByLabelText(/^Name\s?\*?$/), "Kashi Vishwanath Mandir");
    // the slug follows the name until it is edited by hand
    expect(screen.getByLabelText(/Web address name/)).toHaveValue(
      "kashi-vishwanath-mandir",
    );
    await user.type(
      screen.getByLabelText(/Trust’s legal name/),
      "Shri Kashi Mandir Trust",
    );
    await user.type(screen.getByLabelText(/^City/), "Varanasi");
    expect(create).toBeDisabled(); // a state is needed too (the API takes the 36 states and territories)
    await user.selectOptions(screen.getByLabelText(/^State/), "Uttar Pradesh");
    expect(create).toBeEnabled();
    await user.click(create);
    await waitFor(() => expect(api.temples.create).toHaveBeenCalled());
    expect(api.temples.create.mock.calls[0]![0]).toMatchObject({
      slug: "kashi-vishwanath-mandir",
      name: "Kashi Vishwanath Mandir",
      legalName: "Shri Kashi Mandir Trust",
      city: "Varanasi",
      state: "Uttar Pradesh",
      registrationNo: null,
      commissionBps: 0,
    });
    expect(h.push).toHaveBeenCalledWith("/admin/temples/new1");
    expect(form).toBeInTheDocument();
  });

  it("shows an error with retry when the list cannot be loaded", async () => {
    const api = { temples: { list: vi.fn().mockRejectedValue(new Error("boom")) } };
    renderWithIntl(<TemplesAdmin api={api as never} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t load temples.",
    );
  });
});

describe("gating by the new permissions", () => {
  const Page = () => <p>page</p>;
  const view = (perm: Permission, held: Permission[]) => {
    h.session = { roles: ["staff"], permissions: held };
    return renderWithIntl(
      <RequireAccess permission={perm}>
        <Page />
      </RequireAccess>,
    );
  };

  it.each([
    ["temples.manage", "Manage temples"],
    ["temples.settlement", "See settlement reports"],
    ["chadawa.manage", "Manage chadawa"],
  ] as const)(
    "%s opens its page and names itself in the no-access state",
    (perm, label) => {
      const ok = view(perm, [perm]);
      expect(screen.getByText("page")).toBeInTheDocument();
      ok.unmount();
      const others = (
        ["temples.manage", "temples.settlement", "chadawa.manage"] as const
      ).filter((p) => p !== perm);
      view(perm, [...others]);
      expect(screen.queryByText("page")).toBeNull();
      expect(screen.getByTestId("no-access")).toHaveTextContent(`Needs: ${label}`);
    },
  );

  it("admins hold all three without ticking them (effectivePermissions)", () => {
    expect(effectivePermissions(["admin"], [])).toEqual(
      expect.arrayContaining(["temples.manage", "temples.settlement", "chadawa.manage"]),
    );
    expect(effectivePermissions(["staff"], ["chadawa.manage"])).toEqual([
      "chadawa.manage",
    ]);
  });
});
