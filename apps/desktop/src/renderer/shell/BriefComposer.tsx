// Editing's new-brief popover (ADR 0165, ADR 0169, ADR 0170): pick the place —
// Frame, Point, Range or Clip — write the text, then Place it or copy its
// `lmcut://` pointer (ADR 0168) without placing anything. Anchors on the
// Editing preview (`#video-surface`); Directing uses the persistent inline bar
// below the lane strip (`ScreeningBriefBar.tsx`) instead. Which anchors exist
// and what each writes is `briefComposerModel.ts`'s.
//
// Esc closes the popover only (one Esc, one level); an outside press closes it
// only when nothing would be lost.
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useTranslation } from "react-i18next";

import { AppPopoverPositioner } from "../components/PopupPositioner";
import { Button } from "../components/ui/button";
import { canCopyPointer, copyPointerLine } from "../commands/pointerCommands";
import { clearPendingPoint, pendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { closeBriefComposer, composerReturnFocus, useBriefComposer } from "../state/briefComposerStore";
import { selectBrief } from "../state/briefSelectionStore";
import { briefRefusalText, createBrief } from "../state/briefsStore";
import { playheadTimeUs, usePlayheadTimeUsThrottled } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { screeningRange, setScreeningRange, useScreeningRange } from "../state/screeningRangeStore";
import { usePrimaryLayerId } from "../state/selectionStore";
import { BRIEF_TEXT_LIMIT } from "../../shared/brief";
import {
  BRIEF_ANCHOR_KINDS,
  anchorPlace,
  defaultAnchorKind,
  placePointerTarget,
  type BriefAnchorKind,
  type BriefAnchorSources,
} from "./briefComposerModel";

function anchorElement(): Element | null {
  return document.getElementById("video-surface");
}

export function BriefComposer() {
  const open = useBriefComposer((s) => s.open);
  // Whether an outside press would throw away the user's written text.
  const keep = useRef(false);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <Popover.Root
      open={open}
      modal="trap-focus"
      onOpenChange={(next, details) => {
        if (next) return;
        const outside = details.reason === "outside-press" || details.reason === "focus-out";
        if (outside && keep.current) return;
        closeBriefComposer();
      }}
    >
      <Popover.Portal>
        <AppPopoverPositioner anchor={anchorElement} side="top" align="start" sideOffset={6} className="app-popup-positioner">
          <Popover.Popup
            className="app-menu-list brief-composer"
            data-testid="brief-composer"
            initialFocus={textRef}
            finalFocus={() => composerReturnFocus()}
          >
            <ComposerBody keep={keep} textRef={textRef} />
          </Popover.Popup>
        </AppPopoverPositioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Mounted per opening, so each one starts on the default anchor with no
 *  text. */
function ComposerBody({
  keep, textRef,
}: {
  keep: { current: boolean };
  textRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useTranslation();
  const summary = useProjectStore((s) => s.summary);
  const pending = useBriefAnchor((s) => s.pending);
  const range = useScreeningRange((s) => s.range);
  const clipLayerId = usePrimaryLayerId();
  const playheadUs = usePlayheadTimeUsThrottled();
  const sources: BriefAnchorSources = { summary, playheadUs, pending, range, clipLayerId };

  const [kind, setKind] = useState<BriefAnchorKind>(() => {
    const live = { ...sources, playheadUs: playheadTimeUs() };
    // The opener's place when it exists (the selection bar's clip), else the default.
    const asked = useBriefComposer.getState().anchor;
    return asked !== null && anchorPlace(asked, live) !== null ? asked : defaultAnchorKind(live);
  });
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const mounted = useRef(true);

  keep.current = text.trim() !== "";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const placeOf = (k: BriefAnchorKind) => anchorPlace(k, sources);
  const available = (k: BriefAnchorKind): boolean => placeOf(k) !== null;

  const choose = (next: BriefAnchorKind) => {
    setKind(next);
    setCopied(false);
    setError(null);
  };

  const describe = (k: BriefAnchorKind): string => {
    const place = placeOf(k);
    if (place !== null && summary !== null) {
      const target = placePointerTarget(place, summary);
      if (target) return t(target.descriptionKey, target.values);
    }
    if (k === "point") return t("shell.new_brief.point_none");
    if (k === "range") return t("shell.new_brief.range_none");
    if (k === "clip") return t("shell.new_brief.clip_none");
    return "";
  };

  // The frame is read at the press, not at the last throttled render.
  const livePlace = () => anchorPlace(kind, { ...sources, playheadUs: playheadTimeUs() });
  const trimmed = text.trim();
  const place = placeOf(kind);
  const canSubmit = !busy && trimmed !== "" && trimmed.length <= BRIEF_TEXT_LIMIT && place !== null;
  const copyTarget = place !== null && summary !== null ? placePointerTarget(place, summary) : null;

  const submit = async () => {
    const at = livePlace();
    if (!canSubmit || at === null) return;
    setBusy(true);
    setError(null);
    // The answer can land after Esc, a project switch or a new opening: it
    // hands back only the anchor it used, in the project it was written to,
    // and closes only the opening that sent it.
    const projectId = summary?.project_id;
    const usedPoint = pendingPoint();
    const usedRange = screeningRange();
    try {
      const brief = await createBrief({ text: trimmed, place: at });
      if (useProjectStore.getState().summary?.project_id !== projectId) return;
      selectBrief(brief.id);
      if (at.kind === "point" && pendingPoint() === usedPoint) clearPendingPoint();
      if (at.kind === "range" && screeningRange() === usedRange) setScreeningRange(null);
      if (mounted.current) closeBriefComposer();
    } catch (e) {
      if (!mounted.current) return;
      setError(briefRefusalText(e, t, "shell.new_brief.failed"));
      setBusy(false);
    }
  };

  const copy = async () => {
    const at = livePlace();
    const target = at !== null && summary !== null ? placePointerTarget(at, summary) : null;
    if (!canCopyPointer(target)) return;
    try {
      await copyPointerLine(target);
      setCopied(true);
    } catch {
      setError(t("shell.new_brief.copy_failed"));
    }
  };

  const onTextKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    void submit();
  };

  return (
    <div className="brief-composer-body">
      <Popover.Title className="brief-composer-title">{t("shell.new_brief.title")}</Popover.Title>
      <RadioGroup
        className="brief-composer-anchors"
        value={kind}
        aria-label={t("shell.new_brief.anchor")}
        onValueChange={(next) => choose(next as BriefAnchorKind)}
      >
        {BRIEF_ANCHOR_KINDS.map((k) => (
          <Radio.Root key={k} value={k} disabled={!available(k)} className="settings-radio-card brief-composer-anchor">
            <span className="settings-radio-card-dot" aria-hidden="true">
              <Radio.Indicator className="settings-radio-card-indicator" />
            </span>
            <span className="settings-radio-card-text">
              <span className="settings-radio-card-title">{t(`shell.new_brief.${k}`)}</span>
              <span className="settings-radio-card-desc">{describe(k)}</span>
            </span>
          </Radio.Root>
        ))}
      </RadioGroup>
      <textarea
        ref={textRef}
        className="app-input brief-composer-text"
        aria-label={t("shell.new_brief.text")}
        placeholder={t("shell.new_brief.placeholder")}
        maxLength={BRIEF_TEXT_LIMIT}
        rows={3}
        value={text}
        disabled={busy}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={onTextKey}
      />
      {error !== null && (
        <p className="brief-composer-error" role="alert">
          {error}
        </p>
      )}
      {copied && (
        <p className="brief-composer-note" role="status">
          {t("shell.new_brief.copied")}
        </p>
      )}
      <footer className="brief-composer-actions">
        {/* Cancel on Point gives up the brief and the point picked for it;
            on another place the point stays, it was not this brief's. Esc
            closes the popover alone and keeps the point (one Esc, one
            level), which the player's pin then offers to remove. */}
        <Popover.Close
          render={<Button size="sm" variant="ghost" />}
          onClick={() => {
            if (kind === "point") clearPendingPoint();
          }}
        >
          {t("shell.new_brief.cancel")}
        </Popover.Close>
        <Button size="sm" disabled={!canCopyPointer(copyTarget)} onClick={() => void copy()}>
          {t("shell.new_brief.copy")}
        </Button>
        <Button size="sm" variant="default" disabled={!canSubmit} onClick={() => void submit()}>
          {t("shell.new_brief.submit")}
        </Button>
      </footer>
    </div>
  );
}
