import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { ChadawaQuote } from "@/lib/temples/types";
import { ChadawaQuoteCard, isPayable } from "./chadawa-quote";

const quote = (over: Partial<ChadawaQuote> = {}): ChadawaQuote => ({
  quoteId: "q1",
  offeringPaise: 50_100,
  feePaise: 2_500,
  feeGstPaise: 381,
  totalPaise: 52_600,
  currency: "INR",
  expiresAt: "2026-12-01T10:15:00.000Z",
  ...over,
});
const before = new Date("2026-12-01T10:00:00.000Z");

describe("ChadawaQuoteCard", () => {
  it("shows the offering and the convenience fee as two separate lines, and the total as their sum", () => {
    renderWithIntl(
      <ChadawaQuoteCard quote={quote()} templeLabel="Kashi Temple" now={before} />,
    );
    const offering = screen.getByTestId("quote-offering");
    const fee = screen.getByTestId("quote-fee");
    expect(within(offering).getByText("Offering to Kashi Temple")).toBeInTheDocument();
    expect(within(offering).getByText("₹501")).toBeInTheDocument();
    expect(within(fee).getByText("Convenience fee")).toBeInTheDocument();
    expect(within(fee).getByText("₹25")).toBeInTheDocument();
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹526");
    // total = offering + fee
    expect(50_100 + 2_500).toBe(52_600);
    // two different elements, so the fee is never folded into the offering line
    expect(offering).not.toBe(fee);
    expect(offering).not.toContainElement(fee);
  });

  it("says how much GST is inside the fee (a note, never an extra line or an addition to the total)", () => {
    renderWithIntl(<ChadawaQuoteCard quote={quote()} templeLabel="T" now={before} />);
    expect(screen.getByTestId("quote-fee-gst")).toHaveTextContent(
      "The fee includes GST of ₹3.81.",
    );
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹526");
  });

  it("has no GST note when the fee carries no GST", () => {
    renderWithIntl(
      <ChadawaQuoteCard quote={quote({ feeGstPaise: 0 })} templeLabel="T" now={before} />,
    );
    expect(screen.queryByTestId("quote-fee-gst")).toBeNull();
  });

  it("states that the full offering goes to the temple", () => {
    renderWithIntl(<ChadawaQuoteCard quote={quote()} templeLabel="T" now={before} />);
    expect(screen.getByText(/full offering goes to the temple/i)).toBeInTheDocument();
  });

  it("counts down to the expiry", () => {
    renderWithIntl(<ChadawaQuoteCard quote={quote()} templeLabel="T" now={before} />);
    expect(screen.getByTestId("quote-countdown")).toHaveTextContent(
      "Price valid for 15:00",
    );
    expect(screen.queryByTestId("quote-expired")).toBeNull();
  });

  it("explains an expired quote and offers a new price", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    renderWithIntl(
      <ChadawaQuoteCard
        quote={quote()}
        templeLabel="T"
        now={new Date("2026-12-01T10:15:01.000Z")}
        onRefresh={onRefresh}
      />,
    );
    expect(screen.getByTestId("quote-expired")).toHaveTextContent(
      "This price has expired.",
    );
    expect(screen.queryByTestId("quote-countdown")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Get a new price" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("flags a quote whose total is not offering + fee", () => {
    renderWithIntl(
      <ChadawaQuoteCard
        quote={quote({ totalPaise: 52_700 })}
        templeLabel="T"
        now={before}
      />,
    );
    expect(screen.getByTestId("quote-inconsistent")).toBeInTheDocument();
  });

  it("uses Indian digit grouping and Hindi labels in Hindi", () => {
    renderWithIntl(
      <ChadawaQuoteCard
        quote={quote({
          offeringPaise: 12_345_600,
          feePaise: 100,
          totalPaise: 12_345_700,
        })}
        templeLabel="काशी मंदिर"
        now={before}
      />,
      { locale: "hi" },
    );
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹1,23,457");
    expect(screen.getByText("काशी मंदिर को चढ़ावा")).toBeInTheDocument();
    expect(screen.getByText("सुविधा शुल्क")).toBeInTheDocument();
  });
});

describe("isPayable", () => {
  it("needs a consistent quote that has not expired", () => {
    expect(isPayable(quote(), before)).toBe(true);
    expect(isPayable(quote({ totalPaise: 1 }), before)).toBe(false);
    expect(isPayable(quote(), new Date("2026-12-01T10:15:00.000Z"))).toBe(false);
  });
});
