import { describe, expect, it } from "vitest";
import { isDirectVideo, toAnswers, unansweredCount } from "./training";

describe("training helpers", () => {
  it("detects direct video files only", () => {
    expect(isDirectVideo("https://cdn.example.test/a/intro.mp4")).toBe(true);
    expect(isDirectVideo("https://cdn.example.test/a/intro.webm?x=1")).toBe(true);
    expect(isDirectVideo("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isDirectVideo("https://cdn.example.test/stream.m3u8")).toBe(false);
    expect(isDirectVideo("nonsense")).toBe(false);
  });

  it("counts unanswered questions (option 0 counts as answered)", () => {
    const qs = [
      { id: "a", text: "", options: [] },
      { id: "b", text: "", options: [] },
    ];
    expect(unansweredCount(qs, {})).toBe(2);
    expect(unansweredCount(qs, { a: 0 })).toBe(1);
    expect(unansweredCount(qs, { a: 0, b: 2 })).toBe(0);
  });

  it("serialises answers for the API", () => {
    expect(toAnswers({ a: 1, b: 0 })).toEqual([
      { questionId: "a", optionIndex: 1 },
      { questionId: "b", optionIndex: 0 },
    ]);
  });
});
