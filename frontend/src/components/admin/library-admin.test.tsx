import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { AdminVideoDetail, AdminVideoRow } from "@/lib/library/types";
import type { XhrLike } from "@/lib/library/upload";
import { renderWithIntl } from "@/test/intl";

const push = vi.fn();
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/admin/library",
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { LibraryAdmin } from "./library-admin";
import { LibraryEditor } from "./library-editor";

const row = (over: Partial<AdminVideoRow> = {}): AdminVideoRow => ({
  id: "v1",
  slug: "ganesh",
  titleEn: "Ganesh Puja",
  titleHi: "",
  status: "draft",
  access: "free",
  difficulty: "beginner",
  durationSeconds: null,
  posterUrl: null,
  publishedAt: null,
  transcode: null,
  failureReason: null,
  updatedAt: "2026-11-30T10:00:00.000Z",
  ...over,
});
const detail = (over: Partial<AdminVideoDetail> = {}): AdminVideoDetail => ({
  ...row(),
  titleHi: "गणेश",
  descriptionEn: "d",
  descriptionHi: "d",
  deityId: null,
  pujaTypeId: null,
  festivalId: null,
  renditions: [],
  markers: { steps: [], mantras: [] },
  ...over,
});
const catalog = {
  deities: vi.fn().mockResolvedValue([{ id: "d1", nameEn: "Ganesha", nameHi: "गणेश" }]),
  festivals: vi.fn().mockResolvedValue([]),
  pujas: vi.fn().mockResolvedValue([]),
};

describe("LibraryAdmin", () => {
  it("lists videos with status badges and links to the editor", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({
        items: [
          row(),
          row({
            id: "v2",
            titleEn: "Two",
            status: "published",
            access: "premium",
            durationSeconds: 600,
          }),
        ],
        nextCursor: null,
      }),
      create: vi.fn(),
    };
    renderWithIntl(<LibraryAdmin api={api} catalog={catalog} />);
    const one = await screen.findByTestId("video-v1");
    expect(within(one).getByRole("link", { name: "Ganesh Puja" })).toHaveAttribute(
      "href",
      "/admin/library/v1",
    );
    expect(one).toHaveTextContent("Draft");
    expect(screen.getByTestId("video-v2")).toHaveTextContent("Published");
    expect(screen.getByTestId("video-v2")).toHaveTextContent("10 min");
  });

  it("filters by status", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      create: vi.fn(),
    };
    renderWithIntl(<LibraryAdmin api={api} catalog={catalog} />);
    await screen.findByTestId("library-admin-empty");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "failed");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "failed" }),
      ),
    );
  });

  it("creates a draft and opens the editor", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      create: vi.fn().mockResolvedValue(detail({ id: "new1" })),
    };
    renderWithIntl(<LibraryAdmin api={api} catalog={catalog} />);
    await userEvent.click(await screen.findByRole("button", { name: "New video" }));
    const form = screen.getByTestId("library-metadata-form");
    await userEvent.click(within(form).getByRole("button", { name: "Create draft" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Enter a title");
    await userEvent.type(within(form).getByLabelText("Title (English)"), "Lakshmi");
    await userEvent.click(within(form).getByRole("button", { name: "Create draft" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        expect.objectContaining({
          titleEn: "Lakshmi",
          difficulty: "beginner",
          access: "free",
        }),
      ),
    );
    expect(push).toHaveBeenCalledWith("/admin/library/new1");
  });
});

function fakeXhr() {
  const x: XhrLike & { headers: Record<string, string>; url?: string } = {
    headers: {},
    status: 200,
    upload: { onprogress: null },
    onload: null,
    onerror: null,
    onabort: null,
    open(_m, u) {
      x.url = u;
    },
    setRequestHeader(k, v) {
      x.headers[k] = v;
    },
    send() {},
    abort() {
      x.onabort?.();
    },
  };
  return x;
}

function editorApi(over: Record<string, unknown> = {}) {
  return {
    get: vi.fn().mockResolvedValue(detail()),
    update: vi.fn().mockResolvedValue(detail()),
    uploadUrl: vi
      .fn()
      .mockResolvedValue({ url: "https://r2.test/put", headers: {}, expiresAt: "x" }),
    confirmUpload: vi
      .fn()
      .mockResolvedValue(
        detail({
          status: "processing",
          transcode: {
            state: "queued",
            attempts: 0,
            lastError: null,
            startedAt: null,
            finishedAt: null,
          },
        }),
      ),
    retryTranscode: vi.fn().mockResolvedValue(detail({ status: "processing" })),
    saveMarkers: vi.fn(),
    uploadPoster: vi.fn(),
    publish: vi.fn(),
    unpublish: vi.fn(),
    ...over,
  };
}

