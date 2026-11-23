import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TrainingModule from "@/lib/api/admin-training";
import type { AdminTrainingModule } from "@/lib/api/admin-training";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/lib/api/admin-training", async (importOriginal) => ({
  ...(await importOriginal<typeof TrainingModule>()),
  adminTrainingApi: api,
}));

import { TrainingAdmin } from "./training-admin";

const mod = (over: Partial<AdminTrainingModule> = {}): AdminTrainingModule => ({
  id: "m1",
  slug: "welcome",
  titleEn: "Welcome",
  titleHi: "स्वागत",
  descriptionEn: null,
  descriptionHi: null,
  videoUrl: "https://v.example.com/welcome.mp4",
  required: true,
  position: 1,
  passPercent: 70,
  quiz: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([mod()]);
});

async function openNew(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByTestId("module-welcome");
  await user.click(screen.getByRole("button", { name: /New module/ }));
  return screen.findByRole("heading", { name: "New training module" });
}

describe("TrainingAdmin list", () => {
  it("shows modules with their quiz and required state", async () => {
    api.list.mockResolvedValue([
      mod({
        quiz: [
          {
            id: "q1",
            text: { en: "Q" },
            options: [{ en: "A" }, { en: "B" }],
            correctIndex: 0,
          },
        ],
      }),
      mod({
        id: "m2",
        slug: "extra",
        titleEn: "Extra",
        titleHi: null,
        required: false,
        position: 2,
      }),
    ]);
    renderWithIntl(<TrainingAdmin />);
    const welcome = await screen.findByTestId("module-welcome");
    expect(within(welcome).getByText("Required")).toBeInTheDocument();
    expect(within(welcome).getByText("1 question")).toBeInTheDocument();
    expect(within(welcome).getByText("Pass at 70%")).toBeInTheDocument();
    const extra = screen.getByTestId("module-extra");
    expect(within(extra).getByText("Optional")).toBeInTheDocument();
    expect(within(extra).getByText("Video only")).toBeInTheDocument();
  });

  it("empty state and error state", async () => {
    api.list.mockResolvedValueOnce([]);
    const { unmount } = renderWithIntl(<TrainingAdmin />);
    expect(await screen.findByText(/No training modules yet/)).toBeInTheDocument();
    unmount();
    api.list.mockRejectedValueOnce(
      new IdentityApiError({
        status: 403,
        code: "FORBIDDEN",
        message: "x",
        details: { required: ["training.manage"] },
      }),
    );
    renderWithIntl(<TrainingAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You don’t have access to this. It needs: Manage training content.",
    );
  });
});

