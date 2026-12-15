import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { WhatsappConsent } from "@/lib/api/whatsapp";
import { renderWithIntl } from "@/test/intl";
import { WhatsappCard } from "./whatsapp-card";

const consent = (over: Partial<WhatsappConsent> = {}): WhatsappConsent => ({
  available: true,
  hasVerifiedPhone: true,
  status: "none",
  changedAt: null,
  ...over,
});

describe("WhatsappCard", () => {
  it("renders nothing while the channel is off", async () => {
    const api = { get: vi.fn(async () => consent({ available: false })), set: vi.fn() };
    renderWithIntl(<WhatsappCard api={api} />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByTestId("whatsapp-card")).toBeNull();
  });

  it("renders nothing when the status cannot be loaded", async () => {
    const api = { get: vi.fn(async () => Promise.reject(new Error("x"))), set: vi.fn() };
    renderWithIntl(<WhatsappCard api={api} />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByTestId("whatsapp-card")).toBeNull();
  });

  it("opts in with the toggle", async () => {
    const api = {
      get: vi.fn(async () => consent()),
      set: vi.fn(async () => consent({ status: "opted_in" })),
    };
    renderWithIntl(<WhatsappCard api={api} />);
    const box = await screen.findByRole("checkbox");
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(api.set).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  });

  it("opts out, even without a verified phone", async () => {
    const api = {
      get: vi.fn(async () => consent({ status: "opted_in", hasVerifiedPhone: false })),
      set: vi.fn(async () => consent({ status: "opted_out", hasVerifiedPhone: false })),
    };
    renderWithIntl(<WhatsappCard api={api} />);
    const box = await screen.findByRole("checkbox");
    expect(box).toBeEnabled();
    await userEvent.click(box);
    await waitFor(() => expect(api.set).toHaveBeenCalledWith(false));
  });

  it("disables opting in without a verified phone and says why", async () => {
    const api = {
      get: vi.fn(async () => consent({ hasVerifiedPhone: false })),
      set: vi.fn(),
    };
    renderWithIntl(<WhatsappCard api={api} />);
    expect(await screen.findByRole("checkbox")).toBeDisabled();
    expect(
      screen.getByText(/Verify your phone number in your profile/),
    ).toBeInTheDocument();
  });

  it("shows an error and keeps the old state when saving fails", async () => {
    const api = {
      get: vi.fn(async () => consent()),
      set: vi.fn(async () => Promise.reject(new Error("boom"))),
    };
    renderWithIntl(<WhatsappCard api={api} />);
    await userEvent.click(await screen.findByRole("checkbox"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
});
