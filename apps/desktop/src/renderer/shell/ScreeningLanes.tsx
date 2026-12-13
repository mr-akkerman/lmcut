// Screening's lane strip (ADR 0169): the root's ruler, the Markers row (the
// root's markers, read-only), the Briefs row (the user's briefs and the
// agent's open tacks of every kind), the Edit row (the main track's clips,
// compressed), the Changes row (the review diff's ranges) and the two
// playheads. What each row holds is `screeningLaneModel.ts`'s.
//
// The whole film fits the strip's width: no zoom, no scroll. A press on the
// ruler seeks and drags scrub; a drag on the rows selects a range into
// `state/screeningRangeStore.ts`, and a click there seeks and drops it. Brief
// and tack marks are buttons and take their own press; a change bar takes a
// click, but a drag that starts on it selects a range as the row around it
// would. From the keyboard, I and O set the range's ends at the playhead
// (`markScreeningRange`, App's handlers) and Esc drops a finished range.
//
// Marks and the right column point at each other through the stores they
// share: a brief through `state/briefSelectionStore.ts` (selection and hover),
// a tack or a change through the review focus (`agent/reviewFocus.ts`). The
// pointer over a mark, or the keyboard focus on it, names it as hovered
// there; a mark the keyboard reaches also scrolls its card or row into view,
// and selecting it does (the column's own reveal). A card's or row's hover
// and selection light its mark here. A press on a Briefs-row mark selects it
// and seeks to it; a press on a change selects it, and a double-click, or a
// press on the change already selected, seeks to it. A brief or tack inside a
// Group has a mark at each instance of the Group; a press seeks to the one
// pressed, and every one of them lights with the card. A marker has no card in
// Screening and is not edited there: a press on its mark only seeks to it.
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { AudioLines, Film, Flag, Link2Icon, ListTodo, Minus, PencilLine, Plus, RefreshCw, Sparkles, StickyNote, TriangleAlert, type LucideIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";

import { presenceMarkOn } from "../agent/presenceTimeline";
import { useAgentPresence } from "../agent/presence";
import { useAgentActivity } from "../agent/activityStore";
import {
  releaseReviewHover,
  selectReviewChange,
  selectTack,
  setReviewHover,
  useIsReviewFocused,
  useIsReviewHovered,
  type ReviewItem,
} from "../agent/reviewFocus";
import { useChangeMarkLabel, useCompositionChangeRanges, useReviewConsumer } from "../agent/reviewStore";
import { formatTimecode } from "../frames";
import { usePointerGesture } from "../hooks/usePointerGesture";
import type { CompositionSummary } from "../ipc";
import { scrollIntoViewWithin } from "../lib/scrollIntoViewWithin";
import { truncateBriefText } from "../preview/briefFrameMarks";
import { uiPixels, useUiScale } from "../settings/layoutTheme";
import { UI_METRICS } from "../settings/uiMetrics";
import { isEditableTarget, isInTransientWidget } from "../shortcuts/match";
import { useBriefAnchor } from "../state/briefAnchorStore";
import { openBriefComposer } from "../state/briefComposerStore";
import { hoverBrief, revealBrief, unhoverBrief, useIsBriefHovered, useIsBriefSelected } from "../state/briefSelectionStore";
import { useBriefs, useBriefsConsumer } from "../state/briefsStore";
import { seekToClamped } from "../state/navigation";
import { playheadTimeUs, usePlayheadStore } from "../state/playheadStore";
import { compositionOrRoot, useProjectStore } from "../state/projectStore";
import { fitScreeningRange, screeningRange, setScreeningRange, useScreeningRange } from "../state/screeningRangeStore";
import { computeRulerModel } from "../timeline/rulerModel";
import type { TackKind, TackView } from "../../shared/agent-activity";
import { BRIEF_CARD_ATTR } from "./briefColumnModel";
import {
  LANE_DRAG_SLOP_PX,
  LANE_NARROW_CHANGE_PX,
  laneBriefs,
  laneExtentUs,
  laneFraction,
  laneMark,
  laneMarkers,
  laneRange,
  laneSeekUs,
  laneTacks,
  laneTimeAt,
} from "./screeningLaneModel";
import { LaneContextMenu, type LaneMenuAt } from "./LaneContextMenu";
import { AudioRow, FilmRow } from "./LaneMediaRows";
import { canCopyPointer, copyPointerLine, rangePointerTarget } from "../commands/pointerCommands";
import { transportPause } from "../state/playbackStore";
import { openScreeningPanel, SCREENING_TABPANEL_ID, useShell } from "./shellStore";

/// Marks a press on a lane's own control, which the strip's gesture leaves alone.
const MARK_ATTR = "data-lane-mark";
/// Marks a change bar: a press on it is a click, or the start of a range drag.
const CHANGE_BAR_ATTR = "data-lane-change-bar";

const NO_TACKS: readonly TackView[] = [];

/** A change wide enough on screen to name its class in words, px. */
const LANE_WORDED_CHANGE_PX = 64;

/** A change pill's icon per class. */
const CHANGE_ICON: Record<string, LucideIcon> = { added: Plus, modified: RefreshCw, removed: Minus };

/** The Tacks tab's icon per kind, so a mark and its row read as one item; a
 *  question keeps its "?" in the agent's hue. */
const TACK_ICON: Record<Exclude<TackKind, "question">, typeof StickyNote> = { note: StickyNote, issue: TriangleAlert };

/** A Briefs-row or Changes-row item, as its mark names it to the column. */
type LaneItem = { kind: "brief"; id: string } | ReviewItem;

/** The attribute of the right column's card or row naming `item`: a brief's
 *  card, a tack's row or question card, a change's row. */
const COLUMN_ATTR: Record<LaneItem["kind"], string> = { brief: BRIEF_CARD_ATTR, tack: "data-tack-id", change: "data-change-id" };

/** Whether the last input was the keyboard's: a mark it focuses brings its
 *  card or row into view, one the pointer presses or hovers does not, and
 *  neither does the focus the window hands back when it is activated again. */
let keyboardInput = false;

function useKeyboardInputTracking(): void {
  useEffect(() => {
    const key = () => { keyboardInput = true; };
    const pointer = () => { keyboardInput = false; };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("mousedown", pointer, true);
    window.addEventListener("blur", pointer);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("mousedown", pointer, true);
      window.removeEventListener("blur", pointer);
      keyboardInput = false;
    };
  }, []);
}

