// Stylesheet contract for checkpoint rows inside the 240 px default Editing
// drawer (`EDITING_ZONE_BOUNDS.drawer`): actor, label and clock sit on row 1,
// while Restore and Delete sit on row 2 so neither the label collapses to 0 px
// nor Delete overflows the card edge.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const historyCss = readFileSync(resolve(here, "../styles/history.css"), "utf8");

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = historyCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
  return match?.[0] ?? "";
}

describe("History checkpoint row narrow-drawer CSS contract", () => {
  it("lays out checkpoint rows on two rows so the label keeps width and actions do not overflow", () => {
    const rowRule = ruleFor(".history-checkpoint-row");
    expect(rowRule).toContain("display: grid");
    expect(rowRule).toContain("grid-template-columns: auto minmax(0, 1fr) auto");

    const actorRule = ruleFor(".history-checkpoint-row > .history-row-actor");
    expect(actorRule).toContain("grid-column: 1");
    expect(actorRule).toContain("grid-row: 1");

    const labelRule = ruleFor(".history-checkpoint-label");
    expect(labelRule).toContain("grid-column: 2");
    expect(labelRule).toContain("grid-row: 1");
    expect(labelRule).toContain("min-width: 0");
    expect(labelRule).toContain("text-overflow: ellipsis");

    const timeRule = ruleFor(".history-checkpoint-row > .history-row-time");
    expect(timeRule).toContain("grid-column: 3");
    expect(timeRule).toContain("grid-row: 1");

    const restoreRule = ruleFor(".history-checkpoint-restore");
    expect(restoreRule).toContain("grid-row: 2");
    expect(restoreRule).toContain("justify-self: end");

    const deleteRule = ruleFor(".history-checkpoint-delete");
    expect(deleteRule).toContain("grid-column: 3");
    expect(deleteRule).toContain("grid-row: 2");
    expect(deleteRule).toContain("justify-self: end");
  });
});
