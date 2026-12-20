// The guide's place at the foot of the startup screen's sidebar (ADR 0179);
// the editor reaches it through Help → Guide and F1.

import { CircleHelpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppIcon } from "@/components/AppIcon";
import { SidebarRow } from "../components/SidebarRow";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { openGuide } from "./helpStore";

export function SidebarGuideRow({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("openGuide");
  return (
    <SidebarRow
      className="sidebar-guide-toggle"
      data-testid="sidebar-guide"
      icon={<AppIcon icon={CircleHelpIcon} size="heading" aria-hidden />}
      label={t("guide.open")}
      shortcut={binding ? resolveAccelerator(binding) : undefined}
      keyShortcuts={binding ? ariaKeyShortcut(binding) : undefined}
      muted
      collapsed={collapsed}
      onClick={() => openGuide()}
    />
  );
}