/** Bring the right column's card or row for `item` into view, when the open
 *  tab lists it, scrolling nothing outside the column. */
function revealInColumn(item: LaneItem): void {
  const panel = document.getElementById(SCREENING_TABPANEL_ID);
  const el = panel?.querySelector(`[${COLUMN_ATTR[item.kind]}="${CSS.escape(item.id)}"]`);
  if (panel && el) scrollIntoViewWithin(el, panel);
}

function hoverItem(item: LaneItem): void {
  if (item.kind === "brief") hoverBrief(item.id);
  else setReviewHover(item);
}

/** Let go of the hover while it still names `item`. */
function unhoverItem(item: LaneItem): void {
  if (item.kind === "brief") unhoverBrief(item.id);
  else releaseReviewHover(item);
}

/** Per item, the lane marks holding its hover. An item has a mark per Group
 *  instance, and a change one per range: the hover is let go when the last
 *  of them does, so leaving one mark keeps the hover another still holds by
 *  the pointer or the keyboard focus. */
const laneHolders = new Map<string, number>();

const holderKey = (item: LaneItem): string =>
  item.kind === "change" ? `change:${item.source}:${item.id}` : `${item.kind}:${item.id}`;

/** A mark's pointer and focus handlers, naming `item` as hovered while it
 *  holds the pointer or the keyboard focus. A mark that goes (a brief losing
 *  its place, a tack closed or moved off the root) or moves out from under a
 *  still pointer never hears it leave: it lets go of the hover it set then.
 *  `place` is where the mark is drawn. */
function useMarkHover(item: LaneItem, place: string) {
  const byPointer = useRef(false);
  const byFocus = useRef(false);
  const held = useRef(item);
  held.current = item;
  const take = useCallback((which: { current: boolean }) => {
    if (!byPointer.current && !byFocus.current) {
      const key = holderKey(held.current);
      laneHolders.set(key, (laneHolders.get(key) ?? 0) + 1);
    }
    which.current = true;
    hoverItem(held.current);
  }, []);
  // The mark's last hold gone: one holder fewer for its item.
  const letGo = useCallback(() => {
    const key = holderKey(held.current);
    const left = (laneHolders.get(key) ?? 1) - 1;
    if (left > 0) {
      laneHolders.set(key, left);
      return;
    }
    laneHolders.delete(key);
    unhoverItem(held.current);
  }, []);
  const drop = useCallback((which: { current: boolean }) => {
    if (!which.current) return;
    which.current = false;
    if (!byPointer.current && !byFocus.current) letGo();
  }, [letGo]);
  useEffect(() => () => {
    if (!byPointer.current && !byFocus.current) return;
    byPointer.current = false;
    byFocus.current = false;
    letGo();
  }, [letGo]);
  const drawnAt = useRef(place);
  useEffect(() => {
    if (drawnAt.current === place) return;
    drawnAt.current = place;
    drop(byPointer);
  }, [place, drop]);
  return {
    onMouseEnter: () => take(byPointer),
    onMouseLeave: () => drop(byPointer),
    onFocus: () => {
      take(byFocus);
      if (keyboardInput) revealInColumn(item);
    },
    onBlur: () => drop(byFocus),
  };
}

/** Select a tack from its mark and open the column where it is listed: an
 *  open question's card in Briefs (or its row, while Activity is open),
 *  every other kind's row in Activity's Tacks tab (`selectTack` opens it). */
