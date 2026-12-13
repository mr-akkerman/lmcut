// The header's "Copy link for the agent" (ADR 0168, ADR 0169 header): one
// press puts the `lmcut://` line for what the user is looking at on the
// clipboard. Which place that is, is `herePointerTarget`'s.
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, Link2Icon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { blurAfterMouseActivation } from "@/components/blurAfterMouseActivation";
import { copyHerePointer } from "../commands/pointerCommands";
import { useProjectStore } from "../state/projectStore";

/** How long the button shows the copy took. A courtesy, not a contract:
 *  the status line is read once by a screen reader either way. */
const COPIED_SHOWN_MS = 2000;

type Outcome = "copied" | "failed" | null;

export function AgentLinkButton() {
  const { t } = useTranslation();
  const hasProject = useProjectStore((s) => s.summary !== null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!hasProject) return null;

  const show = (next: Outcome) => {
    if (timer.current) clearTimeout(timer.current);
    setOutcome(next);
    timer.current = setTimeout(() => setOutcome(null), COPIED_SHOWN_MS);
  };
  const copy = async () => {
    try {
      show((await copyHerePointer()) ? "copied" : "failed");
    } catch {
      show("failed");
    }
  };

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    blurAfterMouseActivation(event);
    void copy();
  };

  const label = t("actions.copy_here_pointer");
  return (
    <>
      <button
        type="button"
        className="header-agent-link"
        data-copied={outcome === "copied" || undefined}
        aria-label={label}
        title={outcome === "copied" ? t("shell.briefs.copied") : label}
        onClick={handleClick}
      >
        <AppIcon icon={outcome === "copied" ? CheckIcon : Link2Icon} size="body" aria-hidden />
        <span className="header-agent-link-label" aria-hidden="true">
          {t(outcome === "copied" ? "shell.agent_link.copied" : "shell.agent_link.short")}
        </span>
      </button>
      <span className="sr-only" role="status" data-testid="agent-link-status">
        {outcome === "copied" ? t("shell.briefs.copied") : outcome === "failed" ? t("shell.briefs.copy_failed") : ""}
      </span>
    </>
  );
}
