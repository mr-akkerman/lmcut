// The Filters panel (filters plan 21.14): every picture effect the user can
// put on a clip, in five tabs — the built-in kinds by category, the project's
// own filters, the app's filter library (ADR 0177), looks (built-in and the
// project's) and the project's LUTs. A row applies to the selected clip on
// click and drags onto the timeline (`filterDrag.ts`): onto a clip, or onto
// empty lane for a new Adjustment layer.
//
// The look and library tools run through `filters_ui`, the MCP host's own
// tool functions recorded as the user, so the panel and an agent can never
// disagree about what a look or a library entry does.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "@base-ui/react/menu";
import { MoreHorizontal, X } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { Button } from "@/components/ui/button";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { PillTabs, pillTabId, type PillTabItem } from "../components/PillTabs";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { refusalText } from "../errors/tryMutate";
import { filtersUi, type LibraryRecord, type LookRecord } from "../ipc";
import { EFFECT_CATEGORY_ORDER, effectI18nBase, listEffects } from "../render/effects/effectRegistry";
import { useProjectStore } from "../state/projectStore";
import { playheadTimeUs } from "../state/playheadStore";
import { BUILTIN_LOOK_PREFIX } from "../../shared/filters/builtinLooks";
import { CUSTOM_KIND_PREFIX } from "../../shared/filters/contract";
import { FilterSourceDialog } from "../properties/FilterSourceDialog";
import { applyFilterToLayer, endFilterDrag, setFilterDrag, type FilterDragPayload } from "./filterDrag";

type FiltersTab = "builtin" | "project" | "library" | "looks" | "luts";

/** One row as every tab draws it. */
interface Row {
  id: string;
  name: string;
  summary?: string | undefined;
  lines?: string[];
  badge?: string | undefined;
  tags?: string[] | undefined;
  /** A library entry with a `thumb.jpg`: its id, to show it. */
  thumbnailEntryId?: string | undefined;
  /** What a click applies and a drag carries; absent for a library entry,
   *  which joins the project before it can be applied. */
  payload?: FilterDragPayload;
  actions?: Array<{ label: string; run: () => void; testId: string }>;
  primary?: { label: string; run: () => void; testId: string };
}

/** Case-insensitive match over a row's name, summary and tags. */
function matches(row: Row, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [row.name, row.summary ?? "", ...(row.tags ?? []), ...(row.lines ?? [])].some((s) => s.toLowerCase().includes(q));
}

