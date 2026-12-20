import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const menuCssPath = new URL(
  "../src/renderer/styles/menu.css",
  import.meta.url,
);
const appCssPath = new URL("../src/renderer/app.css", import.meta.url);
const rendererPath = fileURLToPath(
  new URL("../src/renderer/", import.meta.url),
);
const positionerWrapperPath = fileURLToPath(
  new URL("../src/renderer/components/PopupPositioner.tsx", import.meta.url),
);

async function tsxFilesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return tsxFilesUnder(path);
      return entry.isFile() && entry.name.endsWith(".tsx") ? [path] : [];
    }),
  );
  return nested.flat();
}

/// The --layer-* tokens app.css §Stacking declares — the one place an
/// app-owned overlay's z-index is decided, so guarding them guards the
/// dialogs, drawers and palettes this file never names.
function layerTokens(appCss) {
  return new Map(
    [...appCss.matchAll(/^\s*(--layer-[\w-]+):\s*(\d+)\s*;/gm)].map(
      ([, name, value]) => [name, Number(value)],
    ),
  );
}

/// An authored z-index, which may be a bare integer, `var(--token)`, or the
/// `calc(var(--token) + N)` that a backdrop/popup pair uses. Anything else
/// returns NaN so the caller's assertion names it rather than passing.
function resolveZ(body, tokens) {
  const value = /^\s*z-index:\s*([^;]+);/m.exec(body ?? "")?.[1]?.trim();
  if (value === undefined) return NaN;
  if (/^\d+$/.test(value)) return Number(value);
  const calc = /^calc\(\s*var\((--layer-[\w-]+)\)\s*\+\s*(\d+)\s*\)$/.exec(value);
  if (calc) return (tokens.get(calc[1]) ?? NaN) + Number(calc[2]);
  const named = /^var\((--layer-[\w-]+)\)$/.exec(value);
  return named ? (tokens.get(named[1]) ?? NaN) : NaN;
}

test("every app popup Positioner stacks on an app layer token", async () => {
  const [menuCss, appCss, rendererFiles] = await Promise.all([
    readFile(menuCssPath, "utf8"),
    readFile(appCssPath, "utf8"),
    tsxFilesUnder(rendererPath),
  ]);
  const popupRule = /\.app-popup-positioner\s*\{(?<body>[^}]*)\}/s.exec(
    menuCss,
  );
  const tokens = layerTokens(appCss);
  const popupZ = resolveZ(popupRule?.groups?.body, tokens);

  assert.ok(tokens.size > 0, "app.css declared no --layer-* tokens");
  assert.ok(Number.isFinite(popupZ), "app popup z-index was not found");

  const uncovered = [];
  let positionerCount = 0;
  for (const file of rendererFiles) {
    const source = await readFile(file, "utf8");
    const tags = source.match(/<(?:[A-Za-z]+\.Positioner|App(?:Menu|Select|Popover|Combobox)Positioner)\b[^>]*>/gs) ?? [];
    if (file === positionerWrapperPath) {
      // These delegates inherit className from their callers. Check that the
      // class is forwarded, then scan every wrapper call site below as well
      // as raw Base UI Positioners; skipping this file alone loses that guard.
      assert.equal(tags.length, 4, "expected all four Positioner delegates");
      for (const tag of tags) {
        assert.ok(tag.includes("{...props}"), "Positioner delegate must forward its props");
        assert.ok(!tag.includes("className="), "Positioner delegate must preserve the caller's className");
      }
      continue;
    }
    positionerCount += tags.length;
    if (tags.some((tag) => !tag.includes('className="app-popup-positioner"'))) {
      uncovered.push(file);
    }
  }

  assert.ok(positionerCount > 0, "no Base UI Positioners were found");
  assert.deepEqual(
    uncovered,
    [],
    `Positioners missing app-popup-positioner:\n${uncovered.join("\n")}`,
  );
});
