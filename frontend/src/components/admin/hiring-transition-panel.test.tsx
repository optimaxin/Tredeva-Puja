import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { HiringTransitionPanel } from "./hiring-transition-panel";

const now = () => new Date("2026-11-23T10:00:00Z");

describe("HiringTransitionPanel", () => {
  it("shows one button per legal action", () => {
    renderWithIntl(
      <HiringTransitionPanel status="submitted" onSubmit={vi.fn()} now={now} />,
    );
    expect(screen.getByRole("button", { name: "Request changes" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Schedule interview" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark passed" })).not.toBeInTheDocument();
  });

  it("hides the actions, with a clear reason, without hiring.review", () => {
    renderWithIntl(
      <HiringTransitionPanel status="submitted" allowed={false} onSubmit={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(screen.getByText(/don’t have permission/)).toBeInTheDocument();
  });

  it("says so when the stage has no actions", () => {
    renderWithIntl(<HiringTransitionPanel status="account_created" onSubmit={vi.fn()} />);
    expect(
      screen.getByText("No actions are available at this stage."),
    ).toBeInTheDocument();
  });

  it("will not reject without a note", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    renderWithIntl(
      <HiringTransitionPanel status="submitted" onSubmit={onSubmit} now={now} />,
    );
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Add a note for this action.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Note/), "Documents do not match");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmit).toHaveBeenCalledWith({
      action: "reject",
      note: "Documents do not match",
    });
  });

  it("schedules an interview with a future time and an https link", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    renderWithIntl(
      <HiringTransitionPanel
        status="submitted"
        onSubmit={onSubmit}
        now={now}
        defaultMeetUrl="http://insecure.example"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(
      await screen.findByText("Choose the interview date and time."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter a link that starts with https://"),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Interview date and time/), "2026-12-01T10:00");
    await user.clear(screen.getByLabelText(/Meeting link/));
    await user.type(screen.getByLabelText(/Meeting link/), "https://meet.google.com/abc");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      action: "schedule_interview",
      meetUrl: "https://meet.google.com/abc",
    });
  });
});
