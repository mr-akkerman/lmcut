// The before/after button in the preview's status area (`beforeAfter.ts`).
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SplitSquareHorizontal } from "lucide-react";
import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "../components/blurAfterMouseActivation";
import { setPreviewBefore, useBeforeAfterStore } from "./beforeAfter";
import { useAppSettingsStore } from "../settings/appSettingsStore";

export function BeforeAfterToggle() {
  const { t } = useTranslation();
  const before = useBeforeAfterStore((s) => s.before);
  // The compare lives only while its button is on screen: leaving Editing or
  // closing the project unmounts it, and no other player shows the button.
  useEffect(() => () => setPreviewBefore(false), []);
  // With effects off in the preview there is no "after" to compare.
  const effects = useAppSettingsStore((s) => s.settings.preview_effects_enabled);
  // Switching effects off ends a compare, so turning them back on shows them.
  useEffect(() => {
    if (!effects) setPreviewBefore(false);
  }, [effects]);
  const active = before && effects;
  const label = t(!effects ? "preview.before_after_no_effects" : before ? "preview.before_after_on" : "preview.before_after");
  return (
    <button
      type="button"
      className={active ? "preview-before-after preview-before-after--on" : "preview-before-after"}
      aria-pressed={active}
      disabled={!effects}
      aria-label={label}
      title={label}
      data-testid="preview-before-after"
      onClick={(event) => {
        setPreviewBefore(!before);
        blurAfterMouseActivation(event);
      }}
    >
      <AppIcon icon={SplitSquareHorizontal} size="body" aria-hidden />
    </button>
  );
}
