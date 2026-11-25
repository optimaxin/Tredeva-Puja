import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { PujaHit } from "@/lib/catalog/types";
import { PujaSearch } from "./puja-search";

const hit = (over: Partial<PujaHit> = {}): PujaHit => ({
  id: "1",
  slug: "satyanarayan-katha",
  nameEn: "Satyanarayan Katha",
  nameHi: "सत्यनारायण कथा",
  shortDescriptionEn: null,
  shortDescriptionHi: null,
  imageUrl: null,
  category: null,
  deity: null,
  modes: [],
  fromPricePaise: 250000,
  matchedAlias: null,
  ...over,
});

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const reply = (items: PujaHit[]) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ items }) });

describe("PujaSearch", () => {
  it("does not call the API for fewer than 2 characters", async () => {
    renderWithIntl(<PujaSearch />);
    await userEvent.type(screen.getByRole("combobox"), "s");
    await new Promise((r) => setTimeout(r, 350));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("searches after a pause and lists matches with price and the matched alias", async () => {
    reply([hit({ matchedAlias: "satya narayan" })]);
    renderWithIntl(<PujaSearch />);
    await userEvent.type(screen.getByRole("combobox"), "satya");
    const option = await screen.findByRole("option", { name: /Satyanarayan Katha/ });
    expect(option).toHaveAttribute("href", "/pujas/satyanarayan-katha");
    expect(option).toHaveTextContent("₹2,500");
    expect(option).toHaveTextContent("satya narayan");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("/api/v1/pujas/search?");
    expect(url).toContain("q=satya");
    expect(screen.getByRole("status")).toHaveTextContent("1 puja found");
  });

  it("shows Hindi names in the Hindi locale", async () => {
    reply([hit()]);
    renderWithIntl(<PujaSearch />, { locale: "hi" });
    await userEvent.type(screen.getByRole("combobox"), "सत्य");
    expect(
      await screen.findByRole("option", { name: /सत्यनारायण कथा/ }),
    ).toBeInTheDocument();
  });

  it("says so when nothing matches", async () => {
    reply([]);
    renderWithIntl(<PujaSearch />);
    await userEvent.type(screen.getByRole("combobox"), "zzzz");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("No puja matches that"),
    );
  });

  it("reports a failed search without breaking the page", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    renderWithIntl(<PujaSearch />);
    await userEvent.type(screen.getByRole("combobox"), "ganesh");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Search is not available"),
    );
  });

  it("moves through results with the arrow keys and closes on Escape", async () => {
    reply([hit(), hit({ id: "2", slug: "ganesh-puja", nameEn: "Ganesh Puja" })]);
    renderWithIntl(<PujaSearch />);
    const box = screen.getByRole("combobox");
    await userEvent.type(box, "pu");
    await screen.findAllByRole("option");
    await userEvent.keyboard("{ArrowDown}");
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("ignores a slow, stale response when a newer query was sent", async () => {
    let resolveFirst: (v: unknown) => void = () => undefined;
    fetchMock
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ items: [hit({ nameEn: "Fresh" })] }),
      });
    renderWithIntl(<PujaSearch />);
    const box = screen.getByRole("combobox");
    await userEvent.type(box, "ab");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await userEvent.type(box, "c");
    await screen.findByRole("option", { name: /Fresh/ });
    resolveFirst({ ok: true, json: async () => ({ items: [hit({ nameEn: "Stale" })] }) });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("option", { name: /Stale/ })).not.toBeInTheDocument();
  });
});
