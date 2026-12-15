import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { VideoPlayerSection } from "./video-player";
import {
  FakeHls,
  fakeHlsLoader,
  resetHls,
  setTime,
  stubMedia,
  video,
} from "./test-utils";

const session = vi.hoisted(() => ({ status: "authenticated" as string }));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: session.status, me: { id: "u1" } }),
}));

const answer = (over = {}) => ({
  hlsUrl: "https://cdn.test/p/v1/111.sig/master.m3u8",
  expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
  access: "premium" as const,
  startPositionMs: 0,
  ...over,
});

function makeApi(over: Record<string, unknown> = {}) {
  return {
    playback: vi.fn().mockResolvedValue(answer()),
    saveProgress: vi.fn().mockResolvedValue({}),
    related: vi.fn().mockResolvedValue({ items: [], upsell: {} }),
    bookmarks: vi.fn().mockResolvedValue({ items: [] }),
    addBookmark: vi.fn(),
    removeBookmark: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

function setup(api = makeApi(), v = video()) {
  const view = renderWithIntl(
    <VideoPlayerSection video={v} api={api as never} loadHls={fakeHlsLoader} />,
  );
  const el = () => view.container.querySelector("video") as HTMLVideoElement;
  return { api, el, ...view };
}

beforeEach(() => {
  stubMedia();
  resetHls();
  session.status = "authenticated";
  window.localStorage.clear();
});

describe("playback gating", () => {
  it("402 shows the paywall card linking to /premium, never a player error", async () => {
    const api = makeApi({
      playback: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 402,
            code: "PREMIUM_REQUIRED",
            message: "x",
            details: {
              plans: [{ code: "premium_monthly", period: "monthly", amountPaise: 9900 }],
            },
          }),
        ),
    });
    setup(api);
    const card = await screen.findByTestId("paywall-card");
    expect(within(card).getByRole("link")).toHaveAttribute("href", "/premium");
    expect(card).toHaveTextContent("₹99");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector("video")).toBeNull();
  });

  it("401 asks the viewer to sign in", async () => {
    const api = makeApi({
      playback: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 401, code: "UNAUTHENTICATED", message: "x" }),
        ),
    });
    setup(api);
    const card = await screen.findByTestId("signin-card");
    expect(within(card).getByRole("link").getAttribute("href")).toContain("/sign-in");
  });

  it("409 VIDEO_NOT_READY shows the unavailable card", async () => {
    const api = makeApi({
      playback: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 409, code: "VIDEO_NOT_READY", message: "x" }),
        ),
    });
    setup(api);
    expect(await screen.findByTestId("unavailable-card")).toBeInTheDocument();
  });
});