export function FiltersPanel({ selectedLayerId, visible }: { selectedLayerId: string | null; visible: boolean }) {
  const { t } = useTranslation();
  const idBase = useId();
  const tabsId = `${idBase}-tabs`;
  const panelId = `${idBase}-panel`;
  const [tab, setTab] = useState<FiltersTab>("builtin");
  const [query, setQuery] = useState("");
  // One tag picked on a row: only rows carrying it show, until it is cleared
  // or the tab changes.
  const [tag, setTag] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [looks, setLooks] = useState<LookRecord[]>([]);
  const [library, setLibrary] = useState<LibraryRecord[]>([]);
  const [source, setSource] = useState<{ id: string; name: string } | null>(null);
  const [saveLookOpen, setSaveLookOpen] = useState(false);
  const summary = useProjectStore((s) => s.summary);
  const mediaById = useProjectStore((s) => s.mediaById);
  const layerById = useProjectStore((s) => s.layerById);
  const selected = selectedLayerId !== null ? layerById.get(selectedLayerId) ?? null : null;

  const ok = (text: string) => setStatus({ text, error: false });
  const fail = (e: unknown) => setStatus({ text: refusalText(e), error: true });

  // Looks are the project's plus the app's, read from main: re-read when the
  // project changes (a look saved or deleted, by the user or an agent).
  // Only the latest read lands: an earlier list answering after a delete
  // would bring the deleted row back.
  const looksSeq = useRef(0);
  const librarySeq = useRef(0);
  const refreshLooks = useCallback(() => {
    const seq = ++looksSeq.current;
    filtersUi<{ looks: LookRecord[] }>("list_looks").then(
      (r) => { if (seq === looksSeq.current) setLooks(r.looks); },
      () => { if (seq === looksSeq.current) setLooks([]); },
    );
  }, []);
  const refreshLibrary = useCallback(() => {
    const seq = ++librarySeq.current;
    filtersUi<{ entries: LibraryRecord[] }>("list_library").then(
      (r) => { if (seq === librarySeq.current) setLibrary(r.entries); },
      (e) => { if (seq === librarySeq.current) fail(e); },
    );
  }, []);
  useEffect(() => {
    if (!summary) { looksSeq.current++; setLooks([]); return; }
    if (visible && tab === "looks") refreshLooks();
  }, [visible, tab, summary, refreshLooks]);
  useEffect(() => {
    if (visible && tab === "library") refreshLibrary();
  }, [visible, tab, refreshLibrary]);

  // An action already in flight is not started again: a second click on
  // "Add to project" while the first compiles would add the filter twice.
  const inFlight = useRef(new Set<string>());
  const run = (label: string, fn: () => Promise<unknown>, after?: () => void) => {
    if (inFlight.current.has(label)) return;
    inFlight.current.add(label);
    setStatus(null);
    fn().then(() => { ok(label); after?.(); }, fail).finally(() => inFlight.current.delete(label));
  };

  // Where a saved library entry's thumbnail is drawn: the frame under the
  // playhead, with a saved filter on the selected clip.
  const thumbnailAt = () => ({ t_us: playheadTimeUs(), ...(selected && selected.params.kind !== "Audio" ? { layer_id: selected.id } : {}) });

  const apply = (p: FilterDragPayload) => {
    if (!selected) { setStatus({ text: t("filters_panel.no_selection"), error: true }); return; }
    if (selected.params.kind === "Audio") { setStatus({ text: t("filters_panel.audio_selected"), error: true }); return; }
    run(t("filters_panel.applied", { name: p.name }), () => applyFilterToLayer(selected.id, p));
  };

  const tabs = useMemo<PillTabItem<FiltersTab>[]>(() => [
    { value: "builtin", label: t("filters_panel.tab_builtin") },
    { value: "project", label: t("filters_panel.tab_project") },
    { value: "library", label: t("filters_panel.tab_library") },
    { value: "looks", label: t("filters_panel.tab_looks") },
    { value: "luts", label: t("filters_panel.tab_luts") },
  ], [t]);

  const groups = useMemo((): Array<{ title?: string; rows: Row[] }> => {
    switch (tab) {
      case "builtin": {
        const all = listEffects();
        return EFFECT_CATEGORY_ORDER.map((category) => ({
          title: t(`effects.category.${category}`, { defaultValue: category }),
          rows: all.filter((d) => d.category === category).map((d): Row => {
            const name = t(d.nameI18nKey, { defaultValue: d.kind });
            return { id: d.kind, name, summary: t(d.descI18nKey ?? `${effectI18nBase(d)}.desc`, { defaultValue: "" }) || undefined, payload: { type: "effect", kind: d.kind, name } };
          }),
        }));
      }
      case "project":
        return [{ rows: Object.entries(summary?.filters ?? {}).map(([id, f]): Row => ({
          id, name: f.name, summary: f.summary,
          badge: f.category ? t(`effects.category.${f.category}`, { defaultValue: f.category }) : undefined,
          payload: { type: "effect", kind: CUSTOM_KIND_PREFIX + id, name: f.name },
          actions: [
            { label: t("filters_panel.save_to_library"), testId: `filters-save-lib-${id}`, run: () => run(t("filters_panel.saved_to_library", { name: f.name }), () => filtersUi("save_to_library", { filter_id: id, thumbnail_at: thumbnailAt() }), refreshLibrary) },
            { label: t("filters_panel.view_source"), testId: `filters-source-${id}`, run: () => setSource({ id, name: f.name }) },
          ],
        })) }];
      case "library":
        return [{ rows: library.map((e): Row => ({
          id: e.entry_id, name: e.name, summary: e.meta.summary, tags: e.meta.tags,
          thumbnailEntryId: e.thumbnail ? e.entry_id : undefined,
          badge: e.type === "look" ? t("filters_panel.look_badge") : t("filters_panel.filter_badge"),
          lines: [
            ...(e.meta.use_for.length ? [t("filters_panel.use_for", { list: e.meta.use_for.join(", ") })] : []),
            ...(e.meta.avoid_for?.length ? [t("filters_panel.avoid_for", { list: e.meta.avoid_for.join(", ") })] : []),
          ],
          primary: { label: t("filters_panel.use_in_project"), testId: `filters-use-${e.entry_id}`, run: () => run(t("filters_panel.added_to_project", { name: e.name }), () => filtersUi("use_from_library", { entry_id: e.entry_id })) },
          actions: [
            { label: t("filters_panel.delete_from_library"), testId: `filters-delete-lib-${e.entry_id}`, run: () => run(t("filters_panel.deleted_from_library", { name: e.name }), () => filtersUi("delete_from_library", { entry_id: e.entry_id }).then((r) => { forgetThumbnail(e.entry_id); return r; }), refreshLibrary) },
          ],
        })) }];
      case "looks":
        return [{ rows: looks.map((l): Row => {
          const builtin = l.look_id.startsWith(BUILTIN_LOOK_PREFIX);
          const name = builtin ? t(`looks.builtin.${l.look_id.slice(BUILTIN_LOOK_PREFIX.length)}`, { defaultValue: l.name }) : l.name;
          return {
            id: l.look_id, name, summary: l.meta.summary, tags: l.meta.tags,
            badge: builtin ? t("filters_panel.builtin_badge") : undefined,
            lines: l.meta.use_for.length ? [t("filters_panel.use_for", { list: l.meta.use_for.join(", ") })] : [],
            payload: { type: "look", lookId: l.look_id, name },
            ...(builtin ? {} : { actions: [
              { label: t("filters_panel.save_to_library"), testId: `filters-save-lib-${l.look_id}`, run: () => run(t("filters_panel.saved_to_library", { name }), () => filtersUi("save_to_library", { look_id: l.look_id, thumbnail_at: thumbnailAt() }), refreshLibrary) },
              { label: t("filters_panel.delete_look"), testId: `filters-delete-look-${l.look_id}`, run: () => run(t("filters_panel.deleted_look", { name }), () => filtersUi("delete_look", { look_id: l.look_id }), refreshLooks) },
            ] }),
          };
        }) }];
      case "luts":
        return [{ rows: [...mediaById.values()].filter((m) => m.kind === "Lut").map((m): Row => ({
          id: m.id, name: m.label, payload: { type: "lut", mediaId: m.id, name: m.label },
        })) }];
    }
    // `run`, `refreshLibrary` and `refreshLooks` only close over setters;
    // `selected` is read by `thumbnailAt` when a row is saved.
  }, [tab, t, summary, library, looks, mediaById, selected]);

  const shown = groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => matches(r, query) && (tag === null || (r.tags ?? []).some((x) => x.toLocaleLowerCase() === tag.toLocaleLowerCase()))) }))
    .filter((g) => g.rows.length > 0);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  const empty =
    total > 0 ? t("filters_panel.no_results")
    : tab === "project" ? t("filters_panel.empty_project")
    : tab === "library" ? t("filters_panel.empty_library")
    : tab === "luts" ? t("filters_panel.empty_luts")
    : t("filters_panel.no_results");
  const canSaveLook = tab === "looks" && selected !== null && selected.params.kind !== "Audio" && selected.effects.length > 0;

  return (
    <div className="filters-panel-shell" data-testid="filters-panel">
      <div className="library-filter-bar filters-panel-bar">
        <PillTabs size="compact" idPrefix={tabsId} panelId={panelId} value={tab} onValueChange={(v) => { setTab(v); setStatus(null); setTag(null); }} ariaLabel={t("filters_panel.tabs_label")} tabs={tabs} />
        <AppInput type="search" clearable value={query} onValueChange={setQuery} placeholder={t("filters_panel.search")} ariaLabel={t("filters_panel.search")} data-testid="filters-search" />
      </div>
      {tag !== null && (
        <div className="filters-panel-tag-filter">
          <span>{t("filters_panel.tag_filter", { tag })}</span>
          <button type="button" className="filters-row-more" aria-label={t("filters_panel.tag_filter_clear", { tag })} data-testid="filters-tag-clear" onClick={() => setTag(null)}>
            <AppIcon icon={X} size="caption" aria-hidden />
          </button>
        </div>
      )}
      <div className="filters-panel" id={panelId} role="tabpanel" aria-labelledby={pillTabId(tabsId, tab)}>
        {tab === "looks" && (
          <Button variant="outline" size="sm" disabled={!canSaveLook} onClick={() => setSaveLookOpen(true)} data-testid="filters-save-look">
            {t("filters_panel.save_look")}
          </Button>
        )}
        {shown.length === 0 ? <p className="filters-panel-empty">{empty}</p> : shown.map((g, gi) => (
          <section key={g.title ?? gi} className="filters-group" aria-label={g.title}>
            {g.title && <h3 className="filters-group-title">{g.title}</h3>}
            {g.rows.map((row) => <FilterRow key={row.id} row={row} activeTag={tag} onApply={apply} onTag={(next) => setTag((cur) => (cur === next ? null : next))} />)}
          </section>
        ))}
      </div>
      {status && <p className={status.error ? "settings-error filters-panel-status" : "filters-panel-status"} role="status" data-testid="filters-status">{status.text}</p>}
      {source && <FilterSourceDialog filterId={source.id} name={source.name} onClose={() => setSource(null)} />}
      {saveLookOpen && selected && (
        <SaveLookDialog
          onClose={() => setSaveLookOpen(false)}
          onSave={async (name, lookSummary, useFor) => {
            await filtersUi("save_look", { name, layer_id: selected.id, meta: { summary: lookSummary, use_for: useFor } });
            setSaveLookOpen(false);
            ok(t("filters_panel.saved_look", { name }));
            refreshLooks();
          }}
        />
      )}
    </div>
  );
}

