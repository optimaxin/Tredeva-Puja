import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { job } from "./test-utils";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

import { JobDetailView } from "./job-detail-view";

const conversation = () => ({
  messages: vi
    .fn()
    .mockResolvedValue({ items: [], nextCursor: null, open: true, closesAt: null }),
  send: vi.fn(),
  callToken: vi.fn(),
});
function makeApi(initial = job()) {
  return {
    get: vi.fn().mockResolvedValue(initial),
    depart: vi
      .fn()
      .mockResolvedValue(
        job({ status: "pandit_en_route", canDepart: false, canArrive: true }),
      ),
    arrive: vi
      .fn()
      .mockResolvedValue(
        job({
          status: "pandit_arrived",
          canDepart: false,
          canArrive: false,
          canStart: true,
          otp: { locked: false, attemptsLeft: 5 },
        }),
      ),
    start: vi
      .fn()
      .mockResolvedValue(
        job({
          status: "in_progress",
          canDepart: false,
          canStart: false,
          canComplete: true,
          otp: null,
        }),
      ),
    complete: vi
      .fn()
      .mockResolvedValue(
        job({ status: "completed", canDepart: false, canComplete: false }),
      ),
  };
}
const render = (api: ReturnType<typeof makeApi>, client?: FakeRealtimeClient) =>
  renderWithIntl(
    withRealtime(
      client,
      <JobDetailView bookingId="b1" api={api} conversationApi={conversation()} />,
    ),
  );

describe("JobDetailView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the job, the address after assignment and never a phone number", async () => {
    render(makeApi());
    expect(
      await screen.findByRole("heading", { name: "Ganesh Puja" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/12 Temple Road/)).toBeInTheDocument();
    expect(screen.getByText("Asha")).toBeInTheDocument();
    expect(screen.getByText(/phone number is never shared/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\+?\d{10}/);
    expect(screen.getByRole("link", { name: "Get directions" })).toHaveAttribute(
      "href",
      expect.stringContaining("25.3176,82.9739"),
    );
  });

  it("walks the lifecycle: depart, arrive, OTP start, complete", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    render(api);
    await user.click(await screen.findByRole("button", { name: "I’m on my way" }));
    await waitFor(() => expect(api.depart).toHaveBeenCalledWith("b1"));
    await user.click(await screen.findByRole("button", { name: "I’ve arrived" }));
    await waitFor(() => expect(api.arrive).toHaveBeenCalledWith("b1"));
    await user.type(await screen.findByLabelText("Door code"), "4821");
    await user.click(screen.getByRole("button", { name: "Start the puja" }));
    await waitFor(() => expect(api.start).toHaveBeenCalledWith("b1", "4821"));
    await user.click(
      await screen.findByRole("button", { name: "Mark the puja complete" }),
    );
    expect(screen.getByTestId("complete-confirm")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, it’s complete" }));
    await waitFor(() => expect(api.complete).toHaveBeenCalledWith("b1"));
    expect(await screen.findByText(/nothing to do on this job/)).toBeInTheDocument();
  });

  it("can back out of completing", async () => {
    const user = userEvent.setup();
    const api = makeApi(
      job({ status: "in_progress", canDepart: false, canComplete: true }),
    );
    render(api);
    await user.click(
      await screen.findByRole("button", { name: "Mark the puja complete" }),
    );
    await user.click(screen.getByRole("button", { name: "Not yet" }));
    expect(api.complete).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Mark the puja complete" }),
    ).toBeInTheDocument();
  });

  it("surfaces a wrong OTP with the tries left", async () => {
    const user = userEvent.setup();
    const api = makeApi(
      job({
        status: "pandit_arrived",
        canDepart: false,
        canStart: true,
        otp: { locked: false, attemptsLeft: 5 },
      }),
    );
    api.start.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "OTP_INVALID",
        message: "x",
        details: { attemptsLeft: 4 },
      }),
    );
    render(api);
    await user.type(await screen.findByLabelText("Door code"), "1111");
    await user.click(screen.getByRole("button", { name: "Start the puja" }));
    expect(await screen.findByTestId("otp-attempts")).toHaveTextContent("4 tries left");
  });

  it("starts location sharing only while en route or arrived", async () => {
    const api = makeApi(
      job({ status: "pandit_en_route", canDepart: false, canArrive: true }),
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { watchPosition: vi.fn(() => 1), clearWatch: vi.fn() },
    });
    render(api);
    expect(await screen.findByTestId("tracking-sender")).toBeInTheDocument();
  });

  it("shows no tracking card before departure", async () => {
    render(makeApi());
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(screen.queryByTestId("tracking-sender")).toBeNull();
  });

  it("shows chat when open and the call button only when a call is possible", async () => {
    const api = makeApi(job({ chatOpen: true, callAvailable: true }));
    render(api);
    expect(await screen.findByTestId("chat-panel")).toBeInTheDocument();
    expect(screen.getByTestId("call-panel")).toBeInTheDocument();
  });

  it("hides chat and call when neither is available", async () => {
    render(makeApi(job({ chatOpen: false, callAvailable: false })));
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(screen.queryByTestId("chat-panel")).toBeNull();
    expect(screen.queryByTestId("call-panel")).toBeNull();
  });

  it("re-reads the job on a booking.status event for this booking", async () => {
    const client = new FakeRealtimeClient();
    const api = makeApi();
    render(api, client);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(client.joined).toContain("b1");
    api.get.mockResolvedValue(
      job({ status: "pandit_en_route", canDepart: false, canArrive: true }),
    );
    act(() =>
      client.emit("booking.status", {
        bookingId: "b1",
        status: "pandit_en_route",
        at: "x",
      }),
    );
    expect(
      await screen.findByRole("button", { name: "I’ve arrived" }),
    ).toBeInTheDocument();
    const calls = api.get.mock.calls.length;
    act(() =>
      client.emit("booking.status", { bookingId: "other", status: "completed", at: "x" }),
    );
    expect(api.get.mock.calls.length).toBe(calls);
  });

  it("shows an error with retry when the job cannot be loaded", async () => {
    const api = makeApi();
    api.get.mockRejectedValue(
      new IdentityApiError({ status: 404, code: "JOB_NOT_FOUND", message: "x" }),
    );
    render(api);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t find that job");
  });
});
