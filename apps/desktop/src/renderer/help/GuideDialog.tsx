// The guide (ADR 0179): the main scenarios on the left, the chosen one's
// steps on the right, each with the user's own shortcut where one applies.

import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { AppDialog } from "../components/AppDialog";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import { GUIDE_SCENARIOS, type GuideStep } from "./guideContent";
import { closeGuide, openGuide, openTour } from "./helpStore";

function StepChord({ step }: { step: GuideStep }) {
  const binding = useEffectiveBindings(step.action);
  if (!binding) return null;
  return <kbd className="guide-kbd">{resolveAccelerator(binding)}</kbd>;
}

export function GuideDialog({ scenario }: { scenario: string }) {
  const { t } = useTranslation();
  const current = GUIDE_SCENARIOS.find((s) => s.id === scenario) ?? GUIDE_SCENARIOS[0]!;
  // A vertical tab list: arrows, Home and End move the choice and the focus.
  const onListKey = (e: KeyboardEvent<HTMLUListElement>): void => {
    const at = GUIDE_SCENARIOS.indexOf(current);
    const last = GUIDE_SCENARIOS.length - 1;
    const next = e.key === "ArrowDown" ? Math.min(at + 1, last)
      : e.key === "ArrowUp" ? Math.max(at - 1, 0)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    const id = GUIDE_SCENARIOS[next]!.id;
    openGuide(id);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="guide-tab-${id}"]`)?.focus();
  };

  return (
    <AppDialog
      title={t("guide.title")}
      onClose={closeGuide}
      panelClassName="settings-panel settings-panel--dialog guide-panel"
    >
      <div className="dialog-body guide" data-testid="guide-dialog">
        <nav className="guide-nav" aria-label={t("guide.scenarios")}>
          <ul role="tablist" aria-orientation="vertical" onKeyDown={onListKey}>
            {GUIDE_SCENARIOS.map((s) => (
              <li key={s.id} role="presentation">
                <button
                  type="button"
                  role="tab"
                  aria-selected={s.id === current.id}
                  tabIndex={s.id === current.id ? 0 : -1}
                  className="guide-nav-item"
                  data-testid={`guide-tab-${s.id}`}
                  onClick={() => openGuide(s.id)}
                >
                  {t(`guide.${s.id}.title`)}
                </button>
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="guide-tour" onClick={openTour}>
            {t("guide.show_tour")}
          </Button>
        </nav>
        <section className="guide-content" role="tabpanel" aria-label={t(`guide.${current.id}.title`)}>
          <h3>{t(`guide.${current.id}.title`)}</h3>
          <ol className="guide-steps">
            {current.steps.map((step) => (
              <li key={step.key}>
                <span>{t(`guide.${current.id}.${step.key}`)}</span>
                {step.action && <> <StepChord step={step} /></>}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </AppDialog>
  );
}
