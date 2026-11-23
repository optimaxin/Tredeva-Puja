import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { TransitionPanel } from "./transition-panel";

const NOW = () => new Date("2026-11-24T10:00:00Z");

function setup(
  status: Parameters<typeof TransitionPanel>[0]["status"],
  extra: Partial<Parameters<typeof TransitionPanel>[0]> = {},
) {
  const onSubmit = vi.fn(async () => true);
  renderWithIntl(
    <TransitionPanel status={status} onSubmit={onSubmit} now={NOW} {...extra} />,
  );
  return { onSubmit, user: userEvent.setup() };
}

describe("TransitionPanel", () => {
  it("shows only the legal actions for the status", () => {
    setup("documents_submitted");
    expect(screen.getByRole("button", { name: "Request changes" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Schedule interview" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("shows a message when nothing can be done", () => {
    setup("deactivated");
    expect(
      screen.getByText("No actions are available at this stage."),
    ).toBeInTheDocument();
  });

  it("blocks reject without a note and sends nothing", async () => {
    const { onSubmit, user } = setup("trial_puja");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Add a note for this action.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends reject with the note and closes the form on success", async () => {
    const { onSubmit, user } = setup("trial_puja");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(screen.getByLabelText(/^Note/), "Trial puja was not satisfactory");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmit).toHaveBeenCalledWith({
      action: "reject",
      note: "Trial puja was not satisfactory",
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument(),
    );
  });

  it("approve needs no note", async () => {
    const { onSubmit, user } = setup("trial_puja");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmit).toHaveBeenCalledWith({ action: "approve" });
  });

  it("interview scheduling needs a future time and an https link", async () => {
    const { onSubmit, user } = setup("documents_submitted");
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(
      await screen.findByText("Choose the interview date and time."),
    ).toBeInTheDocument();
    expect(screen.getByText("Add the meeting link.")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Interview date and time/), "2026-11-24T09:00");
    await user.type(screen.getByLabelText(/Meeting link/), "http://meet.example/x");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Choose a time in the future.")).toBeInTheDocument();
    expect(
      screen.getByText("Enter a link that starts with https://"),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("schedules with an ISO time and the trimmed link", async () => {
    const { onSubmit, user } = setup("documents_submitted");
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    await user.type(screen.getByLabelText(/Interview date and time/), "2026-11-25T09:00");
    await user.type(
      screen.getByLabelText(/Meeting link/),
      "https://meet.google.com/abc-defg-hij",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const input = (onSubmit.mock.calls[0] as unknown as [Record<string, string>])[0];
    expect(input).toMatchObject({
      action: "schedule_interview",
      meetUrl: "https://meet.google.com/abc-defg-hij",
    });
    expect(input.scheduledAt).toMatch(/Z$/);
  });

  it("keeps the form open and shows the server error when the call fails", async () => {
    const onSubmit = vi.fn(async () => false);
    renderWithIntl(
      <TransitionPanel
        status="trial_puja"
        onSubmit={onSubmit}
        error="The pandit hasn’t finished training or acknowledging the required policies yet."
        now={NOW}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByRole("alert")).toHaveTextContent("hasn’t finished training");
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it("disables the actions while a request is running", () => {
    renderWithIntl(
      <TransitionPanel status="approved" onSubmit={vi.fn()} busy now={NOW} />,
    );
    expect(screen.getByRole("button", { name: "Suspend" })).toBeDisabled();
  });

  it("hides actions the person has no feature for", () => {
    // A reviewer (pandits.review) can reject but not approve.
    setup("trial_puja", { canPerform: (a) => a === "reject" });
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("explains when the status has actions but none are allowed", () => {
    setup("trial_puja", { canPerform: () => false });
    expect(
      screen.getByText("You don’t have permission to take actions on this application."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("keeps saying 'no actions' (not 'no permission') for a closed application", () => {
    setup("deactivated", { canPerform: () => false });
    expect(
      screen.getByText("No actions are available at this stage."),
    ).toBeInTheDocument();
  });
});
