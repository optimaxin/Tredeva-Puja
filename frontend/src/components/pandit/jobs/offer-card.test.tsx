import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { job, offer } from "./test-utils";

const push = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push }),
  usePathname: () => "/",
}));

import { OfferCard } from "./offer-card";

const NOW = new Date("2026-12-01T03:00:00.000Z");
const expiresIn = (s: number) => new Date(NOW.getTime() + s * 1000).toISOString();

function setup(over = {}) {
  const api = {
    accept: vi.fn().mockResolvedValue(job()),
    reject: vi.fn().mockResolvedValue(undefined),
  };
  const onGone = vi.fn();
  renderWithIntl(
    <OfferCard
      offer={offer({ expiresAt: expiresIn(60), ...over })}
      api={api}
      onGone={onGone}
    />,
  );
  return { api, onGone };
}

describe("OfferCard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    push.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("counts down from expiresAt, second by second, and expires", () => {
    setup();
    expect(screen.getByTestId("offer-countdown")).toHaveTextContent("1:00");
    act(() => vi.advanceTimersByTime(15_000));
    expect(screen.getByTestId("offer-countdown")).toHaveTextContent("0:45");
    act(() => vi.advanceTimersByTime(46_000));
    expect(screen.getByTestId("offer-countdown")).toHaveTextContent("Expired");
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
  });

  it("starts from the server's expiry, not from when it was drawn", () => {
    setup({ expiresAt: expiresIn(20) });
    expect(screen.getByTestId("offer-countdown")).toHaveTextContent("0:20");
  });

  it("shows the area and distance but never the full address", () => {
    setup();
    expect(screen.getByText(/Varanasi 221001/)).toBeInTheDocument();
    expect(screen.getByText("3.2 km")).toBeInTheDocument();
    expect(
      screen.getByText(/full address is shared after you accept/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Temple Road/)).toBeNull();
  });

  it("accepts and opens the job", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { api, onGone } = setup();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(api.accept).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pandit/jobs/b1"));
    expect(onGone).toHaveBeenCalledWith("o1");
  });

  it("explains a taken or expired offer and removes the card shortly after", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { api, onGone } = setup();
    api.accept.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "OFFER_TAKEN", message: "x" }),
    );
    await user.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("given to someone else");
    expect(onGone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(4100));
    expect(onGone).toHaveBeenCalledWith("o1");
    expect(push).not.toHaveBeenCalled();
  });

  it("declines with a reason and an optional note", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { api, onGone } = setup();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(
      screen.getByRole("group", { name: "Why are you declining?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "It’s too far" }));
    await user.type(screen.getByLabelText(/Anything to add/), "Other side of the city");
    await user.click(screen.getByRole("button", { name: "Decline this offer" }));
    await waitFor(() =>
      expect(api.reject).toHaveBeenCalledWith("o1", {
        reason: "too_far",
        note: "Other side of the city",
      }),
    );
    expect(onGone).toHaveBeenCalledWith("o1");
  });

  it("defaults the reason to busy and can go back without declining", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { api } = setup();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByRole("radio", { name: "I’m busy" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(api.reject).not.toHaveBeenCalled();
  });

  it("renders the Hindi puja name and copy in hi", () => {
    renderWithIntl(
      <OfferCard
        offer={offer({ expiresAt: expiresIn(60) })}
        api={{ accept: vi.fn(), reject: vi.fn() }}
        onGone={vi.fn()}
      />,
      { locale: "hi" },
    );
    expect(screen.getByRole("heading", { name: "गणेश पूजा" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "स्वीकार करें" })).toBeInTheDocument();
  });
});
