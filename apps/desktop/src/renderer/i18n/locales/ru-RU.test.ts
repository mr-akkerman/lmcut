import { createInstance } from "i18next";
import { describe, expect, it } from "vitest";

import enUS from "./en-US";
import ruRU from "./ru-RU";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = "", out = new Map<string, string>()): Map<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else flatten(value, path, out);
  }
  return out;
}

const en = flatten(enUS as unknown as Tree);
const ru = flatten(ruRU as unknown as Tree);

/// What a translation must carry over untouched: `{{placeholders}}`, `$t(...)`
/// nestings and `<tag>` markup (`Trans` components), as a sorted multiset.
function tokens(value: string): string[] {
  return (value.match(/\{\{[^}]+\}\}|\$t\([^)]*\)|<\/?[a-z][a-z0-9]*>/gi) ?? []).sort();
}

/// Plural families: en-US keys `x_one` + `x_other`, as `x`.
const pluralBases = [...en.keys()]
  .filter((k) => k.endsWith("_one") && en.has(`${k.slice(0, -4)}_other`))
  .map((k) => k.slice(0, -4));
const RU_FORMS = ["one", "few", "many", "other"] as const;
const pluralKeys = new Set(pluralBases.flatMap((b) => RU_FORMS.map((f) => `${b}_${f}`)));
/// The en-US key whose placeholders a ru-RU key must match: a plural form
/// matches en `_other`, which carries `{{count}}` even where en `_one` spells 1.
const enTwin = (key: string): string =>
  pluralKeys.has(key) ? `${key.replace(/_(one|few|many|other)$/, "")}_other` : key;

describe("ru-RU locale", () => {
  it("has every en-US key, non-empty", () => {
    const missing = [...en.keys()].filter((k) => !ru.has(k));
    const empty = [...ru].filter(([, v]) => v.trim() === "").map(([k]) => k);
    expect(missing).toEqual([]);
    expect(empty).toEqual([]);
  });

  it("has no key en-US lacks, beyond Russian plural forms", () => {
    const extra = [...ru.keys()].filter((k) => !en.has(k) && !pluralKeys.has(k));
    expect(extra).toEqual([]);
  });

  it("keeps the placeholders and markup of en-US", () => {
    const drift = [...ru]
      .filter(([k, v]) => JSON.stringify(tokens(v)) !== JSON.stringify(tokens(en.get(enTwin(k)) ?? "")))
      .map(([k, v]) => `${k}: ${v}`);
    expect(drift).toEqual([]);
  });

  it("covers every Russian plural category, with the count in each form", () => {
    expect(pluralBases.length).toBeGreaterThan(0);
    const categories = new Intl.PluralRules("ru").resolvedOptions().pluralCategories;
    const gaps = pluralBases.flatMap((base) =>
      categories
        .filter((c) => !ru.get(`${base}_${c}`)?.includes("{{count}}"))
        .map((c) => `${base}_${c}`),
    );
    expect(gaps).toEqual([]);
  });

  it("resolves plurals through i18next for 1, 2, 5 and 21", async () => {
    const i18n = createInstance();
    await i18n.init({ lng: "ru-RU", resources: { "ru-RU": { translation: ruRU } } });
    const forms = [1, 2, 5, 21].map((count) => i18n.t("changes.n_clips", { count }));
    expect(forms).toEqual([
      ruRU.changes.n_clips_one.replace("{{count}}", "1"),
      ruRU.changes.n_clips_few.replace("{{count}}", "2"),
      ruRU.changes.n_clips_many.replace("{{count}}", "5"),
      ruRU.changes.n_clips_one.replace("{{count}}", "21"),
    ]);
    expect(new Set(forms.map((f) => f.replace(/\d+/, "#"))).size).toBe(3);
  });

  // Strings that stay Latin in a Russian UI. Values with no letters left once
  // placeholders and markup are removed (separators, "{{a}} · {{b}}", "1/2")
  // have nothing to translate and need no entry.
  const STAYS_LATIN = new Set([
    // Product and engine names.
    "app.title", // LMCut
    "app.window_title", // LMCut — {{name}}
    "hardware.source_electron", // Electron
    "connect.tabs.codex",
    "connect.tabs.claude",
    "connect.tabs.cursor",
    "log.category_Mcp", // MCP
    "settings.decode_engine_ffmpeg_tag",
    "settings.decode_engine_webcodecs_tag",
    // Broadcast standards and encoder / meter terms with no Russian form.
    "canvas.fps_note.pal",
    "canvas.fps_note.ntsc",
    "export_dialog.crf",
    "mixer.master_rms",
    // Subtitle file format names.
    "export_dialog.captions_file_srt",
    "export_dialog.captions_file_vtt",
    // Display resolution standards.
    "settings.layout_theme_sizes.1080p",
    "settings.layout_theme_sizes.2k",
    "settings.layout_theme_sizes.4k",
    // Colour model name.
    "effects.hsl.name",
    // Colour lookup table: graders call it a LUT in Russian too.
    "effects.lut.name",
    "kinds.lut",
    "effects.lut_table",
    "filters_panel.tab_luts",
    // Axis letters.
    "property_panel.x",
    "property_panel.y",
    "motion_path.mode_xy",
  ]);
  const hasWords = (value: string): boolean =>
    /\p{L}/u.test(value.replace(/\{\{[^}]+\}\}|\$t\([^)]*\)|<\/?[a-z][a-z0-9]*>/gi, ""));

  it("translates every value, except a short list of Latin terms", () => {
    const untranslated = [...ru]
      .filter(([k, v]) => !STAYS_LATIN.has(k) && hasWords(v))
      .filter(([k, v]) => v === en.get(k) || !/\p{Script=Cyrillic}/u.test(v))
      .map(([k, v]) => `${k}: ${v}`);
    expect(untranslated).toEqual([]);
  });

  it("allowlists only values that really are identical to en-US", () => {
    const stale = [...STAYS_LATIN].filter((k) => ru.get(k) !== en.get(k));
    expect(stale).toEqual([]);
  });
});
