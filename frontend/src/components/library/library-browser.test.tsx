import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { LibraryBrowser } from "./library-browser";

const session = vi.hoisted(() => ({ status: "anonymous" as string }));
vi.mock("@/lib/session", () => ({ useSession: () => ({ status: session.status }) }));

const card = (slug: string, over = {}) => ({
  slug,
  titleEn: `Video ${slug}`,
  titleHi: "",
  posterUrl: null,
  durationSeconds: 600,
  difficulty: "beginner" as const,
  access: "free" as const,
  ...over,
});
const options = {
  deities: [{ slug: "ganesha", nameEn: "Ganesha", nameHi: "गणेश" }],
  pujas: [{ slug: "satyanarayan", nameEn: "Satyanarayan", nameHi: "सत्यनारायण" }],
  festivals: [{ slug: "diwali", nameEn: "Diwali", nameHi: "दिवाली" }],
};

function makeApi(page = { items: [card("a")], nextCursor: null as string | null }) {
  return {
    list: vi.fn().mockResolvedValue(page),
    continueWatching: vi.fn().mockResolvedValue({ items: [] }),
  };
}

beforeEach(() => {
  session.status = "anonymous";
  window.history.replaceState(null, "", "/library");
});

describe("LibraryBrowser", () => {
  it("renders the server page without fetching", () => {
    const api = makeApi();
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a"), card("b")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(api.list).not.toHaveBeenCalled();
  });

  it("fetches when the server had nothing, and shows the empty state", async () => {
    const api = makeApi({ items: [], nextCursor: null });
    renderWithIntl(<LibraryBrowser initial={null} {...options} api={api} />);
    expect(await screen.findByTestId("library-empty")).toHaveTextContent(
      "No videos are published yet",
    );
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("filters call the API with the chosen params and write them to the URL", async () => {
    const api = makeApi({ items: [card("filtered")], nextCursor: null });
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Deity"), "ganesha");
    await userEvent.click(screen.getByRole("button", { name: "Premium" }));
    await screen.findByText("Video filtered");
    expect(api.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ deity: "ganesha", access: "premium", limit: 24 }),
    );
    expect(window.location.search).toContain("deity=ganesha");
    await userEvent.selectOptions(screen.getByLabelText("Difficulty"), "advanced");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ difficulty: "advanced", deity: "ganesha" }),
      ),
    );
  });

  it("search is debounced into the query and clear resets everything", async () => {
    const api = makeApi({ items: [card("found")], nextCursor: null });
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    await userEvent.type(screen.getByLabelText("Search videos"), "om");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: "om" })),
    );
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.getByText("Video a")).toBeInTheDocument();
  });

  it("reads the filters from the URL on load", async () => {
    window.history.replaceState(null, "", "/library?festival=diwali");
    const api = makeApi({ items: [card("diwali-video")], nextCursor: null });
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    await screen.findByText("Video diwali-video");
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ festival: "diwali" }),
    );
  });

  it("loads more with the cursor", async () => {
    const api = makeApi({ items: [card("c")], nextCursor: null });
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: "cur1" }}
        {...options}
        api={api}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByText("Video c");
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ cursor: "cur1" }));
    expect(screen.getByText("Video a")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("shows the continue-watching row only for signed-in users, hiding finished videos", async () => {
    session.status = "authenticated";
    const api = makeApi();
    api.continueWatching.mockResolvedValue({
      items: [
        card("half", { progress: { positionMs: 60_000, completed: false } }),
        card("done", { progress: { positionMs: 600_000, completed: true } }),
      ],
    });
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    const row = await screen.findByTestId("continue-row");
    expect(within(row).getByText("Video half")).toBeInTheDocument();
    expect(within(row).queryByText("Video done")).not.toBeInTheDocument();
  });

  it("does not ask for continue-watching when signed out", () => {
    const api = makeApi();
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("a")], nextCursor: null }}
        {...options}
        api={api}
      />,
    );
    expect(api.continueWatching).not.toHaveBeenCalled();
    expect(screen.queryByTestId("continue-row")).not.toBeInTheDocument();
  });

  it("cards link to the detail page and mark premium", () => {
    renderWithIntl(
      <LibraryBrowser
        initial={{ items: [card("p", { access: "premium" })], nextCursor: null }}
        {...options}
        api={makeApi()}
      />,
    );
    expect(screen.getByRole("link", { name: "Video p" })).toHaveAttribute(
      "href",
      "/library/p",
    );
    expect(screen.getByText("Premium", { selector: "span" })).toBeInTheDocument();
  });
});
