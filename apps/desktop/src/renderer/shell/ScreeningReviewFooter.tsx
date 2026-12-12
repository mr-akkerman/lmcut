// Pinned Approve all / Revert all footer of Screening's right panel (ADR 0170).
// Mounted by `ScreeningMode` inside `RightPanel`'s footer slot only while
// unreviewed agent changes exist (`unreviewed > 0`), replacing the toolbar's
// whole-review buttons in `Activity ▸ Changes` so Directing keeps one home for
// whole-review settlement across Briefs, Versions and Activity (ADR 0169).
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/ui/button";
import { blurAfterMouseActivation } from "../components/blurAfterMouseActivation";
import { useAgentActivity } from "../agent/activityStore";
import {
  approveAllChanges,
  revertAllChanges,
  useReview,
  type ReviewAction,
} from "../agent/reviewStore";
import { refreshBriefReview } from "../state/briefReviewStore";
import { SCREENING_TABPANEL_ID } from "./shellStore";

function focusTabpanelIfExpanded(): void {
  const tabpanel = document.getElementById(SCREENING_TABPANEL_ID);
  if (tabpanel && !tabpanel.closest("[data-collapsed]")) {
    tabpanel.focus({ preventScroll: true });
  }
}

export interface ScreeningReviewFooterProps {
  /// Show the stale-view status line in the footer when `ChangesTab` is not
  /// currently displaying it in its own toolbar.
  showStaleNotice?: boolean | undefined;
}

export function ScreeningReviewFooter({
  showStaleNotice = true,
}: ScreeningReviewFooterProps) {
  const { t } = useTranslation();
  const locked = useAgentActivity((s) => s.snapshot?.lock_reason != null);
  const stale = useReview((s) => s.actionStale);
  const [busy, setBusy] = useState(false);
  const [settleSeq, setSettleSeq] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const approveRef = useRef<HTMLButtonElement | null>(null);
  const revertRef = useRef<HTMLButtonElement | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const keyboardActionRef = useRef<ReviewAction | null>(null);
  const lockedReasonId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // When keyboard activation settles all changes and unmounts this footer,
  // return focus to the active tabpanel so Tab order does not fall to `<body>`.
  // React runs layout-effect cleanup before removing the host node, so focus
  // may still sit inside this footer (or already have dropped to `<body>` when
  // disabling the clicked button blurred it). Skip while the panel is
  // collapsing so `RightPanel` keeps focus on the expand toggle (ADR 0041).
  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => {
      if (keyboardActionRef.current === null) return;
      keyboardActionRef.current = null;
      const active = document.activeElement;
      const insideFooter =
        active instanceof Node && (root?.contains(active) ?? false);
      if (active === null || active === document.body || insideFooter) {
        focusTabpanelIfExpanded();
      }
    };
  }, []);

  // Disabling the clicked button while `busy` blurs it to `<body>` in
  // Chromium. When a keyboard-activated settlement stays mounted (stale
  // refusal, IPC error, or a new change arriving before unmount), return
  // dropped focus to the activated button, the remaining enabled button, or
  // the tabpanel. `settleSeq` also runs this when `busy` flips true -> false
  // within one batched commit, and clears `keyboardActionRef` so it cannot
  // outlive a stay-mounted settlement.
  useLayoutEffect(() => {
    if (busy || keyboardActionRef.current === null) return;
    const action = keyboardActionRef.current;
    keyboardActionRef.current = null;
    const active = document.activeElement;
    const droppedOrDisabledHere =
      active === null ||
      active === document.body ||
      (active instanceof HTMLButtonElement &&
        active.disabled &&
        (rootRef.current?.contains(active) ?? false));
    if (!droppedOrDisabledHere) return;
    const primary =
      action === "approve" ? approveRef.current : revertRef.current;
    const fallback =
      action === "approve" ? revertRef.current : approveRef.current;
    if (primary?.isConnected && !primary.disabled) {
      primary.focus({ preventScroll: true });
    } else if (fallback?.isConnected && !fallback.disabled) {
      fallback.focus({ preventScroll: true });
    } else {
      focusTabpanelIfExpanded();
    }
  }, [busy, locked, settleSeq]);

  const settle = async (
    event: ReactMouseEvent<HTMLButtonElement>,
    action: ReviewAction,
    run: () => Promise<boolean>,
  ) => {
    if (pendingRef.current) return;
    const isKeyboard = (event.nativeEvent as UIEvent).detail === 0;
    if (!isKeyboard) blurAfterMouseActivation(event);
    pendingRef.current = true;
    keyboardActionRef.current = isKeyboard ? action : null;
    setBusy(true);
    try {
      await run();
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setSettleSeq((n) => n + 1);
      }
      void refreshBriefReview();
    }
  };

  const revertTitle = locked
    ? t("changes.revert_all_locked")
    : t("changes.revert_all_hint");

  return (
    <div
      ref={rootRef}
      className="screening-review-footer"
      role="group"
      aria-label={t("shell.review_footer.label")}
      data-testid="screening-review-footer"
    >
      {showStaleNotice && stale !== null && (
        <p
          className="screening-review-footer-stale"
          role="status"
          title={t(`changes.${stale}_stale`)}
        >
          {t(`changes.${stale}_stale_short`)}
        </p>
      )}
      <div className="screening-review-footer-actions">
        <Button
          ref={approveRef}
          type="button"
          variant="default"
          className="screening-review-footer-btn screening-review-footer-approve"
          data-testid="screening-review-approve-all"
          disabled={busy}
          title={t("changes.approve_all_hint")}
          onClick={(event) => void settle(event, "approve", approveAllChanges)}
        >
          <span className="screening-review-footer-btn-label">
            {t("changes.approve_all")}
          </span>
        </Button>
        <Button
          ref={revertRef}
          type="button"
          variant="secondary"
          className="screening-review-footer-btn screening-review-footer-revert"
          data-testid="screening-review-revert-all"
          disabled={busy || locked}
          title={revertTitle}
          aria-describedby={locked ? lockedReasonId : undefined}
          onClick={(event) => void settle(event, "revert", revertAllChanges)}
        >
          <span className="screening-review-footer-btn-label">
            {t("changes.revert_all")}
          </span>
        </Button>
      </div>
      {locked && (
        <span id={lockedReasonId} className="sr-only">
          {t("changes.revert_all_locked")}
        </span>
      )}
    </div>
  );
}