function selectLaneTack(id: string, kind: TackKind): void {
  selectTack(id);
  openScreeningPanel(
    kind !== "question" || useShell.getState().screeningTab === "activity" ? "activity" : "briefs",
  );
}

/** Select a change from its bar and open its row in Activity's Changes tab:
 *  the Review view's change, whatever call the Activity tab has selected. */
function selectLaneChange(id: string): void {
  selectReviewChange(id);
  openScreeningPanel("activity");
}

const pct = (f: number): string => `${f * 100}%`;

function currentRoot(): CompositionSummary | null {
  const summary = useProjectStore.getState().summary;
  return compositionOrRoot(summary, summary?.root_id ?? null);
}

/** I or O in Screening: set that end of the lane strip's range at the
 *  playhead (`laneMark`). The timeline's in/out points are Editing's. */
export function markScreeningRange(end: "in" | "out"): void {
  const root = currentRoot();
  if (!root) return;
  const held = screeningRange();
  const r = laneMark(held?.composition_id === root.id ? held : null, end, playheadTimeUs(), root);
  setScreeningRange(r && { composition_id: root.id, ...r });
}

export function clearScreeningRange(): void {
  setScreeningRange(null);
}

export function ScreeningLanes() {
  const root = useProjectStore((s) => compositionOrRoot(s.summary, s.summary?.root_id ?? null));
  if (!root) return null;
  return <Lanes root={root} />;
}

