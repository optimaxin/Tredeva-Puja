import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as IdentityModule from "@/lib/api/identity";
import { emptyDraft, type BookingDraft } from "@/lib/bookings/stepper";
import { renderWithIntl } from "@/test/intl";

const identity = vi.hoisted(() => ({
  listFamilyMembers: vi.fn(),
  getMe: vi.fn(),
  createFamilyMember: vi.fn(),
}));
vi.mock("@/lib/api/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  identityApi: identity,
}));

import { StepDetails } from "./step-details";

const ravi = {
  id: "m1",
  name: "Ravi Sharma",
  relation: "father",
  gotra: "Kashyap",
  dateOfBirth: null,
  nakshatra: null,
  createdAt: "2026-01-01T00:00:00Z",
};

let latest: BookingDraft;
function Harness() {
  const [draft, setDraft] = useState<BookingDraft>(emptyDraft());
  useEffect(() => {
    latest = draft;
  }, [draft]);
  return (
    <StepDetails
      draft={draft}
      onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  identity.listFamilyMembers.mockResolvedValue([ravi]);
  identity.getMe.mockResolvedValue({ displayName: "Asha Verma" });
});

describe("StepDetails: who the puja is for", () => {
  it("defaults to For myself and fills in the customer's own name", async () => {
    renderWithIntl(<Harness />);
    const select = await screen.findByLabelText("Puja is for");
    expect(select).toHaveValue("");
    expect(
      within(select).getByRole("option", { name: "For myself" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText(/Name for the sankalp/)).toHaveValue("Asha Verma"),
    );
    expect(latest.familyMemberId).toBeNull();
  });

  it("choosing a family member fills their name and gotra, and going back restores myself", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    const select = await screen.findByLabelText("Puja is for");
    await screen.findByRole("option", { name: /Ravi Sharma/ });
    await user.selectOptions(select, "m1");
    expect(screen.getByLabelText(/Name for the sankalp/)).toHaveValue("Ravi Sharma");
    expect(screen.getByLabelText(/Gotra/)).toHaveValue("Kashyap");
    await user.selectOptions(select, "");
    expect(screen.getByLabelText(/Name for the sankalp/)).toHaveValue("Asha Verma");
    expect(screen.getByLabelText(/Gotra/)).toHaveValue("");
    expect(latest.familyMemberId).toBeNull();
  });

  it("adds a family member in a form on the same step, saves it, and selects it", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.click(await screen.findByRole("button", { name: "Add a family member" }));
    const created = {
      ...ravi,
      id: "m2",
      name: "Sita Devi",
      relation: "mother",
      gotra: "Bharadwaj",
    };
    identity.createFamilyMember.mockResolvedValue(created);
    identity.listFamilyMembers.mockResolvedValue([ravi, created]);

    await user.type(screen.getByLabelText(/^Full name/), "Sita Devi");
    await user.selectOptions(screen.getByLabelText(/Relation/), "mother");
    await user.type(
      screen.getByLabelText(/Gotra/, { selector: "input[name=gotra]" }),
      "Bharadwaj",
    );
    await user.click(screen.getByRole("button", { name: "Save family member" }));

    await waitFor(() =>
      expect(identity.createFamilyMember).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Sita Devi",
          relation: "mother",
          gotra: "Bharadwaj",
        }),
      ),
    );
    await waitFor(() => expect(latest.familyMemberId).toBe("m2"));
    expect(latest.sankalpName).toBe("Sita Devi");
    // the form closed and no navigation link remains
    expect(screen.queryByRole("link", { name: /family members/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Add a family member" })).toBeVisible();
  });

  it("cancelling the inline form saves nothing", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.click(await screen.findByRole("button", { name: "Add a family member" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(identity.createFamilyMember).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Add a family member" })).toBeVisible();
  });
});
