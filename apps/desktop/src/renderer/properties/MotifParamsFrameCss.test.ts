// Motif params iframe sizing invariant (`styles/editor.css`): under Tailwind's
// border-box reset, vertical padding on `iframe.motif-params-frame` shrinks its
// inner document viewport below the author-declared inline `height`, causing
// inner clipping/scrolling and shifting host-to-iframe pointer coordinates.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const editorCss = readFileSync(resolve(here, "../styles/editor.css"), "utf8");

function rulesForSelector(css: string, needle: string): Array<{ selector: string; body: string }> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const matches: Array<{ selector: string; body: string }> = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripped.matchAll(pattern)) {
    const selector = match[1]?.trim() ?? "";
    const body = match[2] ?? "";
    if (selector.includes(needle)) matches.push({ selector, body });
  }
  return matches;
}

describe("motif-params-frame CSS contract", () => {
  it("never applies padding to iframe.motif-params-frame and uses margin-block inside inspector cards", () => {
    const rules = rulesForSelector(editorCss, ".motif-params-frame");
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.body, `unexpected padding on ${rule.selector}`).not.toMatch(
        /(?:^|;)\s*padding(?:-(?:block|top|bottom|inline|left|right))?\s*:/i,
      );
    }
    const cardRule = rules.find((r) => r.selector.includes(".inspector-card-rows"));
    expect(cardRule).toBeDefined();
    expect(cardRule?.body).toMatch(/(?:^|;)\s*margin-block\s*:\s*calc\(/i);
  });
});