describe("LibraryEditor: upload", () => {
  it("presigns, uploads straight to the presigned URL with progress, then confirms", async () => {
    const api = editorApi();
    const xhr = fakeXhr();
    const view = renderWithIntl(
      <LibraryEditor id="v1" api={api} catalog={catalog} createXhr={() => xhr} />,
    );
    const file = new File(["abc"], "puja.mp4", { type: "video/mp4" });
    await userEvent.upload(await screen.findByTestId("source-input"), file);
    await waitFor(() => expect(xhr.url).toBe("https://r2.test/put"));
    expect(api.uploadUrl).toHaveBeenCalledWith("v1", {
      contentType: "video/mp4",
      sizeBytes: 3,
    });
    expect(xhr.headers["Content-Type"]).toBe("video/mp4");
    act(() => xhr.upload.onprogress?.({ loaded: 1, total: 4, lengthComputable: true }));
    expect(view.container.querySelector("progress")).toHaveAttribute("value", "0.25");
    expect(screen.getByText(/puja\.mp4: 25%/)).toBeInTheDocument();
    expect(api.confirmUpload).not.toHaveBeenCalled();
    await act(async () => xhr.onload?.());
    await waitFor(() => expect(api.confirmUpload).toHaveBeenCalledWith("v1"));
    expect((await screen.findAllByText("Processing")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("transcode")).toHaveTextContent("Queued");
  });

  it("rejects an unsupported type before any request", async () => {
    const api = editorApi();
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    const input = await screen.findByTestId("source-input");
    // applyAccept: false so the browser-side filter does not hide the file from the handler.
    await userEvent.upload(
      input,
      new File(["x"], "a.mkv", { type: "video/x-matroska" }),
      { applyAccept: false },
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("not supported");
    expect(api.uploadUrl).not.toHaveBeenCalled();
  });

  it("shows the storage status when the PUT is refused, and does not confirm", async () => {
    const api = editorApi();
    const xhr = fakeXhr();
    renderWithIntl(
      <LibraryEditor id="v1" api={api} catalog={catalog} createXhr={() => xhr} />,
    );
    await userEvent.upload(
      await screen.findByTestId("source-input"),
      new File(["abc"], "p.mp4", { type: "video/mp4" }),
    );
    await waitFor(() => expect(xhr.url).toBeDefined());
    xhr.status = 403;
    await act(async () => xhr.onload?.());
    expect(await screen.findByRole("alert")).toHaveTextContent("status 403");
    expect(api.confirmUpload).not.toHaveBeenCalled();
  });

  it("maps the server's UPLOAD_TOO_LARGE answer", async () => {
    const api = editorApi({
      uploadUrl: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({ status: 413, code: "UPLOAD_TOO_LARGE", message: "x" }),
        ),
    });
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    await userEvent.upload(
      await screen.findByTestId("source-input"),
      new File(["abc"], "p.mp4", { type: "video/mp4" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "larger than the upload limit",
    );
  });
});

describe("LibraryEditor: transcode, poster, publish", () => {
  it("polls while processing and shows a failed encode with a retry", async () => {
    const processing = detail({
      status: "processing",
      transcode: {
        state: "running",
        attempts: 1,
        lastError: null,
        startedAt: null,
        finishedAt: null,
      },
    });
    const failed = detail({
      status: "failed",
      transcode: {
        state: "failed",
        attempts: 3,
        lastError: "ffmpeg exited 1",
        startedAt: null,
        finishedAt: null,
      },
    });
    const api = editorApi({
      get: vi.fn().mockResolvedValueOnce(processing).mockResolvedValue(failed),
    });
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} pollMs={20} />);
    expect(await screen.findByTestId("transcode")).toHaveTextContent(
      "Encoding: In progress",
    );
    await waitFor(() =>
      expect(screen.getByTestId("transcode")).toHaveTextContent("ffmpeg exited 1"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Retry encoding" }));
    expect(api.retryTranscode).toHaveBeenCalledWith("v1");
  });

  it("uploads a poster as the request body", async () => {
    const api = editorApi({
      uploadPoster: vi
        .fn()
        .mockResolvedValue(detail({ posterUrl: "https://cdn.test/p.jpg" })),
    });
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    const png = new File(["x"], "p.png", { type: "image/png" });
    await userEvent.upload(await screen.findByTestId("poster-input"), png);
    await waitFor(() => expect(api.uploadPoster).toHaveBeenCalledWith("v1", png));
    expect(await screen.findByAltText("Current poster")).toHaveAttribute(
      "src",
      "https://cdn.test/p.jpg",
    );
  });

  it("publish lists what is missing when the server says PUBLISH_REQUIREMENTS_UNMET", async () => {
    const api = editorApi({
      get: vi.fn().mockResolvedValue(detail({ status: "ready" })),
      publish: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 409,
            code: "PUBLISH_REQUIREMENTS_UNMET",
            message: "x",
            details: { missing: ["poster", "steps"] },
          }),
        ),
    });
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    await userEvent.click(await screen.findByRole("button", { name: "Publish video" }));
    const missing = await screen.findByTestId("missing");
    expect(missing).toHaveTextContent("A poster image");
    expect(missing).toHaveTextContent("At least one step marker");
  });

  it("publishes a ready video and offers to unpublish it", async () => {
    const api = editorApi({
      get: vi.fn().mockResolvedValue(detail({ status: "ready" })),
      publish: vi.fn().mockResolvedValue(detail({ status: "published" })),
      unpublish: vi.fn().mockResolvedValue(detail({ status: "ready" })),
    });
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    await userEvent.click(await screen.findByRole("button", { name: "Publish video" }));
    await userEvent.click(await screen.findByRole("button", { name: "Unpublish video" }));
    expect(api.unpublish).toHaveBeenCalledWith("v1");
  });

  it("publishing is disabled until the video is ready", async () => {
    renderWithIntl(<LibraryEditor id="v1" api={editorApi()} catalog={catalog} />);
    expect(await screen.findByRole("button", { name: "Publish video" })).toBeDisabled();
  });
});