function FilterRow({ row, activeTag, onApply, onTag }: { row: Row; activeTag: string | null; onApply: (p: FilterDragPayload) => void; onTag: (tag: string) => void }) {
  const { t } = useTranslation();
  const body: ReactNode = (
    <>
      <span className="filters-row-head">
        <span className="filters-row-name">{row.name}</span>
        {row.badge && <span className="filters-row-badge">{row.badge}</span>}
      </span>
      {row.summary && <span className="filters-row-summary">{row.summary}</span>}
      {row.lines?.map((line) => <span key={line} className="filters-row-line">{line}</span>)}
    </>
  );
  // Tags are buttons of their own, beside the row's main button rather than
  // inside it: a click on one filters the list by that tag.
  const tags = row.tags && row.tags.length > 0 && (
    <span className="filters-row-tags">
      {row.tags.map((tag, i) => (
        <button
          key={`${i}-${tag}`}
          type="button"
          className="filters-row-tag"
          aria-pressed={activeTag === tag}
          title={t("filters_panel.tag_filter_hint", { tag })}
          data-testid={`filters-tag-${row.id}-${i}`}
          onClick={() => onTag(tag)}
        >
          {tag}
        </button>
      ))}
    </span>
  );
  return (
    <div className="filters-row" data-testid={`filters-row-${row.id}`}>
      {row.thumbnailEntryId && <LibraryThumbnail entryId={row.thumbnailEntryId} />}
      {row.payload ? (
        <button
          type="button"
          className="filters-row-main"
          draggable
          title={t("filters_panel.apply_hint")}
          onDragStart={(e) => setFilterDrag(e.dataTransfer, row.payload!)}
          onDragEnd={endFilterDrag}
          onClick={() => onApply(row.payload!)}
        >
          {body}
        </button>
      ) : (
        <div className="filters-row-main">{body}</div>
      )}
      {row.primary && (
        <Button variant="outline" size="xs" onClick={row.primary.run} data-testid={row.primary.testId}>{row.primary.label}</Button>
      )}
      {row.actions && row.actions.length > 0 && (
        <Menu.Root>
          <Menu.Trigger className="filters-row-more" aria-label={t("filters_panel.more", { name: row.name })} data-testid={`filters-more-${row.id}`}>
            <AppIcon icon={MoreHorizontal} size="body" />
          </Menu.Trigger>
          <Menu.Portal>
            <AppMenuPositioner side="bottom" align="end" sideOffset={4} className="app-popup-positioner">
              <Menu.Popup className="app-menu-list">
                {row.actions.map((a) => (
                  <Menu.Item key={a.testId} className="app-menu-item" data-testid={a.testId} onClick={a.run}>
                    <span className="app-menu-item-label">{a.label}</span>
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </AppMenuPositioner>
          </Menu.Portal>
        </Menu.Root>
      )}
      {tags}
    </div>
  );
}

/// The library entry's `thumb.jpg`, read once per entry while the panel
/// lives: a thumbnail is written only with its entry, so it never changes.
/// Thumbnails read, most recently used last, and the reads in flight. The
/// library folder is untrusted and holds up to 500 entries: reads are bounded
/// in number at a time, the cache in size, and a failed read is not kept.
const THUMB_CACHE_MAX = 64;
const THUMB_READS_MAX = 4;
const thumbnailCache = new Map<string, Promise<string | null>>();
let thumbReads = 0;
const thumbQueue: Array<() => void> = [];

function readThumbnail(entryId: string): Promise<string | null> {
  const hit = thumbnailCache.get(entryId);
  if (hit) {
    thumbnailCache.delete(entryId);
    thumbnailCache.set(entryId, hit);
    return hit;
  }
  const read = new Promise<void>((go) => { if (thumbReads < THUMB_READS_MAX) { thumbReads++; go(); } else thumbQueue.push(() => { thumbReads++; go(); }); })
    .then(() => filtersUi<{ data_url: string | null }>("library_thumbnail", { entry_id: entryId }))
    .then((r) => r.data_url)
    .catch(() => { thumbnailCache.delete(entryId); return null; })
    .finally(() => { thumbReads--; thumbQueue.shift()?.(); });
  thumbnailCache.set(entryId, read);
  while (thumbnailCache.size > THUMB_CACHE_MAX) thumbnailCache.delete(thumbnailCache.keys().next().value!);
  return read;
}

/** Forgets an entry's thumbnail, once the entry is gone. */
export function forgetThumbnail(entryId: string): void {
  thumbnailCache.delete(entryId);
}

/** An entry's thumbnail, read once its row comes into view. */
function LibraryThumbnail({ entryId }: { entryId: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen) return;
    let live = true;
    void readThumbnail(entryId).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [entryId, seen]);
  if (url === null) return null;
  if (url === undefined) return <span ref={ref} className="filters-row-thumb-slot" />;
  return <img className="filters-row-thumb" src={url} alt="" draggable={false} data-testid={`filters-thumb-${entryId}`} />;
}

/** The selected clip's chain as a project look: a name and the two meta
 *  fields a look needs (what it does, what it is for). */
/// What `save_look`'s meta takes (ADR 0177): checked here so the form says
/// what is wrong before a round trip.
const USE_FOR_MAX = 12;
const USE_FOR_ITEM_MAX = 60;

/// Stays open until `save_look` answers: a refusal is shown in the dialog,
/// with what the user typed still there.
function SaveLookDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string, summary: string, useFor: string[]) => Promise<void> }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [useFor, setUseFor] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = useFor.split(",").map((s) => s.trim()).filter(Boolean);
  const listProblem = list.length > USE_FOR_MAX || list.some((s) => s.length > USE_FOR_ITEM_MAX)
    ? t("filters_panel.use_for_limits", { max: USE_FOR_MAX, chars: USE_FOR_ITEM_MAX })
    : null;
  const valid = name.trim() !== "" && summary.trim() !== "" && list.length > 0 && listProblem === null && !busy;
  const submit = () => {
    setBusy(true);
    setErr(null);
    onSave(name.trim(), summary.trim(), list).catch((e) => setErr(refusalText(e))).finally(() => setBusy(false));
  };
  return (
    <AppDialog title={t("filters_panel.save_look_title")} onClose={busy ? undefined : onClose} panelClassName="settings-panel filters-save-look-panel">
      <form className="filters-save-look" onSubmit={(e) => { e.preventDefault(); if (valid) submit(); }}>
        <label className="filters-field"><span>{t("filters_panel.look_name")}</span>
          <AppInput value={name} onValueChange={setName} maxLength={80} data-testid="filters-look-name" /></label>
        <label className="filters-field"><span>{t("filters_panel.look_summary")}</span>
          <AppInput value={summary} onValueChange={setSummary} maxLength={300} data-testid="filters-look-summary" /></label>
        <label className="filters-field"><span>{t("filters_panel.look_use_for")}</span>
          <AppInput value={useFor} onValueChange={setUseFor} data-testid="filters-look-use-for" /></label>
        {(listProblem ?? err) && <p className="settings-error" data-testid="filters-look-error">{listProblem ?? err}</p>}
        <div className="filters-save-look-actions">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t("filters_panel.cancel")}</Button>
          <Button type="submit" size="sm" disabled={!valid} data-testid="filters-look-save">{t("filters_panel.save")}</Button>
        </div>
      </form>
    </AppDialog>
  );
}
