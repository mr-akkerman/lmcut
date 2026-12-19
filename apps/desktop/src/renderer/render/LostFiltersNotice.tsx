import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/// Names the custom filters the preview stopped drawing after its GPU device
/// was lost (ADR 0174). A new version of a filter draws again, the others
/// with the next session; the project itself is unchanged.
export function LostFiltersNotice({ names, onDismiss }: { names: readonly string[]; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="preview-lost-filters" role="status" data-testid="preview-lost-filters">
      <span>{t("preview.filters_lost", { names: names.join(", ") })}</span>
      <Button size="sm" variant="secondary" onClick={onDismiss}>{t("preview.filters_lost_dismiss")}</Button>
    </div>
  );
}
