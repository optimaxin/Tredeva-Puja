import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as PoliciesModule from "@/lib/api/admin-policies";
import type { AdminPolicy } from "@/lib/api/admin-policies";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/api/admin-policies", async (importOriginal) => ({
  ...(await importOriginal<typeof PoliciesModule>()),
  adminPoliciesApi: api,
}));

import { PoliciesAdmin } from "./policies-admin";

const policy = (over: Partial<AdminPolicy> = {}): AdminPolicy => ({
  id: "p1",
  kind: "pandit_agreement",
  version: 1,
  titleEn: "Pandit agreement",
  titleHi: null,
  bodyEn: "# Terms\n\n- Be kind",
  bodyHi: null,
  required: true,
  createdAt: "2026-11-20T05:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([
    policy(),
    policy({ id: "p2", version: 2, titleEn: "Pandit agreement v2", bodyHi: "हिंदी" }),
    policy({ id: "p3", kind: "privacy", version: 1, titleEn: "Privacy" }),
  ]);
});

describe("PoliciesAdmin list", () => {
  it("groups versions by policy, newest first, marking the latest", async () => {
    renderWithIntl(<PoliciesAdmin />);
    const v2 = await screen.findByTestId("policy-pandit_agreement-2");
    const v1 = screen.getByTestId("policy-pandit_agreement-1");
    expect(within(v2).getByText("Latest")).toBeInTheDocument();
    expect(within(v1).queryByText("Latest")).not.toBeInTheDocument();
    expect(within(v2).getByText(/Hindi text included/)).toBeInTheDocument();
    expect(within(v1).getByText(/English only/)).toBeInTheDocument();
    expect(
      v2.compareDocumentPosition(v1) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Privacy policy" })).toBeInTheDocument();
  });

  it("renders a version's body as formatted text, never as HTML", async () => {
    api.list.mockResolvedValue([
      policy({ bodyEn: "# Heading\n\n<b>raw</b> and **bold**" }),
    ]);
    renderWithIntl(<PoliciesAdmin />);
    const card = await screen.findByTestId("policy-pandit_agreement-1");
    expect(within(card).getByRole("heading", { name: "Heading" })).toBeInTheDocument();
    expect(within(card).getByText("bold").tagName).toBe("STRONG");
    expect(card.querySelector("b")).toBeNull();
    expect(within(card).getByText(/<b>raw<\/b>/)).toBeInTheDocument();
  });
});

describe("new policy version", () => {
  async function openForm(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByTestId("policy-pandit_agreement-2");
    await user.click(screen.getByRole("button", { name: /New version/ }));
    await screen.findByRole("heading", { name: "Publish a new policy version" });
  }

  it("validates before anything is sent", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PoliciesAdmin />);
    await openForm(user);
    await user.click(screen.getByRole("button", { name: "Publish version 3" }));
    expect(screen.getAllByText("Enter an English title.")).not.toHaveLength(0);
    expect(screen.getByText("Enter the English text.")).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });

  it("previews bilingual text live", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PoliciesAdmin />);
    await openForm(user);
    const preview = screen.getByRole("heading", { name: "Preview" }).closest("div")!;
    expect(
      within(preview.parentElement!).getAllByText("Nothing to preview yet."),
    ).toHaveLength(2);
    await user.type(screen.getByLabelText(/Text \(English\)/), "- first{enter}- second");
    expect(await screen.findAllByRole("listitem")).not.toHaveLength(0);
    await user.type(screen.getByLabelText(/Text \(Hindi\)/), "**मोटा**");
    expect(screen.getByText("मोटा").tagName).toBe("STRONG");
  });

  it("asks for a second click to confirm, then publishes the next version", async () => {
    api.create.mockResolvedValue(policy({ id: "p9", version: 3, titleEn: "New" }));
    const user = userEvent.setup();
    renderWithIntl(<PoliciesAdmin />);
    await openForm(user);
    await user.type(screen.getByLabelText(/Title \(English\)/), "New");
    await user.type(screen.getByLabelText(/Text \(English\)/), "Body");
    await user.click(screen.getByRole("button", { name: "Publish version 3" }));
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This will publish version 3 of the Pandit agreement.",
    );
    await user.click(screen.getByRole("button", { name: "Confirm: publish version 3" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        kind: "pandit_agreement",
        titleEn: "New",
        bodyEn: "Body",
        required: true,
      }),
    );
    expect(
      await screen.findByText("Pandit agreement: version 3 is published."),
    ).toBeInTheDocument();
  });

  it("editing after the warning asks for confirmation again", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PoliciesAdmin />);
    await openForm(user);
    await user.type(screen.getByLabelText(/Title \(English\)/), "New");
    await user.type(screen.getByLabelText(/Text \(English\)/), "Body");
    await user.click(screen.getByRole("button", { name: "Publish version 3" }));
    await user.type(screen.getByLabelText(/Text \(English\)/), " more");
    expect(screen.getByRole("button", { name: "Publish version 3" })).toBeInTheDocument();
  });

  it("the version on the button follows the chosen policy", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PoliciesAdmin />);
    await openForm(user);
    await user.selectOptions(screen.getByLabelText("Policy"), "privacy");
    expect(screen.getByRole("button", { name: "Publish version 2" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Policy"), "code_of_conduct");
    expect(screen.getByRole("button", { name: "Publish version 1" })).toBeInTheDocument();
  });
});
