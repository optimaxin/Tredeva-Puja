import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as IdentityModule from "@/lib/api/identity";
import { IdentityApiError, type FamilyMember } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  listFamilyMembers: vi.fn(),
  createFamilyMember: vi.fn(),
  updateFamilyMember: vi.fn(),
  deleteFamilyMember: vi.fn(),
}));
vi.mock("@/lib/api/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  identityApi: api,
}));

import { FamilyManager } from "./family-manager";

const ravi: FamilyMember = {
  id: "f1",
  name: "Ravi Sharma",
  relation: "father",
  gotra: "Kashyap",
  dateOfBirth: "1960-01-31",
  nakshatra: "Rohini",
  createdAt: "2026-11-01T00:00:00Z",
};
const sita: FamilyMember = {
  ...ravi,
  id: "f2",
  name: "Sita Sharma",
  relation: "mother",
  gotra: null,
  dateOfBirth: null,
  nakshatra: null,
};

beforeEach(() => {
  api.listFamilyMembers.mockReset().mockResolvedValue([ravi, sita]);
  api.createFamilyMember.mockReset().mockResolvedValue(sita);
  api.updateFamilyMember.mockReset().mockResolvedValue(ravi);
  api.deleteFamilyMember.mockReset().mockResolvedValue(undefined);
});

describe("FamilyManager list", () => {
  it("loads, then shows members with their details and relation", async () => {
    renderWithIntl(<FamilyManager />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    const list = await screen.findByRole("list", { name: "Family members" });
    const first = within(list).getAllByRole("listitem")[0];
    expect(within(first).getByText("Ravi Sharma")).toBeInTheDocument();
    expect(within(first).getByText("Father")).toBeInTheDocument();
    expect(within(first).getByText("Gotra: Kashyap")).toBeInTheDocument();
    expect(within(first).getByText("Nakshatra: Rohini")).toBeInTheDocument();
    expect(within(first).getByText("Born January 31, 1960")).toBeInTheDocument();
    expect(screen.getByText("2 of 30 saved")).toBeInTheDocument();
  });

  it("shows the Hindi relation label and date in Hindi", async () => {
    renderWithIntl(<FamilyManager />, { locale: "hi" });
    expect(await screen.findByText("पिता")).toBeInTheDocument();
    expect(screen.getByText(/^जन्म 31 जनवरी 1960$/)).toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    api.listFamilyMembers.mockResolvedValue([]);
    renderWithIntl(<FamilyManager />);
    expect(await screen.findByText("No family members yet")).toBeInTheDocument();
  });

  it("shows an error with retry", async () => {
    api.listFamilyMembers
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 500, code: "SERVER_ERROR", message: "x" }),
      )
      .mockResolvedValueOnce([ravi]);
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong on our side/i);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ravi Sharma")).toBeInTheDocument();
  });

  it("stops adding at the 30 member limit", async () => {
    api.listFamilyMembers.mockResolvedValue(
      Array.from({ length: 30 }, (_, i) => ({
        ...sita,
        id: `m${i}`,
        name: `Member ${i}`,
      })),
    );
    renderWithIntl(<FamilyManager />);
    expect(await screen.findByText("30 of 30 saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add family member" })).toBeDisabled();
    expect(screen.getByText(/limit of 30 family members/i)).toBeInTheDocument();
  });
});

describe("FamilyManager add and edit", () => {
  it("validates name and relation, focusing the first problem", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Add family member" }));
    expect(screen.getByRole("heading", { name: "Add a family member" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Save family member" }));
    expect(await screen.findAllByText("This field is required.")).toHaveLength(2);
    await waitFor(() => expect(screen.getByLabelText(/^Full name/)).toHaveFocus());
    expect(api.createFamilyMember).not.toHaveBeenCalled();
  });

  it("rejects a future date of birth", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Add family member" }));
    await user.type(screen.getByLabelText(/^Full name/), "Aarav");
    await user.selectOptions(screen.getByLabelText(/^Relation/), "son");
    await user.type(screen.getByLabelText("Date of birth"), "2999-01-01");
    await user.click(screen.getByRole("button", { name: "Save family member" }));
    expect(await screen.findByText(/can.t be in the future/i)).toBeInTheDocument();
    expect(api.createFamilyMember).not.toHaveBeenCalled();
  });

  it("creates a member with trimmed values and null optionals", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Add family member" }));
    await user.type(screen.getByLabelText(/^Full name/), "  Aarav Sharma ");
    await user.selectOptions(screen.getByLabelText(/^Relation/), "son");
    await user.type(screen.getByLabelText("Gotra"), "Bharadwaj");
    await user.type(screen.getByLabelText("Date of birth"), "2015-06-20");
    await user.click(screen.getByRole("button", { name: "Save family member" }));

    await waitFor(() => expect(api.createFamilyMember).toHaveBeenCalledTimes(1));
    expect(api.createFamilyMember.mock.calls[0][0]).toEqual({
      name: "Aarav Sharma",
      relation: "son",
      gotra: "Bharadwaj",
      dateOfBirth: "2015-06-20",
      nakshatra: null,
    });
    expect(await screen.findByText("Family member added.")).toBeInTheDocument();
    expect(api.listFamilyMembers).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add family member" })).toHaveFocus(),
    );
  });

  it("lists every contract relation in the select", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Add family member" }));
    const select = screen.getByLabelText(/^Relation/);
    const values = within(select)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual([
      "",
      "self",
      "spouse",
      "father",
      "mother",
      "son",
      "daughter",
      "brother",
      "sister",
      "grandparent",
      "other",
    ]);
  });

  it("edits a member with prefilled values", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Edit Ravi Sharma" }));
    expect(screen.getByLabelText(/^Full name/)).toHaveValue("Ravi Sharma");
    expect(screen.getByLabelText(/^Relation/)).toHaveValue("father");
    expect(screen.getByLabelText("Date of birth")).toHaveValue("1960-01-31");
    const gotra = screen.getByLabelText("Gotra");
    await user.clear(gotra);
    await user.type(gotra, "Vashishtha");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateFamilyMember).toHaveBeenCalledTimes(1));
    expect(api.updateFamilyMember.mock.calls[0][0]).toBe("f1");
    expect(api.updateFamilyMember.mock.calls[0][1]).toMatchObject({
      gotra: "Vashishtha",
    });
    expect(await screen.findByText("Family member updated.")).toBeInTheDocument();
  });

  it("keeps the form and shows the API error when saving fails", async () => {
    api.createFamilyMember.mockRejectedValue(
      new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "offline" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Add family member" }));
    await user.type(screen.getByLabelText(/^Full name/), "Aarav");
    await user.selectOptions(screen.getByLabelText(/^Relation/), "son");
    await user.click(screen.getByRole("button", { name: "Save family member" }));
    expect(await screen.findByText(/couldn.t reach the server/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Full name/)).toHaveValue("Aarav");
  });
});

describe("FamilyManager delete", () => {
  it("confirms, deletes, refreshes and announces", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Delete Sita Sharma" }));
    expect(screen.getByText("Delete Sita Sharma from your family?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.deleteFamilyMember).toHaveBeenCalledWith("f2"));
    expect(await screen.findByText("Family member deleted.")).toBeInTheDocument();
  });

  it("can be cancelled without calling the API", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FamilyManager />);
    await user.click(await screen.findByRole("button", { name: "Delete Sita Sharma" }));
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(api.deleteFamilyMember).not.toHaveBeenCalled();
  });
});
