import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as PanditModule from "@/lib/api/pandit";
import type { PolicyView, TrainingModuleView, TrainingOverview } from "@/lib/api/pandit";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  getTraining: vi.fn(),
  getQuiz: vi.fn(),
  completeVideo: vi.fn(),
  submitQuiz: vi.fn(),
  acknowledgePolicy: vi.fn(),
}));
vi.mock("@/lib/api/pandit", async (importOriginal) => ({
  ...(await importOriginal<typeof PanditModule>()),
  panditApi: api,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children?: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/pandit/training",
  useRouter: () => ({ push: vi.fn() }),
}));

import { TrainingView } from "./training-view";

const mod = (over: Partial<TrainingModuleView> = {}): TrainingModuleView => ({
  id: "m1",
  slug: "basics",
  title: "Code of conduct basics",
  description: null,
  videoUrl: "https://www.youtube.com/watch?v=abc",
  required: true,
  position: 1,
  videoCompleted: false,
  quiz: {
    questionCount: 2,
    passPercent: 70,
    attempts: 0,
    passed: false,
    bestScorePercent: null,
  },
  ...over,
});

const policy = (over: Partial<PolicyView> = {}): PolicyView => ({
  id: "pol1",
  kind: "pandit_agreement",
  version: 1,
  title: "Pandit agreement",
  bodyMarkdown: "Be kind.\nBe punctual.",
  required: true,
  acknowledgedAt: null,
  ...over,
});

const overview = (over: Partial<TrainingOverview> = {}): TrainingOverview => ({
  modules: [mod()],
  policies: [policy()],
  prerequisitesMet: false,
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("TrainingView", () => {
  it("locks the quiz until the video is marked watched", async () => {
    api.getTraining.mockResolvedValue(overview());
    renderWithIntl(<TrainingView />);
    expect(await screen.findByText("Code of conduct basics")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start quiz" })).toBeDisabled();
    expect(screen.getByText("Required training is not complete yet")).toBeInTheDocument();
  });

  it("marks the video watched and refreshes", async () => {
    api.getTraining
      .mockResolvedValueOnce(overview())
      .mockResolvedValueOnce(overview({ modules: [mod({ videoCompleted: true })] }));
    api.completeVideo.mockResolvedValue(mod({ videoCompleted: true }));
    renderWithIntl(<TrainingView />);
    await userEvent.click(
      await screen.findByRole("button", { name: "I’ve watched this video" }),
    );
    expect(api.completeVideo).toHaveBeenCalledWith("m1");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start quiz" })).toBeEnabled(),
    );
  });

  it("needs every question answered, then submits the answers and shows the result", async () => {
    api.getTraining.mockResolvedValue(
      overview({ modules: [mod({ videoCompleted: true })] }),
    );
    api.getQuiz.mockResolvedValue([
      { id: "q1", text: "First?", options: ["Yes", "No"] },
      { id: "q2", text: "Second?", options: ["A", "B"] },
    ]);
    api.submitQuiz.mockResolvedValue({ scorePercent: 100, passed: true, attempts: 1 });
    renderWithIntl(<TrainingView />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Start quiz" }));
    const submit = await screen.findByRole("button", { name: "Submit answers" });
    expect(submit).toBeDisabled();
    expect(screen.getByText("2 questions unanswered")).toBeInTheDocument();

    const [first] = screen.getAllByRole("radio", { name: "Yes" });
    await user.click(first);
    await user.click(screen.getByRole("radio", { name: "A" }));
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(api.submitQuiz).toHaveBeenCalledWith("m1", [
      { questionId: "q1", optionIndex: 0 },
      { questionId: "q2", optionIndex: 0 },
    ]);
    expect(
      await screen.findByText("Well done! You scored 100% and passed."),
    ).toBeInTheDocument();
  });

  it("shows a translated error when attempts are exhausted", async () => {
    const { IdentityApiError } = await import("@/lib/api/identity");
    api.getTraining.mockResolvedValue(
      overview({ modules: [mod({ videoCompleted: true })] }),
    );
    api.getQuiz.mockResolvedValue([{ id: "q1", text: "First?", options: ["Yes", "No"] }]);
    api.submitQuiz.mockRejectedValue(
      new IdentityApiError({
        status: 429,
        code: "QUIZ_ATTEMPTS_EXHAUSTED",
        message: "x",
      }),
    );
    renderWithIntl(<TrainingView />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Start quiz" }));
    await user.click(await screen.findByRole("radio", { name: "Yes" }));
    await user.click(screen.getByRole("button", { name: "Submit answers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("used all attempts");
  });

  it("acknowledges a policy", async () => {
    api.getTraining
      .mockResolvedValueOnce(overview())
      .mockResolvedValueOnce(
        overview({ policies: [policy({ acknowledgedAt: "2026-11-24T05:00:00Z" })] }),
      );
    api.acknowledgePolicy.mockResolvedValue(
      policy({ acknowledgedAt: "2026-11-24T05:00:00Z" }),
    );
    renderWithIntl(<TrainingView />);
    await userEvent.click(
      await screen.findByRole("button", { name: "I have read and agree" }),
    );
    expect(api.acknowledgePolicy).toHaveBeenCalledWith("pol1");
    await waitFor(() => expect(screen.getByText(/Acknowledged/)).toBeInTheDocument());
    expect(
      screen.queryByRole("button", { name: "I have read and agree" }),
    ).not.toBeInTheDocument();
  });
});
