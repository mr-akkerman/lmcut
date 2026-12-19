// The karaoke highlight as Pixi tagged text (`TextStyle.tagStyles`): the lit
// span of a Text layer wrapped in a style tag, over the lines the plain text
// wraps into. docs/captions.md § Karaoke highlight.

/// A tag name `content` cannot open or close by accident. Pixi has no escape
/// for markup, so the name is chosen per text: the first of `k`, `k1`, `k2`…
/// that the text never spells as a tag. Pixi trims space inside the brackets
/// (`< k>` and `</ k >` are tag `k`), so the check does too.
export function karaokeTag(content: string): string {
  const spelled = new Set([...content.matchAll(/<\s*\/?\s*([^\s<>/]+)\s*>/g)].map((m) => m[1]));
  for (let i = 0; ; i++) {
    const name = i === 0 ? "k" : `k${i}`;
    if (!spelled.has(name)) return name;
  }
}

/// `content` laid out as `lines` (what the plain text wraps into), joined with
/// hard breaks, with `[from, to)` wrapped in `tag`. The breaks are explicit
/// because Pixi's tagged layout wraps on spaces alone: without them a CJK
/// caption that wraps unhighlighted would run off its box once lit. Null when
/// a line cannot be found in `content`, so the caller draws it unlit rather
/// than garbled.
export function karaokeMarkup(content: string, lines: readonly string[], range: readonly [number, number], tag: string): string | null {
  const [from, to] = range;
  const out: string[] = [];
  let cursor = 0;
  for (const line of lines) {
    const at = content.indexOf(line, cursor);
    if (at < 0) return null;
    const end = at + line.length;
    const a = Math.min(Math.max(from, at), end), b = Math.min(Math.max(to, at), end);
    out.push(b > a
      ? `${content.slice(at, a)}<${tag}>${content.slice(a, b)}</${tag}>${content.slice(b, end)}`
      : line);
    cursor = end;
  }
  return out.join("\n");
}
