import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { DEFAULT_CAPTION_FONT_FAMILY, BUNDLED_FONT_FAMILIES } from "../../shared/fonts";
import { FONT_CATEGORIES, FONT_LIBRARY, familyLeaves, type FontCategory } from "../../shared/fontLibrary";
import { AppIcon } from "./AppIcon";
import { AppComboboxPositioner } from "./PopupPositioner";
import { getSystemFontFamilies } from "./fontFamilies";
import { loadLibraryFamilyIntoDocument, loadLibraryFontsIntoDocument } from "../render/fonts/registry";
import { useProjectStore } from "../state/projectStore";

// Core is looked up first: a project font of a core name never draws.
const CORE_FAMILIES = new Set(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()));

type GroupId = "default" | "current" | "project" | FontCategory | "installed";
interface FontGroup { value: GroupId; items: string[] }

/// A family as a CSS `font-family` value, so a row can show itself in its own
/// face: quoted leaves, then a generic fallback for a face that is missing.
function cssFamily(value: string): string {
  return [...familyLeaves(value).map((f) => `"${f.replace(/["\\]/g, "")}"`), "sans-serif"].join(", ");
}

/// The font picker: the app default, the project's own fonts, the font
/// library by category, the families installed on this machine, and a current value from elsewhere
/// (another machine's font, a fallback chain). Searchable; every row is set
/// in its own face. docs/captions.md § Fonts.
export function FontSelect({ value, onValueChange, ariaLabel, defaultValue = DEFAULT_CAPTION_FONT_FAMILY, disabled = false }: {
  value: string;
  onValueChange: (family: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  /** Settings uses the empty value to clear the preference. */
  defaultValue?: string;
}) {
  const { t } = useTranslation();
  const [installed, setInstalled] = useState<string[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setStatus("loading");
    getSystemFontFamilies().then((names) => {
      if (active) { setInstalled(names); setStatus("ready"); }
    }).catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [attempt]);

  // The project's own fonts (Font pool items); the preview registers them.
  const projectKey = useProjectStore((s) => (s.summary?.media ?? []).flatMap((m) => (m.font && m.available !== false && !CORE_FAMILIES.has(m.font.family.toLowerCase()) ? [m.font.family] : [])).join("\u0000"));
  const projectFamilies = useMemo(() => (projectKey ? [...new Set(projectKey.split("\u0000"))].sort((a, b) => a.localeCompare(b)) : []), [projectKey]);

  const groups = useMemo<FontGroup[]>(() => {
    const taken = new Set<string>([defaultValue.toLowerCase()]);
    const take = (names: readonly string[]) => names.filter((n) => {
      const key = n.toLowerCase();
      if (taken.has(key)) return false;
      taken.add(key);
      return true;
    });
    const out: FontGroup[] = [{ value: "default", items: [defaultValue] }];
    // Before the library: a project font shadows a library font of its name.
    out.push({ value: "project", items: take(projectFamilies) });
    for (const category of FONT_CATEGORIES) {
      const names = FONT_LIBRARY.filter((f) => f.category === category).map((f) => f.family);
      out.push({ value: category, items: take(category === "sans" ? [...names, ...BUNDLED_FONT_FAMILIES] : names) });
    }
    out.push({ value: "installed", items: take([...installed].sort((a, b) => a.localeCompare(b))) });
    // A value no row spells exactly (another machine's font, a fallback chain,
    // other letter case) is kept and shown in its own spelling, never rewritten.
    if (value && !out.some((g) => g.items.includes(value))) out.splice(1, 0, { value: "current", items: [value] });
    return out.filter((g) => g.items.length > 0);
  }, [defaultValue, installed, projectFamilies, value]);

  const label = (v: string) => (v === defaultValue ? t("fonts.app_default") : v);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The library's faces load when the list first opens, so its rows can show
  // themselves; until then a row falls back like any missing face.
  useEffect(() => {
    if (open) void loadLibraryFontsIntoDocument().catch((err: unknown) => console.warn("[fonts] library samples failed", err));
  }, [open]);
  // The closed field shows the current value in its own face, where no Text
  // layer has made the preview load it (Settings).
  useEffect(() => {
    if (value) void loadLibraryFamilyIntoDocument(value).catch((err: unknown) => console.warn("[fonts] current face failed", err));
  }, [value]);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  return <div className="font-select">
    <Combobox.Root<string>
      items={groups}
      value={value}
      onValueChange={(v) => { if (typeof v === "string") onValueChange(v); }}
      itemToStringLabel={label}
      open={open}
      onOpenChange={changeOpen}
      inputValue={query}
      onInputValueChange={setQuery}
      disabled={disabled}
    >
      <Combobox.Trigger className="app-select" aria-label={ariaLabel} onKeyDown={(e) => {
        // Typing on the closed field starts a search with that letter. Base
        // UI's own closed-trigger typeahead would instead commit the first
        // match at once, restyling a layer (or every caption) on a keystroke.
        if (open || disabled || e.key.length !== 1 || e.key === " " || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        e.preventBaseUIHandler();
        setQuery(e.key);
        setOpen(true);
      }}>
        <span style={{ fontFamily: cssFamily(value || DEFAULT_CAPTION_FONT_FAMILY) }}>{label(value)}</span>
        <span className="menu-chevron" aria-hidden="true">
          <AppIcon icon={ChevronDownIcon} size="caption" />
        </span>
      </Combobox.Trigger>
      <Combobox.Portal>
        <AppComboboxPositioner align="start" sideOffset={4} className="app-popup-positioner">
          <Combobox.Popup className="app-menu-list app-select-popup font-select-popup">
            <div className="font-select-search">
              <AppIcon icon={SearchIcon} size="caption" />
              <Combobox.Input className="app-input" placeholder={t("fonts.search")} aria-label={t("fonts.search")} />
            </div>
            <Combobox.Empty className="font-select-empty">{t("fonts.no_match")}</Combobox.Empty>
            <Combobox.List className="font-select-list">
              {(group: FontGroup) => (
                <Combobox.Group key={group.value} items={group.items} className="font-select-group">
                  <Combobox.GroupLabel className="font-select-group-label">{t(`fonts.group_${group.value}`)}</Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(name: string) => (
                      <Combobox.Item key={name} value={name} className="app-menu-item">
                        <span className="app-menu-item-check" aria-hidden="true">
                          <Combobox.ItemIndicator><AppIcon icon={CheckIcon} size="body" /></Combobox.ItemIndicator>
                        </span>
                        <span className="app-menu-item-label" style={{ fontFamily: cssFamily(name || DEFAULT_CAPTION_FONT_FAMILY) }}>{label(name)}</span>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </AppComboboxPositioner>
      </Combobox.Portal>
    </Combobox.Root>
    {status === "loading" && <small role="status">{t("fonts.loading")}</small>}
    {status === "error" && <small role="alert">
      {t("fonts.load_failed")} <button type="button" onClick={() => setAttempt((n) => n + 1)}>{t("fonts.retry")}</button>
    </small>}
  </div>;
}
