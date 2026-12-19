import { useTranslation } from "react-i18next";

/// Names the custom filters the preview stopped drawing after its GPU device
/// was lost (ADR 0174). They come back with the next session; the project
/// itself is unchanged.
export function LostFiltersNotice({ names, onDismiss }: { names: readonly string[]; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="preview-lost-filters" role="status" data-testid="preview-lost-filters"
      style={{ position: "absolute", left: 8, bottom: 8, right: 8, display: "flex", gap: 8, alignItems: "center", pointerEvents: "auto" }}>
      <span>{t("preview.filters_lost", { names: names.join(", ") })}</span>
      <button type="button" onClick={onDismiss}>{t("preview.filters_lost_dismiss")}</button>
    </div>
  );
}
