import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { formatTimecode } from "../frames";
import { truncateBriefText } from "../preview/briefFrameMarks";
import { useUiScale } from "../settings/layoutTheme";
import { UI_METRICS } from "../settings/uiMetrics";
import { revealBrief, useSelectedBriefId } from "../state/briefSelectionStore";
import { useBriefs, useBriefsConsumer } from "../state/briefsStore";
import { seekLocalUs } from "../state/playheadProjection";
import { useComposition } from "../state/projectStore";
import { laneBriefs } from "../shell/screeningLaneModel";

/// The Briefs row of Editing's timeline (ADR 0169): the user's briefs placed on
/// this timeline's composition, on the timeline's own axis — a brief and the
/// tick above its start are the same x. Which briefs and how they are numbered
/// is Screening's lane model (`laneBriefs`), so a brief carries one number in
/// both modes. The agent's questions are not here: they are tacks, which the
/// Review lane already draws on this timeline.
///
/// A row in the ruler family like the Review lane: one row high whatever it
/// holds, and never a scrub or marquee surface. A press on a brief selects it
/// and seeks to its start on this composition's clock.
const ROW = UI_METRICS.timeline.review;

export function BriefLaneHeader() {
  const { t } = useTranslation();
  const scale = useUiScale();
  return (
    <div
      data-testid="timeline-brief-lane-header"
      className="flex items-center border-b border-border-soft bg-card px-1.5"
      style={{ height: ROW.laneHeight * scale }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="truncate text-[length:var(--font-size-fine)] text-muted-foreground/70">
        {t("shell.lanes.briefs")}
      </span>
    </div>
  );
}

export function BriefLane({
  compositionId,
  pxPerSec,
  widthPx,
  fpsNum,
  fpsDen,
}: {
  compositionId: string | null;
  pxPerSec: number;
  widthPx: number;
  fpsNum: number;
  fpsDen: number;
}) {
  const { t } = useTranslation();
  const scale = useUiScale();
  useBriefsConsumer();
  const briefs = useBriefs((s) => s.briefs);
  const selectedId = useSelectedBriefId();
  // `compositionId` null names the root, as everywhere on the timeline; briefs
  // carry the concrete id.
  const resolvedId = useComposition(compositionId)?.id ?? null;
  const marks = useMemo(
    () => (resolvedId === null ? [] : laneBriefs(briefs, resolvedId)),
    [briefs, resolvedId],
  );
  const tc = (us: number): string => formatTimecode(us, fpsNum, fpsDen);
  const xOf = (us: number): number => (us / 1_000_000) * pxPerSec;
  const top = ((ROW.laneHeight - ROW.chipHeight) / 2) * scale;

  return (
    <div
      data-testid="timeline-brief-lane"
      role="group"
      aria-label={t("shell.lanes.briefs")}
      // `overflow-hidden` for the marker lane's reason: a mark running past
      // widthPx must not inflate the parent's scrollWidth.
      className="relative flex-none select-none overflow-hidden border-b border-border-soft bg-card"
      style={{ width: widthPx, height: ROW.laneHeight * scale }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {marks.map(({ brief, n, startUs, endUs }) => {
        const text = truncateBriefText(brief.text);
        const label =
          endUs === null
            ? t("shell.lanes.brief_mark", { n, at: tc(startUs), text })
            : t("shell.lanes.brief_span", { n, start: tc(startUs), end: tc(endUs), text });
        return (
          <button
            key={brief.id}
            type="button"
            data-testid="timeline-brief"
            data-brief-id={brief.id}
            className={endUs === null ? "timeline-brief is-mark" : "timeline-brief is-span"}
            aria-label={label}
            aria-pressed={selectedId === brief.id}
            title={label}
            style={{
              left: xOf(startUs),
              top,
              height: ROW.chipHeight * scale,
              ...(endUs === null ? {} : { width: xOf(endUs) - xOf(startUs) }),
            }}
            onClick={() => {
              revealBrief(brief.id);
              seekLocalUs(resolvedId, startUs);
            }}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}