describe("hls.js wiring", () => {
  it("loads the source, resumes with a 3 s rewind and offers qualities", async () => {
    const api = makeApi({
      playback: vi.fn().mockResolvedValue(answer({ startPositionMs: 120_000 })),
    });
    setup(api);
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    const hls = FakeHls.instances[0]!;
    expect(hls.loaded).toEqual([answer().hlsUrl]);
    expect(hls.config.startPosition).toBe(117);
    await act(async () => hls.emit(FakeHls.Events.MANIFEST_PARSED, {}));
    const select = await screen.findByLabelText("Quality");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Auto", "1080p", "720p", "480p"]);
    await userEvent.selectOptions(select, "1");
    expect(hls.currentLevel).toBe(1);
  });

  it("starts from the beginning for a finished video", async () => {
    const api = makeApi({
      playback: vi.fn().mockResolvedValue(answer({ startPositionMs: 580_000 })),
    });
    setup(api);
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    expect(FakeHls.instances[0]!.config.startPosition).toBe(-1);
  });

  it("a 403 mid-play re-requests the token and reloads at the same position, once per cooldown", async () => {
    const t = { now: 1_000_000 };
    const api = makeApi();
    const view = renderWithIntl(
      <VideoPlayerSection
        video={video()}
        api={api as never}
        loadHls={fakeHlsLoader}
        now={() => t.now}
      />,
    );
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    const hls = FakeHls.instances[0]!;
    const el = view.container.querySelector("video") as HTMLVideoElement;
    (el as unknown as { _t: number })._t = 42;
    api.playback.mockResolvedValueOnce(
      answer({ hlsUrl: "https://cdn.test/p/v1/222.sig/master.m3u8" }),
    );
    await act(async () =>
      hls.emit(FakeHls.Events.ERROR, {
        type: "networkError",
        fatal: false,
        response: { code: 403 },
      }),
    );
    await waitFor(() => expect(hls.loaded).toHaveLength(2));
    expect(hls.loaded[1]).toContain("222.sig");
    expect(hls.startLoad).toHaveBeenCalledWith(42);
    // A second 403 right away is inside the cooldown: no new request.
    await act(async () =>
      hls.emit(FakeHls.Events.ERROR, {
        type: "networkError",
        fatal: false,
        response: { code: 403 },
      }),
    );
    expect(api.playback).toHaveBeenCalledTimes(2);
  });

  it("a lapsed subscription during refresh becomes the paywall, not an error", async () => {
    const t = { now: 1_000_000 };
    const api = makeApi();
    renderWithIntl(
      <VideoPlayerSection
        video={video()}
        api={api as never}
        loadHls={fakeHlsLoader}
        now={() => t.now}
      />,
    );
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    api.playback.mockRejectedValueOnce(
      new IdentityApiError({ status: 402, code: "PREMIUM_REQUIRED", message: "x" }),
    );
    await act(async () =>
      FakeHls.instances[0]!.emit(FakeHls.Events.ERROR, {
        type: "networkError",
        fatal: true,
        response: { code: 403 },
      }),
    );
    expect(await screen.findByTestId("paywall-card")).toBeInTheDocument();
  });

  it("falls back to native HLS when hls.js is not supported", async () => {
    FakeHls.supported = false;
    const canPlay = vi
      .spyOn(HTMLMediaElement.prototype, "canPlayType")
      .mockReturnValue("maybe");
    const { el } = setup();
    await waitFor(() => expect(el().getAttribute("src")).toBe(answer().hlsUrl));
    expect(FakeHls.instances).toHaveLength(0);
    canPlay.mockRestore();
  });

  it("shows a real error with retry when nothing can play HLS", async () => {
    FakeHls.supported = false;
    setup();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("markers, steps, progress", () => {
  it("shows the mantra for the current time: Devanagari first, secondary lines after", async () => {
    const { el } = setup();
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    expect(screen.queryByTestId("mantra-overlay")).not.toBeInTheDocument();
    act(() => setTime(el(), 12));
    const overlay = await screen.findByTestId("mantra-overlay");
    expect(overlay.querySelector("p")).toHaveTextContent("ॐ गणेशाय नमः");
    expect(overlay).toHaveTextContent("om ganeshaya namah");
    act(() => setTime(el(), 25));
    expect(screen.queryByTestId("mantra-overlay")).not.toBeInTheDocument();
  });

  it("the language toggle adds the English meaning and remembers the choice", async () => {
    const { el } = setup();
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    act(() => setTime(el(), 12));
    expect(await screen.findByTestId("mantra-overlay")).toHaveTextContent(
      "Salutations to Ganesha",
    );
    await userEvent.click(screen.getByRole("button", { name: /Mantra language/ }));
    expect(screen.getByTestId("mantra-overlay")).not.toHaveTextContent(
      "Salutations to Ganesha",
    );
    expect(window.localStorage.getItem("library.mantraLanguage")).toBe("hi");
  });

  it("highlights the current step and seeks when one is tapped", async () => {
    const { el } = setup();
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    act(() => setTime(el(), 70));
    const list = screen.getByTestId("step-list");
    expect(within(list).getByText("Aarti").closest("button")).toHaveAttribute(
      "aria-current",
      "step",
    );
    await userEvent.click(within(list).getByText("Sankalp"));
    expect(el().currentTime).toBe(0);
    await userEvent.click(within(list).getByText("Aarti"));
    expect(el().currentTime).toBe(60);
  });

  it("keyboard: Shift+Right jumps to the next step, Right seeks 5 s", async () => {
    const { el } = setup();
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    const group = screen.getByRole("group", { name: "Video player" });
    group.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(el().currentTime).toBe(60);
    await userEvent.keyboard("{ArrowRight}");
    expect(el().currentTime).toBe(65);
  });

  it("saves progress at most every 10 s, and on pause", async () => {
    const t = { now: 0 };
    const api = makeApi();
    const view = renderWithIntl(
      <VideoPlayerSection
        video={video()}
        api={api as never}
        loadHls={fakeHlsLoader}
        now={() => t.now}
      />,
    );
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    const el = view.container.querySelector("video") as HTMLVideoElement;
    act(() => setTime(el, 1));
    expect(api.saveProgress).toHaveBeenCalledTimes(1);
    t.now = 4000;
    act(() => setTime(el, 5));
    expect(api.saveProgress).toHaveBeenCalledTimes(1);
    t.now = 10_500;
    act(() => setTime(el, 11));
    expect(api.saveProgress).toHaveBeenCalledTimes(2);
    expect(api.saveProgress).toHaveBeenLastCalledWith("ganesh-puja", {
      positionMs: 11_000,
      durationMs: 600_000,
      completed: false,
    });
    t.now = 11_000;
    (el as unknown as { _t: number })._t = 30;
    act(() => void el.dispatchEvent(new Event("pause")));
    expect(api.saveProgress).toHaveBeenCalledTimes(3);
  });

  it("does not save progress when signed out", async () => {
    session.status = "anonymous";
    const api = makeApi({
      playback: vi.fn().mockResolvedValue(answer({ access: "free" })),
    });
    const { el } = setup(api);
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    act(() => setTime(el(), 30));
    expect(api.saveProgress).not.toHaveBeenCalled();
    expect(
      within(screen.getByTestId("bookmarks-panel")).getByRole("link"),
    ).toBeInTheDocument();
  });
});

describe("end screen", () => {
  it("after the video ends: the upsell hooks and next videos", async () => {
    const api = makeApi({
      related: vi.fn().mockResolvedValue({
        items: [
          {
            slug: "next-one",
            titleEn: "Next One",
            titleHi: "",
            posterUrl: null,
            durationSeconds: 300,
            difficulty: "beginner",
            access: "free",
          },
        ],
        upsell: {
          bookLive: { pujaTypeSlug: "ganesh-puja" },
          samagri: { pujaTypeSlug: "ganesh-puja" },
        },
      }),
    });
    const { el } = setup(api);
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    act(() => void el().dispatchEvent(new Event("ended")));
    const end = await screen.findByTestId("end-screen");
    expect(await within(end).findByTestId("upsell-live")).toBeInTheDocument();
    expect(
      within(end).getByRole("link", { name: "Book a live session" }),
    ).toHaveAttribute("href", "/pujas/ganesh-puja/book");
    expect(within(end).getByRole("link", { name: "Order samagri" })).toBeInTheDocument();
    expect(within(end).getByRole("link", { name: "Next One" })).toHaveAttribute(
      "href",
      "/library/next-one",
    );
  });

  it("omits absent hooks", async () => {
    const { el, api } = setup();
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    act(() => void el().dispatchEvent(new Event("ended")));
    const end = await screen.findByTestId("end-screen");
    await waitFor(() => expect(api.related).toHaveBeenCalledWith("ganesh-puja"));
    expect(within(end).queryByTestId("upsell-live")).not.toBeInTheDocument();
    expect(within(end).queryByTestId("upsell-samagri")).not.toBeInTheDocument();
  });
});

describe("bookmarks", () => {
  it("lists, adds, jumps and deletes", async () => {
    const api = makeApi({
      bookmarks: vi
        .fn()
        .mockResolvedValue({
          items: [{ id: "b1", positionMs: 90_000, label: "Aarti start" }],
        }),
      addBookmark: vi
        .fn()
        .mockResolvedValue({ id: "b2", positionMs: 5_000, label: "Intro" }),
    });
    const { el } = setup(api);
    await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
    const panel = screen.getByTestId("bookmarks-panel");
    expect(await within(panel).findByText("Aarti start")).toBeInTheDocument();
    act(() => setTime(el(), 5));
    await userEvent.type(within(panel).getByLabelText("Bookmark note"), "Intro");
    await userEvent.click(
      within(panel).getByRole("button", { name: "Bookmark at 0:05" }),
    );
    expect(api.addBookmark).toHaveBeenCalledWith("ganesh-puja", {
      positionMs: 5000,
      label: "Intro",
    });
    expect(await within(panel).findByText("Intro")).toBeInTheDocument();
    await userEvent.click(within(panel).getByText("Aarti start"));
    expect(el().currentTime).toBe(90);
    await userEvent.click(
      within(panel).getByRole("button", { name: "Delete bookmark at 1:30" }),
    );
    expect(api.removeBookmark).toHaveBeenCalledWith("ganesh-puja", "b1");
    await waitFor(() =>
      expect(within(panel).queryByText("Aarti start")).not.toBeInTheDocument(),
    );
  });
});
