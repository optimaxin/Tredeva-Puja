import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./markdown-lite";

describe("parseInline", () => {
  it("splits bold and italic runs", () => {
    expect(parseInline("a **b** c *d*")).toEqual([
      { text: "a " },
      { text: "b", bold: true },
      { text: " c " },
      { text: "d", italic: true },
    ]);
  });
  it("leaves unbalanced markers as text", () => {
    expect(parseInline("2 * 3 and **open")).toEqual([{ text: "2 * 3 and **open" }]);
  });
  it("never turns markup into anything but text", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([
      { text: "<script>alert(1)</script>" },
    ]);
  });
  it("returns one empty run for an empty string", () => {
    expect(parseInline("")).toEqual([{ text: "" }]);
  });
});

describe("parseMarkdown", () => {
  it("parses headings, lists and paragraphs", () => {
    const blocks = parseMarkdown(
      "# Title\n\nFirst line\nsecond line\n\n- one\n- **two**\n\n### Small",
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "list",
      "heading",
    ]);
    expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
    expect(blocks[1]).toMatchObject({ type: "paragraph" });
    expect((blocks[1] as { lines: unknown[] }).lines).toHaveLength(2);
    expect((blocks[2] as { items: unknown[] }).items).toHaveLength(2);
    expect(blocks[3]).toMatchObject({ level: 3 });
  });

  it("handles Windows line endings and * bullets", () => {
    const blocks = parseMarkdown("* a\r\n* b\r\n");
    expect(blocks).toHaveLength(1);
    expect((blocks[0] as { items: unknown[] }).items).toHaveLength(2);
  });

  it("returns nothing for blank input", () => {
    expect(parseMarkdown("  \n\n ")).toEqual([]);
  });

  it("four hashes are plain text, not a heading", () => {
    expect(parseMarkdown("#### x")[0]).toMatchObject({ type: "paragraph" });
  });
});
