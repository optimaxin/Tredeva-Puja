import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { TemplePuja } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import { TemplePujasSection } from "./temple-pujas-section";

const puja = (over: Partial<TemplePuja> = {}): TemplePuja => ({
  id: "p1",
  name: "Rudrabhishek",
  nameHi: "रुद्राभिषेक",
  description: "Abhishek with milk",
  descriptionHi: null,
  pricePaise: 150_000,
  viewingModes: ["live", "recording"],
  capacity: 50,
  ...over,
});

describe("TemplePujasSection", () => {
  it("lists the temple's pujas with price, modes and a link to the slot picker", async () => {
    const api = { pujas: vi.fn().mockResolvedValue({ items: [puja()] }) };
    renderWithIntl(<TemplePujasSection slug="kashi" api={api} />);
    const card = await screen.findByTestId("puja-p1");
    expect(card).toHaveTextContent("Rudrabhishek");
    expect(card).toHaveTextContent("₹1,500");
    expect(card).toHaveTextContent("Watch live");
    expect(card).toHaveTextContent("Recording");
    expect(screen.getByRole("link", { name: "Choose a date" })).toHaveAttribute(
      "href",
      "/temples/kashi/book/p1",
    );
    expect(api.pujas).toHaveBeenCalledWith("kashi");
  });

  it("shows Hindi names in Hindi", async () => {
    const api = { pujas: vi.fn().mockResolvedValue({ items: [puja()] }) };
    renderWithIntl(<TemplePujasSection slug="kashi" api={api} />, { locale: "hi" });
    expect(await screen.findByText("रुद्राभिषेक")).toBeInTheDocument();
  });

  it.each([
    ["an empty list", () => Promise.resolve({ items: [] })],
    [
      "a 404 from a server without the endpoint",
      () =>
        Promise.reject(
          new IdentityApiError({ status: 404, code: "UNKNOWN", message: "x" }),
        ),
    ],
    [
      "a 501",
      () =>
        Promise.reject(
          new IdentityApiError({ status: 501, code: "UNKNOWN", message: "x" }),
        ),
    ],
    [
      "a network failure",
      () =>
        Promise.reject(
          new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }),
        ),
    ],
    ["an unexpected body", () => Promise.resolve({} as never)],
  ])("hides the whole section cleanly on %s", async (_label, respond) => {
    const api = { pujas: vi.fn().mockImplementation(respond) };
    const { container } = renderWithIntl(<TemplePujasSection slug="kashi" api={api} />);
    await waitFor(() => expect(api.pujas).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("temple-pujas")).toBeNull();
  });
});