describe("TrainingAdmin create", () => {
  it("shows every problem and sends nothing when the form is empty", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await openNew(user);
    await user.click(screen.getByRole("button", { name: "Create module" }));
    expect(screen.getByText("Enter a short name.")).toBeInTheDocument();
    expect(screen.getByText("Enter an English title.")).toBeInTheDocument();
    expect(screen.getByText("Enter the video link.")).toBeInTheDocument();
    expect(screen.getByText("Please fix the highlighted fields.")).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });

  it("creates a video-only module", async () => {
    api.create.mockResolvedValue(mod({ id: "m9", slug: "intro", titleEn: "Intro" }));
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await openNew(user);
    await user.type(screen.getByLabelText(/Short name/), "intro");
    await user.type(screen.getByLabelText(/Title \(English\)/), "Intro");
    await user.type(
      screen.getByLabelText(/Video link/),
      "https://v.example.com/intro.mp4",
    );
    await user.click(screen.getByRole("button", { name: "Create module" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        slug: "intro",
        titleEn: "Intro",
        videoUrl: "https://v.example.com/intro.mp4",
        required: true,
        position: 2,
        passPercent: 70,
        quiz: null,
      }),
    );
    expect(await screen.findByText("“Intro” was created.")).toBeInTheDocument();
  });

  it("creates a module with a quiz including the chosen correct answer", async () => {
    api.create.mockResolvedValue(mod({ id: "m9", titleEn: "Quizzed" }));
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await openNew(user);
    await user.type(screen.getByLabelText(/Short name/), "quizzed");
    await user.type(screen.getByLabelText(/Title \(English\)/), "Quizzed");
    await user.type(screen.getByLabelText(/Video link/), "https://v.example.com/q.mp4");
    await user.click(screen.getByRole("checkbox", { name: "This module has a quiz" }));
    const q = await screen.findByTestId("question-0");
    await user.type(within(q).getByLabelText(/Question 1 \(English\)/), "Be punctual?");
    await user.type(within(q).getByLabelText(/Answer 1 \(English\)/), "Yes");
    await user.type(within(q).getByLabelText(/Answer 2 \(English\)/), "No");
    await user.click(within(q).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("button", { name: "Create module" }));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0]![0]).toMatchObject({
      quiz: [
        {
          id: "q1",
          text: { en: "Be punctual?" },
          options: [{ en: "Yes" }, { en: "No" }],
          correctIndex: 0,
        },
      ],
    });
  });

  it("blocks a quiz with no correct answer chosen", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await openNew(user);
    await user.type(screen.getByLabelText(/Short name/), "quizzed");
    await user.type(screen.getByLabelText(/Title \(English\)/), "Quizzed");
    await user.type(screen.getByLabelText(/Video link/), "https://v.example.com/q.mp4");
    await user.click(screen.getByRole("checkbox", { name: "This module has a quiz" }));
    const q = await screen.findByTestId("question-0");
    await user.type(within(q).getByLabelText(/Question 1 \(English\)/), "Be punctual?");
    await user.type(within(q).getByLabelText(/Answer 1 \(English\)/), "Yes");
    await user.type(within(q).getByLabelText(/Answer 2 \(English\)/), "No");
    await user.click(screen.getByRole("button", { name: "Create module" }));
    expect(within(q).getByText("Choose the correct answer.")).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });

  it("says when the short name is taken", async () => {
    api.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "SLUG_TAKEN", message: "x" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await openNew(user);
    await user.type(screen.getByLabelText(/Short name/), "welcome");
    await user.type(screen.getByLabelText(/Title \(English\)/), "Again");
    await user.type(screen.getByLabelText(/Video link/), "https://v.example.com/a.mp4");
    await user.click(screen.getByRole("button", { name: "Create module" }));
    expect(
      await screen.findByText("Another module already uses this short name."),
    ).toBeInTheDocument();
  });
});

describe("TrainingAdmin edit and delete", () => {
  it("edits without sending the short name, and shows it as locked", async () => {
    api.update.mockResolvedValue(mod({ titleEn: "Welcome!" }));
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    await screen.findByTestId("module-welcome");
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    const slug = await screen.findByLabelText(/Short name/);
    expect(slug).toHaveAttribute("readonly");
    const title = screen.getByLabelText(/Title \(English\)/);
    await user.clear(title);
    await user.type(title, "Welcome!");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.update).toHaveBeenCalled());
    const [id, body] = api.update.mock.calls[0]!;
    expect(id).toBe("m1");
    expect(body).toMatchObject({ titleEn: "Welcome!", quiz: null });
    expect(body).not.toHaveProperty("slug");
  });

  it("asks before deleting, then soft-deletes and reloads", async () => {
    api.remove.mockResolvedValue(undefined);
    api.list.mockResolvedValueOnce([mod()]).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    renderWithIntl(<TrainingAdmin />);
    const card = await screen.findByTestId("module-welcome");
    await user.click(within(card).getByRole("button", { name: /Delete/ }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(within(card).getByText("Delete “Welcome”?")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("m1"));
    expect(await screen.findByText("“Welcome” was deleted.")).toBeInTheDocument();
    expect(await screen.findByText(/No training modules yet/)).toBeInTheDocument();
  });
});
