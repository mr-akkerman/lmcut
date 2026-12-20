import { describe, expect, it } from "vitest";
import { filterEffects, groupEffects, type EffectPickItem } from "./effectPickerMatch";
import { listEffects } from "../render/effects/effectRegistry";
import en from "../i18n/locales/en-US";
import ru from "../i18n/locales/ru-RU";

const blur: EffectPickItem = {
  kind: "blur",
  label: "Размытие",
  desc: "Смягчение по Гауссу",
  category: "blur",
  categoryLabel: "Размытие",
};
const chroma: EffectPickItem = {
  kind: "chromakey",
  label: "Хромакей",
  desc: "Убирает зелёный или синий фон",
  category: "keying",
  categoryLabel: "Кеинг",
};
const grade: EffectPickItem = {
  kind: "grade",
  label: "Color Grade",
  desc: "Lift/gamma/gain",
  category: "color",
  categoryLabel: "Color",
};
const all = [blur, chroma, grade];

describe("filterEffects", () => {
  it("browse mode: an empty query returns the catalog in registration order", () => {
    expect(filterEffects("", all)).toEqual(all);
    expect(filterEffects("   ", all)).toEqual(all);
  });

  it("matches the raw kind, so an English query finds an effect labelled in Russian", () => {
    expect(filterEffects("chroma", all).map((i) => i.kind)).toEqual(["chromakey"]);
  });

  it("matches the translated label itself", () => {
    expect(filterEffects("Кеинг", all).map((i) => i.kind)).toEqual(["chromakey"]);
  });

  it("drops everything when nothing scores above the floor", () => {
    expect(filterEffects("zzzzqq", all)).toEqual([]);
  });

  it("ranks a label prefix above a mid-string match", () => {
    const items: EffectPickItem[] = [
      { ...grade, kind: "sharp", label: "Unsharp Color", desc: "" },
      { ...grade, kind: "grade", label: "Color Grade", desc: "" },
    ];
    expect(filterEffects("color", items)[0]!.kind).toBe("grade");
  });
});

describe("groupEffects", () => {
  it("buckets into EFFECT_CATEGORY_ORDER and drops empty groups", () => {
    const groups = groupEffects(all);
    expect(groups.map((g) => g.category)).toEqual(["blur", "keying", "color"]);
    expect(groups[1]!.label).toBe("Кеинг");
    expect(groups[0]!.items.map((i) => i.kind)).toEqual(["blur"]);
  });

  it("group order stays fixed even when relevance reorders the flat list", () => {
    // grade (color) ranked first, blur last — the headers must not reshuffle.
    const groups = groupEffects([grade, chroma, blur]);
    expect(groups.map((g) => g.category)).toEqual(["blur", "keying", "color"]);
  });

  it("an empty result set produces no groups", () => {
    expect(groupEffects([])).toEqual([]);
  });
});

// The fixtures above prove the matcher; these prove the catalog the app
// actually ships is reachable through it. Data-driven off `listEffects()`, so
// a new entry whose label nobody can type turns this red the day it lands.
describe("the shipped catalog", () => {
  const at = (loc: unknown, dotted: string): string =>
    dotted.split(".").reduce<any>((acc, k) => acc?.[k], loc) as string;

  /// Picker rows built the way `useCatalogItems` builds them — catalog entry
  /// plus the locale's own strings.
  const rowsIn = (loc: unknown): EffectPickItem[] =>
    listEffects().map((d) => ({
      kind: d.kind,
      label: at(loc, d.nameI18nKey),
      desc: at(loc, `effects.${d.kind}.desc`),
      category: d.category,
      categoryLabel: at(loc, `effects.category.${d.category}`),
    }));

  for (const [locale, loc] of Object.entries({ "en-US": en, "ru-RU": ru })) {
    it(`every entry is findable by the name it shows in ${locale}`, () => {
      const rows = rowsIn(loc);
      for (const row of rows) {
        expect(filterEffects(row.label, rows)[0]?.kind, `${locale} "${row.label}"`)
          .toBe(row.kind);
      }
    });
  }

  it("typing an English name prefix reaches the color controls and sharpen", () => {
    const rows = rowsIn(en);
    for (const [query, kind] of [
      ["bright", "brightness"], ["contr", "contrast"], ["satur", "saturation"],
      ["high", "highlights"], ["sharp", "sharpen"],
    ]) {
      expect(filterEffects(query!, rows)[0]?.kind, query).toBe(kind);
    }
  });

  it("groups the color controls under Color, in registration order", () => {
    const groups = groupEffects(rowsIn(en));
    const color = groups.find((g) => g.category === "color")!;
    expect(color.label).toBe("Color");
    expect(color.items.map((i) => i.kind)).toEqual([
      "brightness", "contrast", "highlights", "saturation",
      "exposure", "white_balance", "lift_gamma_gain", "curves", "hsl", "vibrance", "fade", "split_toning", "black_white", "lut",
      "duotone",
    ]);
  });

  it("groups sharpen and the stylise kinds under Stylize", () => {
    const groups = groupEffects(rowsIn(en));
    const stylize = groups.find((g) => g.category === "stylize")!;
    expect(stylize.label).toBe("Stylize");
    expect(stylize.items.map((i) => i.kind)).toEqual([
      "sharpen", "vignette", "film_grain", "chromatic_aberration", "pixelate", "posterize", "dither", "glow", "halation",
      "vhs", "film_8mm", "film_16mm", "crt", "glitch", "halftone", "night_vision", "thermal", "comic", "watercolor",
    ]);
  });
});