// The strip reads the lists; each mark reads its own selection and hover by
// id, so a hover moving between marks re-renders those two marks only.
function Lanes({ root }: { root: CompositionSummary }) {
  const { t } = useTranslation();
  useBriefsConsumer();
  useReviewConsumer();
  useKeyboardInputTracking();
  const briefs = useBriefs((s) => s.briefs);
  const tacks = useAgentActivity((s) => s.snapshot?.tacks ?? NO_TACKS);
  const changes = useCompositionChangeRanges(root.id);
  const changeLabel = useChangeMarkLabel();
  const summary = useProjectStore((s) => s.summary);
  const seekHintId = useId();

  const extentUs = useMemo(() => laneExtentUs(root.duration_us, changes), [root.duration_us, changes]);
  // Briefs and tacks inside a Group are drawn at each of its instances.
  const marks = useMemo(() => laneBriefs(briefs, root.id, summary), [briefs, root.id, summary]);
  const laneTackList = useMemo(() => laneTacks(tacks, root.id, summary), [tacks, root.id, summary]);
  const markerList = useMemo(() => laneMarkers(root.markers, extentUs), [root.markers, extentUs]);
  // Instances of one Group playing at once draw an item's marks at one
  // moment: one Tab stop for them, as they seek to the same frame.
  const briefStops = useMemo(() => firstAtMoment(marks.map((m) => [m.brief.id, m.startUs])), [marks]);
  const tackStops = useMemo(() => firstAtMoment(laneTackList.map((m) => [m.tack.id, m.startUs])), [laneTackList]);
  const tc = (us: number): string => formatTimecode(us, root.fps_num, root.fps_den);
  const at = (us: number) => pct(laneFraction(us, extentUs));
  const width = (a: number, b: number) => pct(laneFraction(b, extentUs) - laneFraction(a, extentUs));

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const widthPx = useWidth(bodyRef);
  useUiScale();
  const pointMarkHalfPx = uiPixels(UI_METRICS.screening.pointMarkHalfWidth);
  const markerFlagPx = uiPixels(UI_METRICS.screening.markerFlagWidth);
  const beginGesture = usePointerGesture();
  const seek = (tUs: number) => seekToClamped(laneSeekUs(tUs, root));
  // A drag in progress owns Esc: it cancels back to the range it started from.
  const dragging = useRef(false);
  // A range dragged from a change bar: the click its release makes is the
  // drag's, not a press on the bar.
  const draggedFromBar = useRef(false);

  // Esc drops a finished range, when nothing nearer owns the key: a text
  // field, a dialog or menu, an armed point pick on the player, or a handler
  // that already took it. One Esc, one level. Mounted for the strip's life, so
  // it runs before a drag's own Esc listener and before BriefMarks's dynamic
  // anchor listener, which register later.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented || dragging.current) return;
      if (isEditableTarget(e.target) || isInTransientWidget(e.target)) return;
      if (useBriefAnchor.getState().armed) return;
      if (screeningRange() === null) return;
      e.preventDefault();
      setScreeningRange(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    draggedFromBar.current = false;
    // Ctrl+click is macOS's secondary click: the context menu's, not a seek
    // that would also drop the range the menu acts on.
    if (e.button !== 0 || e.ctrlKey || !(extentUs > 0)) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest(`[${MARK_ATTR}]`)) return;
    // A press on a change bar stays the bar's (its focus, its click) until it
    // travels: then it is a range drag like any other on the rows.
    const onBar = target?.closest(`[${CHANGE_BAR_ATTR}]`) != null;
    const rect = e.currentTarget.getBoundingClientRect();
    const timeAt = (clientX: number) => laneTimeAt(clientX - rect.left, rect.width, extentUs);
    const startX = e.clientX;
    const startUs = timeAt(startX);
    if (!onBar) e.preventDefault();
    if (target?.closest(".screening-ruler")) {
      seek(startUs);
      dragging.current = true;
      const end = () => { dragging.current = false; };
      beginGesture(e.pointerId, { move: (ev) => seek(timeAt(ev.clientX)), release: end, cancel: end });
      return;
    }
    const before = screeningRange();
    let moved = false;
    // The film read at each move, not at the press: an edit landing mid-drag
    // can shorten it, and the range stays inside the film as it is now.
    const select = (clientX: number) => {
      const live = currentRoot();
      if (live?.id !== root.id) return;
      const r = laneRange(startUs, timeAt(clientX), live);
      setScreeningRange(r && { composition_id: live.id, ...r });
    };
    dragging.current = true;
    beginGesture(e.pointerId, {
      move: (ev) => {
        if (!moved && Math.abs(ev.clientX - startX) < LANE_DRAG_SLOP_PX) return;
        moved = true;
        draggedFromBar.current = onBar;
        select(ev.clientX);
      },
      release: (ev) => {
        dragging.current = false;
        if (moved) select(ev.clientX);
        else if (!onBar) {
          setScreeningRange(null);
          seek(startUs);
        }
      },
      cancel: () => {
        dragging.current = false;
        setScreeningRange(fitScreeningRange(before, useProjectStore.getState().summary));
      },
    });
  };
  // Right-click: a brief or a pointer for the place pressed (`LaneContextMenu.tsx`).
  const [menu, setMenu] = useState<LaneMenuAt | null>(null);
  const onContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!(extentUs > 0) || dragging.current) return;
    // A mark is read-only here and has no menu: its press seeks and selects.
    if (e.target instanceof Element && e.target.closest(`[${MARK_ATTR}]`)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const tUs = laneTimeAt(e.clientX - rect.left, rect.width, extentUs);
    const range = screeningRange();
    const inRange = range !== null && range.composition_id === root.id && tUs >= range.t_us && tUs <= range.end_t_us;
    // Stopped where the user pressed, so the frame the menu names is the one
    // the brief and the pointer get, not one playback moved on to.
    transportPause();
    if (!inRange) seek(tUs);
    setMenu({ x: e.clientX, y: e.clientY, inRange });
  };
  const onClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!draggedFromBar.current) return;
    draggedFromBar.current = false;
    e.stopPropagation();
  };

  return (
    <div className="screening-lane-strip">
      <div className="screening-lane-heads">
        {/* Keeps the 6-row grid aligned with the ruler row in `.screening-lane-body`. */}
        <span className="screening-lane-ruler-head" aria-hidden="true" />
        <LaneHead icon={Flag} label={t("shell.lanes.markers")} />
        <LaneHead icon={ListTodo} label={t("shell.lanes.briefs")} />
        <LaneHead icon={Film} label={t("shell.lanes.edit")} />
        <LaneHead icon={AudioLines} label={t("shell.lanes.audio")} />
        <LaneHead icon={Sparkles} label={t("shell.lanes.changes")} />
      </div>
      <div
        ref={bodyRef}
        className="screening-lane-body"
        data-testid="screening-lane-body"
        onPointerDown={onPointerDown}
        onClickCapture={onClickCapture}
        onContextMenu={onContextMenu}
      >
        <Ruler root={root} extentUs={extentUs} widthPx={widthPx} />
        <div className="screening-lane-row screening-lane-markers" role="group" aria-label={t("shell.lanes.markers")}>
          {markerList.map(({ marker, startUs, endUs }) => {
            const name = marker.label.trim() || t("kinds.marker");
            const label = endUs === null
              ? t("shell.lanes.marker", { at: tc(startUs), name })
              : t("shell.lanes.marker_span", { start: tc(startUs), end: tc(endUs), name });
            const edge = endUs === null
              ? laneEndEdge(laneFraction(startUs, extentUs), widthPx, markerFlagPx)
              : undefined;
            return (
              <button
                key={marker.id}
                type="button"
                {...markProps}
                data-testid="lane-marker"
                data-marker-id={marker.id}
                data-edge={edge}
                className={endUs === null ? "screening-lane-marker is-mark" : "screening-lane-marker is-span"}
                aria-label={label}
                title={label}
                style={{
                  left: at(startUs),
                  ...(endUs === null ? {} : { width: width(startUs, endUs) }),
                  ["--lane-marker-hue" as string]: marker.color_hint,
                }}
                // Read-only: a press seeks, and so does a double-click (two
                // presses at one place). Moving, renaming and removing a
                // marker are Editing's.
                onClick={() => seek(startUs)}
              />
            );
          })}
        </div>
        <div className="screening-lane-row" role="group" aria-label={t("shell.lanes.briefs")}>
          {marks.map(({ brief, n, startUs, endUs, instance }, i) => {
            const text = truncateBriefText(brief.text);
            const edge = endUs === null
              ? laneEdge(laneFraction(startUs, extentUs), widthPx, pointMarkHalfPx, POINT_MARK_EDGE_FALLBACK)
              : undefined;
            return (
              <BriefMark
                key={markKey(brief.id, instance)}
                id={brief.id}
                instance={instance}
                tabStop={briefStops[i]!}
                n={n}
                text={text}
                label={endUs === null
                  ? t("shell.lanes.brief_mark", { n, at: tc(startUs), text })
                  : t("shell.lanes.brief_span", { n, start: tc(startUs), end: tc(endUs), text })}
                left={at(startUs)}
                width={endUs === null ? null : width(startUs, endUs)}
                edge={edge}
                seekUs={laneSeekUs(startUs, root)}
              />
            );
          })}
          {laneTackList.map(({ tack, startUs, endUs, instance }, i) => (
            <TackMark
              key={markKey(tack.id, instance)}
              id={tack.id}
              instance={instance}
              tabStop={tackStops[i]!}
              kind={tack.kind}
              label={t(`shell.lanes.${tack.kind}`, { at: tc(startUs), text: truncateBriefText(tack.label) })}
              left={at(startUs)}
              width={endUs === null ? null : width(startUs, endUs)}
              edge={endUs === null
                ? laneEdge(laneFraction(startUs, extentUs), widthPx, pointMarkHalfPx, POINT_MARK_EDGE_FALLBACK)
                : undefined}
              seekUs={laneSeekUs(startUs, root)}
            />
          ))}
        </div>
        <FilmRow root={root} extentUs={extentUs} widthPx={widthPx} at={at} width={width} />
        <AudioRow root={root} extentUs={extentUs} widthPx={widthPx} at={at} width={width} />
        <div className="screening-lane-row screening-lane-changes" role="group" aria-label={t("shell.lanes.changes")}>
          {changes.map((c, i) => {
            const span = laneFraction(c.tEndUs, extentUs) - laneFraction(c.tStartUs, extentUs);
            return (
              <ChangeMark
                key={`${c.changeId}-${i}`}
                id={c.changeId}
                cls={c.cls}
                historical={c.historical === true}
                narrow={span * widthPx < LANE_NARROW_CHANGE_PX}
                worded={span * widthPx >= LANE_WORDED_CHANGE_PX}
                label={changeLabel(c)}
                left={at(c.tStartUs)}
                width={pct(span)}
                seekUs={laneSeekUs(c.tStartUs, root)}
                seekHintId={seekHintId}
              />
            );
          })}
          <span id={seekHintId} hidden>{t("shell.lanes.change_seek_hint")}</span>
        </div>
        <SelectedRange root={root} at={at} width={width} />
        <RangeBar root={root} extentUs={extentUs} widthPx={widthPx} at={at} width={width} />
        <AgentPlayhead root={root} extentUs={extentUs} widthPx={widthPx} at={at} width={width} />
        <UserPlayhead root={root} extentUs={extentUs} widthPx={widthPx} at={at} />
      </div>
      {menu && <LaneContextMenu at={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const markProps = { [MARK_ATTR]: "" };

/** A Briefs-row mark's identity: its item, and the Group instance it is drawn
 *  at, so each instance's mark keeps its own hover and focus. */
function markKey(id: string, instance: string | null): string {
  return instance === null ? id : `${id}@${instance}`;
}

/** Per mark, given as its item and start: whether it is the first of its
 *  item at that start, the one the Tab order keeps. */
function firstAtMoment(marks: ReadonlyArray<readonly [string, number]>): boolean[] {
  const seen = new Set<string>();
  return marks.map(([id, startUs]) => {
    const key = `${id}\u0000${startUs}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface MarkProps {
  id: string;
  /** The Group instance the mark is drawn at; null on the root itself. */
  instance: string | null;
  /** Whether the Tab order holds it: not for a second mark of its item at
   *  the same moment, which does what the first does. */
  tabStop: boolean;
  label: string;
  /** Its left edge on the strip, a percentage. */
  left: string;
  /** A span's width, a percentage; null for a point mark. */
  width: string | null;
  /** Edge alignment for point marks near the strip's left or right border. */
  edge?: "start" | "end" | undefined;
  /** The frame a press seeks to. */
  seekUs: number;
}

/** A brief's mark or span: a press selects it, brings its card into view and
 *  seeks to it. */
const BriefMark = memo(function BriefMark({ id, instance, tabStop, n, text, label, left, width, edge, seekUs }: MarkProps & { n: number; text: string }) {
  const selected = useIsBriefSelected(id);
  const hovered = useIsBriefHovered(id);
  const item = useMemo<LaneItem>(() => ({ kind: "brief", id }), [id]);
  const hover = useMarkHover(item, `${left} ${width} ${edge ?? ""}`);
  return (
    <button
      type="button"
      {...markProps}
      {...hover}
      data-testid="lane-brief"
      data-brief-id={id}
      data-instance={instance ?? undefined}
      data-edge={edge}
      tabIndex={tabStop ? undefined : -1}
      className={width === null ? "screening-lane-brief is-mark" : "screening-lane-brief is-span"}
      aria-label={label}
      aria-pressed={selected}
      data-hovered={hovered || undefined}
      title={label}
      style={{ left, ...(width === null ? {} : { width }) }}
      onClick={() => {
        revealBrief(id);
        seekToClamped(seekUs);
      }}
    >
      {/* A point is a numbered pin on a stem; a range a bracket across its
          span with the brief's number and words on it. */}
      {width === null
        ? <span className="screening-lane-brief-pin" aria-hidden="true">{n}</span>
        : (
          <span className="screening-lane-brief-chip" aria-hidden="true">
            <b>{n}</b>
            <span>{text}</span>
          </span>
        )}
    </button>
  );
});

/** An open tack's mark or span in its kind's look: a press selects it where
 *  the column lists it and seeks to it. */
const TackMark = memo(function TackMark({ id, instance, tabStop, kind, label, left, width, edge, seekUs }: MarkProps & { kind: TackKind }) {
  const selected = useIsReviewFocused("tack", id);
  const hovered = useIsReviewHovered("tack", id);
  const item = useMemo<LaneItem>(() => ({ kind: "tack", id }), [id]);
  const hover = useMarkHover(item, `${left} ${width} ${edge ?? ""}`);
  return (
    <button
      type="button"
      {...markProps}
      {...hover}
      data-testid="lane-tack"
      data-tack-id={id}
      data-instance={instance ?? undefined}
      data-edge={edge}
      tabIndex={tabStop ? undefined : -1}
      data-kind={kind}
      data-selected={selected || undefined}
      data-hovered={hovered || undefined}
      className={`screening-lane-tack kind-${kind} ${width === null ? "is-mark" : "is-span"}`}
      aria-label={label}
      aria-pressed={selected}
      title={label}
      style={{ left, ...(width === null ? {} : { width }) }}
      onClick={() => {
        selectLaneTack(id, kind);
        seekToClamped(seekUs);
      }}
    >
      {kind === "question"
        ? "?"
        : <AppIcon icon={TACK_ICON[kind]} size="fine" className="screening-lane-tack-icon" aria-hidden />}
    </button>
  );
});

interface ChangeMarkProps extends Omit<MarkProps, "width" | "instance" | "tabStop"> {
  cls: string;
  historical: boolean;
  /** Too thin to hit as drawn: it takes the press from a little around it. */
  narrow: boolean;
  /** Wide enough to name its class in words. */
  worded: boolean;
  width: string;
  /** The hidden "Enter again to seek" line, read while it is selected. */
  seekHintId: string;
}

/** One range of an unreviewed change. Not a toggle: a press selects its
 *  change and opens its row; a second press on the selected one, or a
 *  double-click, seeks to it. */
const ChangeMark = memo(function ChangeMark({ id, cls, historical, narrow, worded, label, left, width, seekUs, seekHintId }: ChangeMarkProps) {
  const { t } = useTranslation();
  // Lit for any focus of its change; selected for the lane's own, the
  // Review view's, which a second press seeks to.
  const lit = useIsReviewFocused("change", id);
  const selected = useIsReviewFocused("change", id, "review");
  const hovered = useIsReviewHovered("change", id);
  const item = useMemo<LaneItem>(() => ({ kind: "change", source: "review", id }), [id]);
  const hover = useMarkHover(item, `${left} ${width}`);
  const jump = () => {
    selectLaneChange(id);
    seekToClamped(seekUs);
  };
  return (
    <button
      type="button"
      {...{ [CHANGE_BAR_ATTR]: "" }}
      {...hover}
      data-testid="lane-change"
      data-change-id={id}
      data-change-class={cls}
      data-selected={lit || undefined}
      data-hovered={hovered || undefined}
      className={`screening-lane-change is-${cls}${historical ? " is-historical" : ""}${narrow ? " is-narrow" : ""}`}
      aria-label={label}
      aria-describedby={selected ? seekHintId : undefined}
      title={label}
      style={{ left, width }}
      // A second press on the selected change is the keyboard's
      // double-click: Enter selects, Enter again seeks.
      onClick={() => (selected ? jump() : selectLaneChange(id))}
      onDoubleClick={jump}
    >
      {worded && (
        <span className="screening-lane-change-word" aria-hidden="true">
          <AppIcon icon={CHANGE_ICON[cls] ?? PencilLine} size="fine" aria-hidden />
          {t(`shell.lanes.change_class.${cls}`, { defaultValue: cls })}
        </span>
      )}
    </button>
  );
});

/** A row's name with its icon, in the strip's left column. */
function LaneHead({ icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="screening-lane-head" aria-hidden="true">
      <AppIcon icon={icon} size="body" aria-hidden />
      <span>{label}</span>
    </span>
  );
}

/** How long the range bar's copy button shows how the copy went. */
const RANGE_BAR_OUTCOME_MS = 2000;

/** Default edge fraction used before ResizeObserver measures the strip width. */
const LANE_EDGE_FALLBACK = 0.12;
/** Default edge fraction for compact point marks before measurement. */
const POINT_MARK_EDGE_FALLBACK = 0.03;

/** Near the strip's ends a label centred on its place would hang out of the
 *  strip: there it aligns to the place's inner side instead. Uses the
 *  measured pixel width once available, falling back to a fraction before the
 *  first layout measurement. */
function laneEdge(
  fraction: number,
  widthPx: number,
  halfWidthPx: number,
  fallbackFraction = LANE_EDGE_FALLBACK,
): "start" | "end" | undefined {
  const edge = widthPx > 0 ? Math.min(0.5, halfWidthPx / widthPx) : fallbackFraction;
  if (fraction < edge) return "start";
  if (fraction > 1 - edge) return "end";
  return undefined;
}

/** A right-hanging mark (marker flag) only needs flipping near the right edge. */
function laneEndEdge(
  fraction: number,
  widthPx: number,
  rightExtentPx: number,
  fallbackFraction = POINT_MARK_EDGE_FALLBACK,
): "end" | undefined {
  const edge = widthPx > 0 ? Math.min(1, rightExtentPx / widthPx) : fallbackFraction;
  return fraction > 1 - edge ? "end" : undefined;
}

/** Over the dragged range: write a brief for it, or copy it for the agent,
 *  without the right-click menu. Hangs over the ruler at the range's middle. */
function RangeBar({
  root, extentUs, widthPx, at, width,
}: {
  root: CompositionSummary;
  extentUs: number;
  widthPx: number;
  at: (us: number) => string;
  width: (a: number, b: number) => string;
}) {
  const { t } = useTranslation();
  useUiScale();
  const range = useScreeningRange((s) => (s.range?.composition_id === root.id ? s.range : null));
  const [outcome, setOutcome] = useState<"copied" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => setOutcome(null), [range]);
  if (range === null) return null;
  const target = rangePointerTarget();
  const show = (next: "copied" | "failed") => {
    if (timer.current) clearTimeout(timer.current);
    setOutcome(next);
    timer.current = setTimeout(() => setOutcome(null), RANGE_BAR_OUTCOME_MS);
  };
  const startFrac = laneFraction(range.t_us, extentUs);
  const endFrac = laneFraction(range.end_t_us, extentUs);
  const mid = (startFrac + endFrac) / 2;
  const barWidthPx = uiPixels(UI_METRICS.screening.rangeBarWidth);
  const edgeInsetPx = uiPixels(UI_METRICS.screening.edgeInset);
  const halfBarPx = Math.ceil(barWidthPx / 2) + edgeInsetPx;
  const edge = laneEdge(mid, widthPx, halfBarPx);

  // Keep the bar inside the clipped card even when a narrow strip cannot fit
  // it hanging off the range's start or end edge.
  let anchorStyle: { left: string; width: string } = {
    left: at(range.t_us),
    width: width(range.t_us, range.end_t_us),
  };
  let effectiveEdge = edge;
  if (widthPx > 0) {
    if (widthPx <= barWidthPx + edgeInsetPx * 2) {
      anchorStyle = { left: "0%", width: "100%" };
      effectiveEdge = undefined;
    } else if (edge === "start" && startFrac * widthPx + barWidthPx + edgeInsetPx > widthPx) {
      anchorStyle = { left: "0%", width: "100%" };
      effectiveEdge = "end";
    } else if (edge === "end" && endFrac * widthPx - barWidthPx - edgeInsetPx < 0) {
      anchorStyle = { left: "0%", width: "100%" };
      effectiveEdge = "start";
    }
  }
  return (
    <span
      className="screening-lane-range-bar-anchor"
      data-edge={effectiveEdge}
      style={anchorStyle}
    >
      <span className="screening-lane-range-bar" role="toolbar" aria-label={t("shell.lanes.range_bar.label")} {...markProps}>
        <button type="button" onClick={() => openBriefComposer({ anchor: "range" })}>
          <AppIcon icon={PencilLine} size="fine" aria-hidden />
          {t("shell.lanes.range_bar.brief")}
        </button>
        <span className="screening-lane-range-bar-dot" aria-hidden="true">·</span>
        <button
          type="button"
          disabled={!canCopyPointer(target)}
          onClick={() => {
            void copyPointerLine(target).then(
              () => show("copied"),
              (e: unknown) => {
                console.warn("copy for the agent:", e);
                show("failed");
              },
            );
          }}
        >
          <AppIcon icon={Link2Icon} size="fine" aria-hidden />
          {t(outcome === "copied" ? "shell.agent_link.copied" : "shell.lanes.range_bar.copy")}
        </button>
        <span className="sr-only" role="status">
          {outcome === "copied" ? t("shell.agent_link.copied") : outcome === "failed" ? t("shell.lanes.range_bar.copy_failed") : ""}
        </span>
      </span>
    </span>
  );
}

/** The body's width in px, for the ruler's tick density. */
function useWidth(ref: { current: HTMLElement | null }): number {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setW(Math.round(e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** The timeline ruler's tick model over the whole film. */
function Ruler({ root, extentUs, widthPx }: { root: CompositionSummary; extentUs: number; widthPx: number }) {
  const uiScale = useUiScale();
  const model = useMemo(
    () =>
      extentUs > 0 && widthPx > 0
        ? computeRulerModel({
            fpsNum: root.fps_num,
            fpsDen: root.fps_den,
            pxPerSec: widthPx / (extentUs / 1_000_000),
            totalSec: extentUs / 1_000_000,
            scrollLeftPx: 0,
            viewportWidthPx: widthPx,
            overscanPx: 0,
            uiScale,
          })
        : null,
    [root.fps_num, root.fps_den, extentUs, widthPx, uiScale],
  );
  return (
    <div className="screening-ruler" aria-hidden="true">
      {model?.ticks.map((tick) => (
        <span
          key={tick.frame}
          className={tick.isMajor ? "screening-ruler-tick is-major" : "screening-ruler-tick"}
          style={{ left: tick.xPx }}
        >
          {tick.label !== undefined && <span className="screening-ruler-label">{tick.label}</span>}
        </span>
      ))}
    </div>
  );
}

/** The dragged range: a leaf, since a drag rewrites it on every pointer move. */
function SelectedRange({
  root, at, width,
}: {
  root: CompositionSummary;
  at: (us: number) => string;
  width: (a: number, b: number) => string;
}) {
  const { t } = useTranslation();
  const range = useScreeningRange((s) => (s.range?.composition_id === root.id ? s.range : null));
  if (range === null) return null;
  const tc = (us: number): string => formatTimecode(us, root.fps_num, root.fps_den);
  return (
    <span
      role="img"
      data-testid="screening-range"
      className="screening-lane-range"
      aria-label={t("shell.lanes.range", { start: tc(range.t_us), end: tc(range.end_t_us) })}
      style={{ left: at(range.t_us), width: width(range.t_us, range.end_t_us) }}
    />
  );
}

/** The user's playhead with the film's timecode over the ruler: a leaf on
 *  the frame-rate subscription. */
function UserPlayhead({
  root, extentUs, widthPx, at,
}: {
  root: CompositionSummary;
  extentUs: number;
  widthPx: number;
  at: (us: number) => string;
}) {
  const { t } = useTranslation();
  useUiScale();
  const timeUs = usePlayheadStore((s) => s.timeUs);
  const halfPx = uiPixels(UI_METRICS.screening.playheadTagHalfWidth);
  return (
    <span
      data-testid="screening-playhead"
      data-t-us={timeUs}
      className="screening-lane-playhead"
      aria-label={t("shell.lanes.playhead")}
      role="img"
      style={{ left: at(timeUs) }}
    >
      <span
        className="screening-lane-playhead-tc"
        data-edge={laneEdge(laneFraction(timeUs, extentUs), widthPx, halfPx)}
        aria-hidden="true"
      >
        {formatTimecode(timeUs, root.fps_num, root.fps_den)}
      </span>
    </span>
  );
}

/** The agent's playhead and focus span on the root (ADR 0167): `working`
 *  full, `viewing` dimmed, `idle` not drawn. */
function AgentPlayhead({
  root, extentUs, widthPx, at, width,
}: {
  root: CompositionSummary;
  extentUs: number;
  widthPx: number;
  at: (us: number) => string;
  width: (a: number, b: number) => string;
}) {
  const { t } = useTranslation();
  useUiScale();
  const presence = useAgentPresence();
  const summary = useProjectStore((s) => s.summary);
  const place = presence?.place ?? null;
  const mark = useMemo(() => presenceMarkOn(summary, root.id, place), [summary, root.id, place]);
  if (presence === null || presence.state === "idle" || mark === null) return null;
  const name = mark.others > 0 ? `${presence.client} +${mark.others}` : presence.client;
  const halfPx = uiPixels(UI_METRICS.screening.agentTagHalfWidth);
  return (
    <>
      {mark.t_end_us !== undefined && (
        <span
          aria-hidden="true"
          data-state={presence.state}
          className="agent-playhead-span screening-lane-agent-span"
          style={{ left: at(mark.t_us), width: width(mark.t_us, mark.t_end_us) }}
        />
      )}
      <span
        data-testid="screening-agent-playhead"
        data-state={presence.state}
        role="img"
        aria-label={t("shell.lanes.agent_playhead", { client: name })}
        className="agent-playhead screening-lane-agent"
        style={{ left: at(mark.t_us) }}
      >
        <span className="agent-playhead-line" />
        <span
          className="screening-lane-agent-tag"
          data-edge={laneEdge(laneFraction(mark.t_us, extentUs), widthPx, halfPx)}
          aria-hidden="true"
        >
          {name}
        </span>
      </span>
    </>
  );
}
