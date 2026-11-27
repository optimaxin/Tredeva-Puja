import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { QuoteLines } from "./quote-lines";
import { quote } from "./test-utils";

describe("QuoteLines", () => {
  it("renders one row per line, then the GST-inclusive total from the API", () => {
    renderWithIntl(<QuoteLines quote={quote()} />);
    expect(
      within(screen.getByTestId("quote-line-base")).getByText("Base price"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("quote-line-base")).getByText("₹2,000"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("quote-line-urgency")).getByText("₹200"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("quote-line-festival")).getByText("₹299"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹2,499");
    expect(
      screen.getByText(/Includes GST of ₹381\.20 on a taxable value of ₹2,117\.80\./),
    ).toBeInTheDocument();
  });

  it("shows the Hindi labels in Hindi", () => {
    renderWithIntl(<QuoteLines quote={quote()} />, { locale: "hi" });
    expect(screen.getByText("मूल कीमत")).toBeInTheDocument();
    expect(screen.getByText("त्योहार का दिन")).toBeInTheDocument();
    expect(screen.queryByText("Base price")).toBeNull();
  });

  it("uses Indian digit grouping for large totals", () => {
    renderWithIntl(
      <QuoteLines
        quote={quote({
          lines: [
            {
              code: "base",
              labelEn: "Base price",
              labelHi: "मूल कीमत",
              amountPaise: 12345600,
            },
          ],
          totalPaise: 12345600,
        })}
      />,
    );
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹1,23,456");
  });

  it("does not render a missing optional line", () => {
    renderWithIntl(
      <QuoteLines
        quote={quote({
          lines: [
            {
              code: "base",
              labelEn: "Base price",
              labelHi: "मूल कीमत",
              amountPaise: 249900,
            },
          ],
        })}
      />,
    );
    expect(screen.queryByTestId("quote-line-festival")).toBeNull();
  });
});
