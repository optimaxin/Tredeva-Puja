/**
 * A deliberately tiny, safe markdown subset for policy text: `#`/`##`/`###` headings, `-`/`*`
 * bullet lists, blank-line separated paragraphs (single newlines become line breaks), and
 * `**bold**` / `*italic*` inline. No HTML, no links, no images: the output is plain data that
 * the renderer turns into React elements, so nothing in a policy can inject markup.
 */
export type Inline = { text: string; bold?: boolean; italic?: boolean };

export type Block =
  | { type: "heading"; level: 1 | 2 | 3; content: Inline[] }
  | { type: "list"; items: Inline[][] }
  | { type: "paragraph"; lines: Inline[][] };

/** Splits `**bold**` and `*italic*` runs. Unbalanced markers stay as literal text. */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ text: source.slice(last, index) });
    if (match[1] !== undefined) out.push({ text: match[1], bold: true });
    else out.push({ text: match[2] ?? "", italic: true });
    last = index + match[0].length;
  }
  if (last < source.length) out.push({ text: source.slice(last) });
  return out.length > 0 ? out : [{ text: "" }];
}

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", lines: paragraph.map(parseInline) });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length > 0) {
      blocks.push({ type: "list", items: list.map(parseInline) });
      list = [];
    }
  };

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    if (line.trim() === "") {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        type: "heading",
        level: heading[1]!.length as 1 | 2 | 3,
        content: parseInline(heading[2]!),
      });
    } else if (bullet) {
      flushParagraph();
      list.push(bullet[1]!);
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}
