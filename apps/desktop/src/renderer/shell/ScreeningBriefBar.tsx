// Directing's persistent inline brief bar below the lane strip (ADR 0170,
// ADR 0165 places): a place pill (Frame, Point, Range or Clip), a single-line
// prompt field, a live shortcut hint and a primary send button. Replaces the
// floating popover in Directing while Editing keeps `BriefComposer.tsx`.
//
// The place pill tracks the live session state automatically (a dragged range,
// a picked point, otherwise the frame under the playhead) unless the user
// picks a different kind from its menu. Choosing Point without a pending point
// arms the player (`state/briefAnchorStore.ts`); clicking the frame sets it
// and moves focus straight to the text field. `N` (and lane/column triggers)
// bumps `focusRequest` in `state/briefComposerStore.ts` to focus the field.
// Esc inside the field disarms an active point pick and blurs without dropping
// the user's range or pending point (one Esc, one level).
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  ArrowUpIcon,
  BracketsIcon,
  CheckIcon,
  ChevronDownIcon,
  CrosshairIcon,
  FilmIcon,
  PlusIcon,
  RectangleHorizontalIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppIcon } from "../components/AppIcon";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { Button } from "../components/ui/button";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import { armPointAnchor, clearPendingPoint, pendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { useBriefComposer } from "../state/briefComposerStore";
import { selectBrief } from "../state/briefSelectionStore";
import { briefRefusalText, createBrief } from "../state/briefsStore";
import { playheadTimeUs, usePlayheadTimeUsThrottled } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { screeningRange, setScreeningRange, useScreeningRange } from "../state/screeningRangeStore";
import { currentSelection, usePrimaryLayerId } from "../state/selectionStore";
import { BRIEF_TEXT_LIMIT } from "../../shared/brief";
import {
  BRIEF_ANCHOR_KINDS,
  anchorPlace,
  defaultAnchorKind,
  placePointerTarget,
  type BriefAnchorKind,
  type BriefAnchorSources,
} from "./briefComposerModel";

const ANCHOR_ICON: Record<BriefAnchorKind, LucideIcon> = {
  frame: RectangleHorizontalIcon,
  point: CrosshairIcon,
  range: BracketsIcon,
  clip: FilmIcon,
};

export function ScreeningBriefBar({ hasContent }: { hasContent?: boolean } = {}) {
  const { t } = useTranslation();
  const summary = useProjectStore((s) => s.summary);
  const pending = useBriefAnchor((s) => s.pending);
  const armed = useBriefAnchor((s) => s.armed);
  const range = useScreeningRange((s) => s.range);
  const clipLayerId = usePrimaryLayerId();
  const playheadUs = usePlayheadTimeUsThrottled();
  const focusRequest = useBriefComposer((s) => s.focusRequest);
  const binding = useEffectiveBindings("newBrief");
  const shortcut = binding ? resolveAccelerator(binding) : "";
  const canPickPoint = summary !== null && (hasContent ?? summary.layer_count > 0);
  const hasContentRef = useRef(hasContent);
  hasContentRef.current = hasContent;

  const [explicitKind, setExplicitKind] = useState<BriefAnchorKind | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const barRef = useRef<HTMLFormElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const armedHere = useRef(false);
  const mounted = useRef(true);
  // Synchronous guard against double-submitting before React commits `busy`.
  const submittingRef = useRef<object | null>(null);
  const focusInputAfterMenu = useRef(false);
  const menuCloseReason = useRef<string | null>(null);

  // Project switches clear draft text, explicit anchor and any armed point pick.
  const projectId = summary?.project_id ?? null;
  const lastProjectId = useRef(projectId);
  useEffect(() => {
    if (lastProjectId.current === projectId) return;
    lastProjectId.current = projectId;
    submittingRef.current = null;
    setText("");
    setExplicitKind(null);
    setError(null);
    setBusy(false);
    if (armedHere.current && useBriefAnchor.getState().armed) armPointAnchor(false);
    armedHere.current = false;
  }, [projectId]);

  // Lower any point-picking arming this bar raised when Directing unmounts.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (armedHere.current && useBriefAnchor.getState().armed) armPointAnchor(false);
    };
  }, []);

  // Dragging or marking a new range switches the pill to follow it (and lowers
  // any point pick waiting on the player).
  const prevRange = useRef(range);
  useEffect(() => {
    if (prevRange.current === range) return;
    prevRange.current = range;
    if (range !== null) {
      setExplicitKind(null);
      if (armedHere.current) {
        armedHere.current = false;
        armPointAnchor(false);
      }
    }
  }, [range]);

  // Setting a pending point selects Point; if this bar armed the player for it,
  // focus moves straight into the text field so the user can type immediately.
  const prevPending = useRef(pending);
  useEffect(() => {
    if (prevPending.current === pending) return;
    prevPending.current = pending;
    if (pending !== null) {
      setExplicitKind("point");
      if (armedHere.current) {
        armedHere.current = false;
        inputRef.current?.focus({ preventScroll: true });
      }
    } else if (!useBriefAnchor.getState().armed) {
      setExplicitKind((prev) => (prev === "point" ? null : prev));
    }
  }, [pending]);

  // If the player disarms externally (e.g. Esc on the player while armed) with
  // no point placed, release the explicit Point selection so the pill falls back.
  const prevArmed = useRef(armed);
  useEffect(() => {
    if (prevArmed.current === armed) return;
    prevArmed.current = armed;
    if (!armed && useBriefAnchor.getState().pending === null) {
      armedHere.current = false;
      setExplicitKind((prev) => (prev === "point" ? null : prev));
    }
  }, [armed]);

  // Disarm if the player loses all content while waiting for a point click
  // (PreviewSurface unmounts BriefMarks when empty).
  useEffect(() => {
    if (canPickPoint) return;
    if (armedHere.current || useBriefAnchor.getState().armed) {
      armedHere.current = false;
      armPointAnchor(false);
    }
    if (useBriefAnchor.getState().pending === null) {
      setExplicitKind((prev) => (prev === "point" ? null : prev));
    }
  }, [canPickPoint]);

  // Focus requests from N, the palette, the range bar, the lane context menu or
  // "Add a new brief…": select any requested anchor and focus the text field.
  const lastFocusRequest = useRef(focusRequest);
  useEffect(() => {
    if (focusRequest === lastFocusRequest.current) return;
    lastFocusRequest.current = focusRequest;
    const asked = useBriefComposer.getState().anchor;
    const sel = currentSelection();
    const liveSummary = useProjectStore.getState().summary;
    const live: BriefAnchorSources = {
      summary: liveSummary,
      playheadUs: playheadTimeUs(),
      pending: useBriefAnchor.getState().pending,
      range: useScreeningRange.getState().range,
      clipLayerId: sel.kind === "layers" ? sel.primary : null,
    };
    const liveCanPickPoint = liveSummary !== null && (hasContentRef.current ?? liveSummary.layer_count > 0);
    if (asked !== null) {
      if (anchorPlace(asked, live) !== null) {
        setExplicitKind(asked);
        if (asked !== "point" && armedHere.current) {
          armedHere.current = false;
          armPointAnchor(false);
        }
      } else if (asked === "point" && liveCanPickPoint) {
        setExplicitKind("point");
        armedHere.current = true;
        armPointAnchor(true);
      }
    }
    setError(null);
    let cancelled = false;
    const focusInput = () => {
      if (cancelled) return;
      const input = inputRef.current;
      if (!input?.isConnected) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      input.focus({ preventScroll: true });
    };
    focusInput();
    // LANDMINE: Base UI's FloatingFocusManager (e.g. SearchPalette closing on
    // command activation) queues returnFocus as a microtask during unmount,
    // after this effect runs. Re-assert focus once that microtask settles
    // unless another dialog or menu took over.
    queueMicrotask(focusInput);
    return () => {
      cancelled = true;
    };
  }, [focusRequest]);

  const sources: BriefAnchorSources = { summary, playheadUs, pending, range, clipLayerId };
  const placeOf = (k: BriefAnchorKind) => anchorPlace(k, sources);
  const kind: BriefAnchorKind =
    explicitKind !== null && (placeOf(explicitKind) !== null || (explicitKind === "point" && armed))
      ? explicitKind
      : defaultAnchorKind(sources);
  const picking = armed && kind === "point";
  const available = (k: BriefAnchorKind): boolean => placeOf(k) !== null || (k === "point" && canPickPoint);

  const describe = (k: BriefAnchorKind): string => {
    const place = placeOf(k);
    if (place !== null && summary !== null) {
      const target = placePointerTarget(place, summary);
      if (target) return t(target.descriptionKey, target.values);
    }
    if (k === "point") {
      if (!canPickPoint) return t("shell.empty.hint");
      return t(armed ? "shell.new_brief.point_armed" : "shell.new_brief.point_pick");
    }
    if (k === "range") return t("shell.new_brief.range_none");
    if (k === "clip") return t("shell.new_brief.clip_none");
    return "";
  };

  const pillLabel = (): string => {
    if (picking) return t("shell.new_brief.point_armed_pill");
    const place = placeOf(kind);
    if (place !== null && summary !== null) {
      const target = placePointerTarget(place, summary);
      if (target) return t(target.descriptionKey, target.values);
    }
    return t(`shell.new_brief.${kind}`);
  };

  const choose = (next: BriefAnchorKind) => {
    if (next === "point" && pending === null && !canPickPoint) return;
    setExplicitKind(next);
    setError(null);
    if (next === "point" && pending === null) {
      armedHere.current = true;
      armPointAnchor(true);
    } else {
      if (armedHere.current) {
        armedHere.current = false;
        armPointAnchor(false);
      }
      focusInputAfterMenu.current = true;
    }
  };

  const cancelPointPick = () => {
    armedHere.current = false;
    if (useBriefAnchor.getState().armed) armPointAnchor(false);
    if (useBriefAnchor.getState().pending === null) {
      setExplicitKind((prev) => (prev === "point" ? null : prev));
    }
  };

  // Frame time is read live on submission rather than from the throttled state.
  const livePlace = () => anchorPlace(kind, { ...sources, playheadUs: playheadTimeUs() });
  const trimmed = text.trim();
  const place = placeOf(kind);
  const canSubmit = !busy && trimmed !== "" && trimmed.length <= BRIEF_TEXT_LIMIT && place !== null;

  const submit = async () => {
    if (submittingRef.current !== null) return;
    const at = livePlace();
    if (!canSubmit || at === null) return;
    const attempt = {};
    submittingRef.current = attempt;
    setBusy(true);
    setError(null);
    // An async IPC response can settle after a project switch or unmount:
    // drop only the anchor this submission used, in the same project.
    const submitProjectId = summary?.project_id;
    const usedPoint = pendingPoint();
    const usedRange = screeningRange();
    try {
      const brief = await createBrief({ text: trimmed, place: at });
      if (useProjectStore.getState().summary?.project_id !== submitProjectId) return;
      selectBrief(brief.id);
      if (at.kind === "point" && pendingPoint() === usedPoint) clearPendingPoint();
      if (at.kind === "range" && screeningRange() === usedRange) setScreeningRange(null);
      if (!mounted.current) return;
      setText("");
      setExplicitKind(null);
      setError(null);
      setBusy(false);
      // Release focus from the bar after placing so playback and single-key
      // shortcuts (Space, I/O, N) work again immediately.
      const active = document.activeElement;
      if (active instanceof HTMLElement && barRef.current?.contains(active)) {
        active.blur();
      }
    } catch (e) {
      if (!mounted.current) return;
      if (useProjectStore.getState().summary?.project_id !== submitProjectId) return;
      setError(briefRefusalText(e, t, "shell.new_brief.failed"));
      setBusy(false);
    } finally {
      if (submittingRef.current === attempt) submittingRef.current = null;
    }
  };

  const onFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submit();
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // One Esc, one level: leave the bar without dropping a dragged range or
      // pending point; disarm only an unfinished point pick.
      e.preventDefault();
      e.stopPropagation();
      if (picking) cancelPointPick();
      e.currentTarget.blur();
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!e.altKey && !e.shiftKey) void submit();
    }
  };

  const currentPill = pillLabel();

  return (
    <form
      ref={barRef}
      className="screening-brief-bar"
      data-testid="screening-brief-bar"
      data-focus-group=""
      data-place-kind={kind}
      data-picking={picking || undefined}
      aria-label={t("shell.new_brief.bar_label")}
      onSubmit={onFormSubmit}
    >
      {picking && (
        <div className="screening-brief-status" role="status" data-testid="screening-brief-picking">
          <span>{t("shell.new_brief.point_armed")}</span>
          <Button type="button" size="xs" variant="ghost" onClick={cancelPointPick}>
            {t("shell.new_brief.cancel")}
          </Button>
        </div>
      )}
      <div className="screening-brief-bar-row">
        <span className="screening-brief-lead" aria-hidden="true">
          <AppIcon icon={PlusIcon} size="body" />
        </span>

        <MenuPrimitive.Root
          onOpenChange={(open, details) => {
            menuCloseReason.current = open ? null : details.reason;
          }}
        >
          <MenuPrimitive.Trigger
            type="button"
            className="screening-brief-place"
            data-testid="screening-brief-place"
            data-place-kind={kind}
            data-picking={picking || undefined}
            aria-label={t("shell.new_brief.place_label", { place: currentPill })}
            title={currentPill}
            disabled={busy || summary === null}
          >
            <AppIcon icon={ANCHOR_ICON[kind]} size="caption" aria-hidden />
            <span className="screening-brief-place-label">{currentPill}</span>
            <AppIcon icon={ChevronDownIcon} size="fine" className="screening-brief-place-chevron" aria-hidden />
          </MenuPrimitive.Trigger>
          <MenuPrimitive.Portal>
            <AppMenuPositioner side="top" align="start" sideOffset={6} className="app-popup-positioner">
              <MenuPrimitive.Popup
                className="app-menu-list screening-brief-place-menu"
                data-testid="screening-brief-place-menu"
                finalFocus={() => {
                  const reason = menuCloseReason.current;
                  menuCloseReason.current = null;
                  if (reason === "outside-press" || reason === "focus-out") {
                    focusInputAfterMenu.current = false;
                    return false;
                  }
                  if (focusInputAfterMenu.current) {
                    focusInputAfterMenu.current = false;
                    return inputRef.current ?? false;
                  }
                  // When Point armed the player, stand aside so the closing
                  // menu does not refocus the pill or steal focus once a point
                  // lands; only an explicit Escape dismiss returns to the pill.
                  if (reason === "escape-key") return true;
                  if (armedHere.current) return false;
                  if (reason === "item-press") return inputRef.current ?? false;
                  return false;
                }}
              >
                <MenuPrimitive.RadioGroup
                  value={kind}
                  aria-label={t("shell.new_brief.anchor")}
                  onValueChange={(next) => choose(next as BriefAnchorKind)}
                >
                  {BRIEF_ANCHOR_KINDS.map((k) => {
                    const enabled = available(k);
                    const selected = k === kind;
                    return (
                      <MenuPrimitive.RadioItem
                        key={k}
                        value={k}
                        disabled={!enabled}
                        closeOnClick
                        className="app-menu-item screening-brief-place-item"
                        data-testid={`screening-brief-place-${k}`}
                      >
                        <span className="app-menu-item-check" aria-hidden="true">
                          {selected && <AppIcon icon={CheckIcon} size="caption" />}
                        </span>
                        <span className="screening-brief-place-option">
                          <span className="screening-brief-place-option-title">
                            <AppIcon icon={ANCHOR_ICON[k]} size="caption" aria-hidden />
                            <span>{t(`shell.new_brief.${k}`)}</span>
                          </span>
                          <span className="screening-brief-place-option-desc">{describe(k)}</span>
                        </span>
                      </MenuPrimitive.RadioItem>
                    );
                  })}
                </MenuPrimitive.RadioGroup>
              </MenuPrimitive.Popup>
            </AppMenuPositioner>
          </MenuPrimitive.Portal>
        </MenuPrimitive.Root>

        <input
          ref={inputRef}
          type="text"
          className="screening-brief-input"
          data-testid="screening-brief-input"
          aria-label={t("shell.new_brief.text")}
          placeholder={t("shell.new_brief.placeholder")}
          maxLength={BRIEF_TEXT_LIMIT}
          value={text}
          // readOnly while in flight keeps the field focusable: a failure leaves
          // focus in the draft, and success can blur before React re-renders.
          readOnly={busy}
          disabled={summary === null}
          onChange={(e) => {
            if (busy) return;
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={onInputKeyDown}
        />

        {shortcut && (
          <kbd className="screening-brief-kbd" aria-hidden="true">
            {shortcut}
          </kbd>
        )}

        <button
          type="submit"
          className="screening-brief-send"
          data-testid="screening-brief-submit"
          aria-label={t("shell.new_brief.submit")}
          title={t("shell.new_brief.submit_hint")}
          disabled={!canSubmit}
        >
          <AppIcon icon={ArrowUpIcon} size="body" aria-hidden />
        </button>
      </div>
      {error !== null && (
        <p className="screening-brief-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
