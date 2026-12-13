// The Transitions panel: the browse-and-apply half of transition
// discoverability (#16). Nine static cards — Crossfade, and Wipe/Slide per
// motion direction — fully expanded because direction is half the effect for
// the directional kinds (CONTEXT.md § Transitions), and so a future kind
// (Push) is "add four cards", not an information-architecture change.
//
// A card click dispatches through the same `applyTransitionAtPlayhead` kernel
// as the palette command and the selection bar — only the (kind, direction)
// pair differs — so the panel can never disagree with them about WHERE a
// transition lands. No drag-to-cut and no animated previews: post-v1.

import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blend,
  MoveDown,
  MoveLeft,
  MoveRight,
  MoveUp,
  type LucideIcon,
} from "lucide-react";

import { PillTabs, pillTabId, type PillTabItem } from "../components/PillTabs";
import { blurAfterMouseActivation } from "../components/blurAfterMouseActivation";
import type { TransitionDirection } from "../ipc";
import {
  applyTransitionAtPlayhead,
  useHasTransitionCut,
} from "../timeline/applyTransition";
import {
  TRANSITION_DIRECTIONS,
  type TransitionKindName,
} from "../timeline/transitions";
import { AppIcon } from "@/components/AppIcon";

// Direction glyphs are per KIND: a wipe's boundary sweeps (plain arrow), a
// slide's incoming capture travels (arrow with a tail line). Both depict the
// MOTION direction, matching the glossary and the i18n comments.
const WIPE_ICONS: Record<TransitionDirection, LucideIcon> = {
  left: ArrowLeft,
  right: ArrowRight,
  up: ArrowUp,
  down: ArrowDown,
};
const SLIDE_ICONS: Record<TransitionDirection, LucideIcon> = {
  left: MoveLeft,
  right: MoveRight,
  up: MoveUp,
  down: MoveDown,
};

interface TransitionCard {
  kind: TransitionKindName;
  direction?: TransitionDirection;
  icon: LucideIcon;
}

interface TransitionGroup {
  kind: TransitionKindName;
  labelKey: string;
  cards: TransitionCard[];
}

const GROUPS: readonly TransitionGroup[] = [
  {
    kind: "Crossfade",
    labelKey: "transitions.kind_crossfade",
    cards: [{ kind: "Crossfade", icon: Blend }],
  },
  {
    kind: "Wipe",
    labelKey: "transitions.kind_wipe",
    cards: TRANSITION_DIRECTIONS.map((direction) => ({
      kind: "Wipe" as const,
      direction,
      icon: WIPE_ICONS[direction],
    })),
  },
  {
    kind: "Slide",
    labelKey: "transitions.kind_slide",
    cards: TRANSITION_DIRECTIONS.map((direction) => ({
      kind: "Slide" as const,
      direction,
      icon: SLIDE_ICONS[direction],
    })),
  },
];

function cardTestId(card: TransitionCard): string {
  return card.direction
    ? `transition-card-${card.kind.toLowerCase()}-${card.direction}`
    : `transition-card-${card.kind.toLowerCase()}`;
}

type TransitionFilter = "all" | TransitionKindName;

export function TransitionsPanel({
  onMutated,
}: {
  onMutated: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const filterIdBase = useId();
  const filterTabsId = `${filterIdBase}-filter`;
  const filterPanelId = `${filterIdBase}-panel`;
  const hasCut = useHasTransitionCut();
  const [kindFilter, setKindFilter] = useState<TransitionFilter>("all");

  const filterTabs = useMemo<PillTabItem<TransitionFilter>[]>(
    () => [
      { value: "all", label: t("transitions.filter_all") },
      { value: "Crossfade", label: t("transitions.kind_crossfade") },
      { value: "Wipe", label: t("transitions.kind_wipe") },
      { value: "Slide", label: t("transitions.kind_slide") },
    ],
    [t],
  );

  const visibleGroups = useMemo(
    () =>
      kindFilter === "all"
        ? GROUPS
        : GROUPS.filter((group) => group.kind === kindFilter),
    [kindFilter],
  );

  // Full "Add wipe · Left" phrasing — the cut context menu's own entry keys,
  // reused so the two surfaces name one action identically.
  const cardLabel = (card: TransitionCard): string => {
    if (card.kind === "Crossfade") return t("timeline.add_transition_crossfade");
    const direction = t(`transitions.direction_${card.direction}`);
    return card.kind === "Wipe"
      ? t("timeline.add_transition_wipe", { direction })
      : t("timeline.add_transition_slide", { direction });
  };

  return (
    <div className="transitions-panel-shell">
      <div className="library-filter-bar transitions-filter-bar">
        <PillTabs
          size="compact"
          idPrefix={filterTabsId}
          panelId={filterPanelId}
          value={kindFilter}
          onValueChange={setKindFilter}
          ariaLabel={t("transitions.filter_label")}
          tabs={filterTabs}
        />
      </div>
      <div
        className="transitions-panel"
        data-testid="transitions-panel"
        id={filterPanelId}
        role="tabpanel"
        aria-labelledby={pillTabId(filterTabsId, kindFilter)}
      >
        {visibleGroups.map((group) => (
          <section
            key={group.kind}
            className="transitions-group"
            aria-label={t(group.labelKey)}
          >
            <h3 className="transitions-group-title">{t(group.labelKey)}</h3>
            <div
              className={
                group.cards.length === 1
                  ? "transitions-group-grid transitions-group-grid--single"
                  : "transitions-group-grid"
              }
            >
              {group.cards.map((card) => {
                const label = cardLabel(card);
                return (
                  <button
                    key={cardTestId(card)}
                    type="button"
                    // `disabled:pointer-events-auto` keeps native tooltips
                    // reachable on disabled cards: with no hint line above the
                    // cards, the disabled tooltip is the panel's only
                    // explanation of the precondition. Native `disabled` still
                    // swallows clicks.
                    className="transition-card disabled:pointer-events-auto"
                    disabled={!hasCut}
                    data-testid={cardTestId(card)}
                    aria-label={label}
                    // Disabled buttons keep an explanatory tooltip, the
                    // clearRange rule: restating an unusable label reads as
                    // broken.
                    title={hasCut ? label : t("transitions.no_target")}
                    onClick={(event) => {
                      blurAfterMouseActivation(event);
                      void applyTransitionAtPlayhead(
                        card.kind,
                        card.direction,
                        onMutated,
                      );
                    }}
                  >
                    <AppIcon icon={card.icon} size="heading" aria-hidden="true" />
                    <span className="transition-card-label">
                      {card.direction
                        ? t(`transitions.direction_${card.direction}`)
                        : t("transitions.kind_crossfade")}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
