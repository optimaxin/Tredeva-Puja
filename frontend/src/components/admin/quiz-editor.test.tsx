import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  emptyQuestion,
  MAX_OPTIONS,
  validateQuestion,
  type QuestionForm,
} from "@/lib/admin/training-form";
import { renderWithIntl } from "@/test/intl";
import { QuizEditor } from "./quiz-editor";

function Harness({
  initial = [emptyQuestion([])],
  showErrors = false,
}: {
  initial?: QuestionForm[];
  showErrors?: boolean;
}) {
  const [questions, setQuestions] = useState(initial);
  const errors = showErrors
    ? questions.map((q, i) => validateQuestion(q, i, questions))
    : [];
  return (
    <>
      <QuizEditor questions={questions} onChange={setQuestions} errors={errors} />
      <output data-testid="state">{JSON.stringify(questions)}</output>
    </>
  );
}

const state = (): QuestionForm[] =>
  JSON.parse(screen.getByTestId("state").textContent ?? "[]") as QuestionForm[];

describe("QuizEditor", () => {
  it("starts with two blank answers and nothing marked correct", () => {
    renderWithIntl(<Harness />);
    const q = screen.getByTestId("question-0");
    expect(within(q).getAllByRole("radio")).toHaveLength(2);
    for (const radio of within(q).getAllByRole("radio")) expect(radio).not.toBeChecked();
  });

  it("picks exactly one correct answer", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    const q = screen.getByTestId("question-0");
    const [a, b] = within(q).getAllByRole("radio");
    await user.click(a!);
    expect(state()[0]?.correctIndex).toBe(0);
    await user.click(b!);
    expect(state()[0]?.correctIndex).toBe(1);
    expect(a).not.toBeChecked();
    expect(b).toBeChecked();
  });

  it("edits English and Hindi text of the question and its answers", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    const q = screen.getByTestId("question-0");
    await user.type(within(q).getByLabelText(/Question 1 \(English\)/), "Who?");
    await user.type(within(q).getByLabelText(/Question 1 \(Hindi\)/), "कौन?");
    await user.type(within(q).getByLabelText(/Answer 1 \(English\)/), "Ram");
    await user.type(within(q).getByLabelText(/Answer 1 \(Hindi\)/), "राम");
    expect(state()[0]).toMatchObject({
      textEn: "Who?",
      textHi: "कौन?",
      options: [
        { en: "Ram", hi: "राम" },
        { en: "", hi: "" },
      ],
    });
  });

  it("adds answers up to six, and removing keeps the correct one pointing at the same answer", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    const q = screen.getByTestId("question-0");
    const add = within(q).getByRole("button", { name: /Add answer/ });
    for (let i = 0; i < 6; i += 1) await user.click(add);
    expect(state()[0]?.options).toHaveLength(MAX_OPTIONS);
    expect(add).toBeDisabled();

    await user.click(within(q).getAllByRole("radio")[3]!);
    await user.click(
      within(q).getByRole("button", { name: "Remove answer 1 of question 1" }),
    );
    expect(state()[0]?.options).toHaveLength(5);
    expect(state()[0]?.correctIndex).toBe(2);
  });

  it("cannot remove the second-to-last answer: two are the minimum", () => {
    renderWithIntl(<Harness />);
    const q = screen.getByTestId("question-0");
    expect(
      within(q).getByRole("button", { name: "Remove answer 1 of question 1" }),
    ).toBeDisabled();
  });

  it("adds and removes questions with fresh ids", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.click(screen.getByRole("button", { name: "Add question" }));
    expect(state().map((q) => q.id)).toEqual(["q1", "q2"]);
    await user.click(
      within(screen.getByTestId("question-0")).getByRole("button", {
        name: /Remove question/,
      }),
    );
    expect(state().map((q) => q.id)).toEqual(["q2"]);
    await user.click(screen.getByRole("button", { name: "Add question" }));
    expect(state().map((q) => q.id)).toEqual(["q2", "q3"]);
  });

  it("shows what is wrong with a question, each in plain words", () => {
    renderWithIntl(<Harness showErrors />);
    const q = screen.getByTestId("question-0");
    expect(within(q).getByText("Enter the question in English.")).toBeInTheDocument();
    expect(within(q).getAllByText("Enter this answer in English.")).toHaveLength(2);
    expect(within(q).getByText("Choose the correct answer.")).toBeInTheDocument();
  });

  it("a complete question shows no errors", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness showErrors />);
    const q = screen.getByTestId("question-0");
    await user.type(within(q).getByLabelText(/Question 1 \(English\)/), "Who?");
    await user.type(within(q).getByLabelText(/Answer 1 \(English\)/), "A");
    await user.type(within(q).getByLabelText(/Answer 2 \(English\)/), "B");
    await user.click(within(q).getAllByRole("radio")[1]!);
    expect(within(q).queryByRole("alert")).not.toBeInTheDocument();
  });
});