describe("LibraryEditor: markers", () => {
  const withDuration = () =>
    editorApi({
      get: vi.fn().mockResolvedValue(detail({ status: "ready", durationSeconds: 600 })),
    });

  it("validates overlaps client-side, blocks the save, then saves the whole set", async () => {
    const api = withDuration();
    api.saveMarkers.mockResolvedValue(
      detail({
        status: "ready",
        durationSeconds: 600,
        markers: {
          steps: [{ id: "s", startMs: 0, titleEn: "A", titleHi: "क" }],
          mantras: [],
        },
      }),
    );
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    const editor = await screen.findByTestId("markers-editor");
    await userEvent.click(within(editor).getByRole("button", { name: "Add mantra" }));
    await userEvent.click(within(editor).getByRole("button", { name: "Add mantra" }));
    const rows = [
      within(editor).getByTestId("marker-mantra-0"),
      within(editor).getByTestId("marker-mantra-1"),
    ];
    const fill = async (row: HTMLElement, start: string, end: string) => {
      await userEvent.type(within(row).getByLabelText("Starts at"), start);
      await userEvent.type(within(row).getByLabelText("Ends at"), end);
      await userEvent.type(within(row).getByLabelText("Mantra (Devanagari)"), "ॐ");
    };
    await fill(rows[0]!, "0:10", "0:30");
    await fill(rows[1]!, "0:20", "0:40");
    expect(rows[0]).toHaveTextContent("overlaps another marker");
    expect(rows[1]).toHaveTextContent("overlaps another marker");
    expect(within(editor).getByRole("button", { name: "Save markers" })).toBeDisabled();
    expect(editor).toHaveTextContent("Fix");
    // Fix the overlap: the second starts when the first ends.
    const start2 = within(rows[1]!).getByLabelText("Starts at");
    await userEvent.clear(start2);
    await userEvent.type(start2, "0:30");
    expect(rows[1]).not.toHaveTextContent("overlaps");
    // A step is needed for the title fields too; add a step.
    await userEvent.click(within(editor).getByRole("button", { name: "Add step" }));
    const step = within(editor).getByTestId("marker-step-0");
    await userEvent.type(within(step).getByLabelText("Starts at"), "0:00");
    await userEvent.type(within(step).getByLabelText("Title (Hindi)"), "क");
    await userEvent.type(within(step).getByLabelText("Title (English)"), "A");
    const save = within(editor).getByRole("button", { name: "Save markers" });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() => expect(api.saveMarkers).toHaveBeenCalledTimes(1));
    const [id, body] = api.saveMarkers.mock.calls[0]!;
    expect(id).toBe("v1");
    expect(
      body.map((m: { kind: string; startMs: number }) => [m.kind, m.startMs]),
    ).toEqual([
      ["step", 0],
      ["mantra", 10_000],
      ["mantra", 30_000],
    ]);
    expect(await screen.findByText("Markers saved.")).toBeInTheDocument();
  });

  it("flags a start past the end of the video", async () => {
    renderWithIntl(<LibraryEditor id="v1" api={withDuration()} catalog={catalog} />);
    const editor = await screen.findByTestId("markers-editor");
    await userEvent.click(within(editor).getByRole("button", { name: "Add step" }));
    const step = within(editor).getByTestId("marker-step-0");
    await userEvent.type(within(step).getByLabelText("Starts at"), "11:00");
    expect(step).toHaveTextContent("past the end of the video");
  });

  it("shows the server's MARKERS_INVALID message when it still refuses", async () => {
    const api = withDuration();
    api.saveMarkers.mockRejectedValue(
      new IdentityApiError({ status: 422, code: "MARKERS_INVALID", message: "x" }),
    );
    renderWithIntl(<LibraryEditor id="v1" api={api} catalog={catalog} />);
    const editor = await screen.findByTestId("markers-editor");
    await userEvent.click(within(editor).getByRole("button", { name: "Add step" }));
    const step = within(editor).getByTestId("marker-step-0");
    await userEvent.type(within(step).getByLabelText("Starts at"), "0:05");
    await userEvent.type(within(step).getByLabelText("Title (Hindi)"), "क");
    await userEvent.type(within(step).getByLabelText("Title (English)"), "A");
    await userEvent.click(within(editor).getByRole("button", { name: "Save markers" }));
    expect(await within(editor).findByRole("alert")).toHaveTextContent(
      "markers are not valid",
    );
  });
});
