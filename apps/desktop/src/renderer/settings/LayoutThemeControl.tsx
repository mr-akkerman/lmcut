import { useId, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { CardGroupRow } from "../components/CardGroup";
import { SegmentedControl } from "../components/SegmentedControl";
import {
  LAYOUT_THEME_DENSITIES,
  LAYOUT_THEME_SIZES,
  type LayoutTheme,
  type LayoutThemeDensity,
  type LayoutThemeSize,
  composeLayoutTheme,
  readLayoutTheme,
  recommendLayoutTheme,
  splitLayoutTheme,
} from "../../shared/layout-theme";
import { setAppSettings, useAppSettingsStore, useLayoutTheme } from "./appSettingsStore";
import { useDisplayMetrics } from "./layoutTheme";

/**
 * Layout theme selector (ADR 0170): three size cards (`1080p` / `2K` / `4K`)
 * paired with a density segmented control (`Standard` / `Relaxed`), writing
 * the same six persisted `layout_theme` ids. The size card suiting the current
 * display carries an advisory "Recommended" badge.
 */
export function LayoutThemeControl({ onError }: { onError: (message: string) => void }) {
  const { t } = useTranslation();
  const sizeLabelId = useId();
  const sizeHintId = useId();
  const densityLabelId = useId();
  const densityHintId = useId();

  const layoutTheme = useLayoutTheme();
  const { size: currentSize, density: currentDensity } = splitLayoutTheme(layoutTheme);
  // Track the latest requested theme across overlapping IPC writes so a quick
  // size + density click pair composes both choices instead of letting the
  // second click read a stale store snapshot.
  const latestThemeRef = useRef<LayoutTheme>(layoutTheme);
  const inFlightRef = useRef(0);
  if (inFlightRef.current === 0) {
    latestThemeRef.current = layoutTheme;
  }

  const display = useDisplayMetrics();
  const recommended = display
    ? recommendLayoutTheme(display, { width: display.availWidth, height: display.availHeight })
    : null;
  const recommendedParts = recommended ? splitLayoutTheme(recommended) : null;
  const recommendedDetail = display
    ? t("settings.layout_theme_recommended_detail", {
        width: display.width,
        height: display.height,
        scale: display.scalePercent,
      })
    : undefined;

  const commit = (
    build: (base: { size: LayoutThemeSize; density: LayoutThemeDensity }) => LayoutTheme,
  ) => {
    const next = build(splitLayoutTheme(latestThemeRef.current));
    if (next === latestThemeRef.current) return;
    latestThemeRef.current = next;
    inFlightRef.current += 1;
    onError("");
    void setAppSettings({ layout_theme: next })
      .catch((err) => onError(String(err)))
      .finally(() => {
        inFlightRef.current = Math.max(0, inFlightRef.current - 1);
        if (inFlightRef.current === 0) {
          latestThemeRef.current = readLayoutTheme(
            useAppSettingsStore.getState().settings.layout_theme,
          );
        }
      });
  };

  const onSizeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1
      : 0;
    if (step === 0) return;
    const radios = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
    );
    if (radios.length === 0) return;
    const at = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = radios[(at + step + radios.length) % radios.length];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
    next.click();
  };

  return (
    <>
      <CardGroupRow
        label={t("settings.layout_theme")}
        hint={t("settings.layout_theme_hint")}
        labelId={sizeLabelId}
        hintId={sizeHintId}
        stacked
      >
        <div
          className="layout-theme-cards"
          role="radiogroup"
          aria-labelledby={sizeLabelId}
          aria-describedby={sizeHintId}
          data-testid="layout-theme-size"
          onKeyDown={onSizeKeyDown}
        >
          {LAYOUT_THEME_SIZES.map((size) => {
            const checked = size === currentSize;
            const isRecommended = display !== null && recommendedParts?.size === size;
            return (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                data-size={size}
                data-checked={checked ? "" : undefined}
                data-testid={`layout-theme-size-${size}`}
                className="layout-theme-card"
                title={isRecommended ? recommendedDetail : undefined}
                onClick={() => commit(({ density }) => composeLayoutTheme(size, density))}
              >
                <span className="layout-theme-card-preview" aria-hidden="true">
                  <span className="layout-theme-card-sample">Aa</span>
                </span>
                <span className="layout-theme-card-meta">
                  <span className="layout-theme-card-label">
                    {t(`settings.layout_theme_sizes.${size}`)}
                  </span>
                  {isRecommended && (
                    <>
                      {" "}
                      <span className="layout-theme-recommended">
                        {t("settings.layout_theme_recommended")}
                      </span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </CardGroupRow>

      <CardGroupRow
        label={t("settings.layout_theme_density")}
        hint={t("settings.layout_theme_density_hint")}
        labelId={densityLabelId}
        hintId={densityHintId}
      >
        <SegmentedControl<LayoutThemeDensity>
          value={currentDensity}
          onValueChange={(next) => commit(({ size }) => composeLayoutTheme(size, next))}
          aria-labelledby={densityLabelId}
          aria-describedby={densityHintId}
          data-testid="layout-theme-density"
          options={LAYOUT_THEME_DENSITIES.map((density) => ({
            value: density,
            label: t(`settings.layout_theme_densities.${density}`),
            testId: `layout-theme-density-${density}`,
            title:
              display !== null &&
              recommendedParts?.size === currentSize &&
              recommendedParts.density === density
                ? recommendedDetail
                : undefined,
          }))}
        />
      </CardGroupRow>
    </>
  );
}
