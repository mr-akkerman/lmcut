// Screening's Versions tab (ADR 0169): the project's checkpoints, newest
// first, each with its name, the time it was made and who made it, and a
// Restore that asks first. The same list Editing's History tab shows: both
// read `state/historyStore.ts` and restore through `project_restore_checkpoint`.
//
// Checkpoints are not drawn on the lane strip. A checkpoint is a moment in
// the edit history and records no place in the film (`HistoryCheckpointSummary`
// has an id, a label, an actor and a wall-clock time), so a mark on the
// strip's time axis would put it at a time it never had.
import { useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { AppDialog } from "../components/AppDialog";
import { CardGroup } from "../components/CardGroup";
import { Button } from "../components/ui/button";
import { useAgentActivity } from "../agent/activityStore";
import { parseCommandError } from "../errors/parseCommandError";
import { refusalText } from "../errors/tryMutate";
import { openCheckpointPrompt } from "../history/checkpointPrompt";
import { formatClock } from "../history/historyRows";
import { projectRestoreCheckpoint, type HistoryCheckpointSummary } from "../ipc";
import { refreshHistoryView, useHistoryStore, wireHistoryStore } from "../state/historyStore";
import { useProjectStore } from "../state/projectStore";
import { versionAuthor, versionsCue, versionsNewestFirst, type VersionAuthor } from "./versionsModel";

const NO_CHECKPOINTS: readonly HistoryCheckpointSummary[] = [];

export function VersionsColumn() {
  useHistoryWiring();
  useActivityCue();
  const projectId = useProjectStore((s) => s.summary?.project_id ?? null);
  // Keyed by the project: a switch drops the dialog, the busy flag and the
  // messages that belonged to the previous one's checkpoints.
  return <Versions key={projectId ?? ""} />;
}

/** Seed and follow the history view while the tab is open, as the History
 *  panel does while it is; the teardown stops the reads. */
function useHistoryWiring(): void {
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const u = await wireHistoryStore();
      if (cancelled) u();
      else unlisten = u;
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}

/** Read the history view again when the activity snapshot reports another
 *  set of checkpoints or another lock (`versionsCue`). */
function useActivityCue(): void {
  const cue = useAgentActivity((s) => versionsCue(s.snapshot?.checkpoints, s.snapshot?.lock_reason));
  const first = useRef(true);
  useEffect(() => {
    // The mount's own seed reads it already.
    if (first.current) {
      first.current = false;
      return;
    }
    void refreshHistoryView();
  }, [cue]);
}

function Versions() {
  const { t } = useTranslation();
  const ready = useHistoryStore((s) => s.ready);
  const checkpoints = useHistoryStore((s) => s.view?.checkpoints ?? NO_CHECKPOINTS);
  const lockReason = useHistoryStore((s) => s.view?.lock_reason ?? null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const mounted = useMounted();

  if (!ready) return null;
  const list = versionsNewestFirst(checkpoints);
  // A checkpoint deleted from Editing while its dialog is open takes the
  // dialog with it.
  const pending = pendingId === null ? null : list.find((c) => c.id === pendingId) ?? null;

  const restore = async (checkpoint: HistoryCheckpointSummary) => {
    setBusy(true);
    setError(null);
    setRestored(null);
    let refusal: string | null = null;
    try {
      await projectRestoreCheckpoint(checkpoint.id);
    } catch (e) {
      refusal = restoreRefusal(t, e);
    }
    // Unmounted, or remounted for another project: nothing here is about
    // that checkpoint any more.
    if (!mounted.current) return;
    setBusy(false);
    setPendingId(null);
    if (refusal === null) setRestored(checkpoint.label);
    else setError({ id: checkpoint.id, text: refusal });
  };

  return (
    <div className="versions-column">
      <div className="versions-header">
        <p className="versions-note">{t("history_panel.checkpoints_note")}</p>
        <Button size="sm" variant="ghost" onClick={openCheckpointPrompt}>
          {t("shell.versions.new")}
        </Button>
      </div>
      {lockReason !== null && (
        <p className="versions-locked" role="status">{t("shell.versions.locked", { reason: lockReason })}</p>
      )}
      {restored !== null && (
        <p className="versions-done" role="status">{t("shell.versions.restored", { label: restored })}</p>
      )}
      {list.length === 0 ? (
        <div className="versions-empty" role="status">
          <p className="versions-empty-title">{t("shell.versions.empty_title")}</p>
          <p className="versions-empty-hint">{t("shell.versions.empty_hint")}</p>
        </div>
      ) : (
        <ol className="versions-list" aria-label={t("shell.versions.list")}>
          {list.map((checkpoint) => {
            const author = versionAuthor(checkpoint);
            const time = formatClock(checkpoint.created_at);
            return (
              <li
                key={checkpoint.id}
                className="version-row"
                data-testid="version-row"
                data-checkpoint-id={checkpoint.id}
                data-author={author.kind}
              >
                <p className="version-label" title={checkpoint.label}>{checkpoint.label}</p>
                <p className="version-meta">
                  {time !== "" && <time dateTime={checkpoint.created_at}>{time}</time>}
                  <span>{authorText(t, author)}</span>
                </p>
                <div className="version-actions">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || lockReason !== null}
                    aria-label={t("shell.versions.restore_named", { label: checkpoint.label })}
                    title={lockReason !== null ? t("shell.versions.locked", { reason: lockReason }) : undefined}
                    onClick={() => {
                      setError(null);
                      setRestored(null);
                      setPendingId(checkpoint.id);
                    }}
                  >
                    {t("shell.versions.restore")}
                  </Button>
                </div>
                {error?.id === checkpoint.id && <p className="version-error" role="alert">{error.text}</p>}
              </li>
            );
          })}
        </ol>
      )}
      {pending !== null && (
        <RestoreDialog
          checkpoint={pending}
          busy={busy}
          lockReason={lockReason}
          onCancel={() => setPendingId(null)}
          onConfirm={() => void restore(pending)}
        />
      )}
    </div>
  );
}

/** A refused restore in the user's words: the two refusals it can meet in
 *  this tab have their own line; anything else reads as the refusal says. */
function restoreRefusal(t: TFunction, err: unknown): string {
  const parsed = parseCommandError(err);
  if (parsed?.error === "HistoryLocked") return t("shell.versions.locked", { reason: parsed.reason });
  if (parsed?.error === "CheckpointNotFound") return t("shell.versions.gone");
  return refusalText(err);
}

function authorText(t: TFunction, author: VersionAuthor): string {
  return author.kind === "user" ? t("shell.versions.by_user") : t("shell.versions.by_agent", { client: author.client });
}

/** Restore asks first: it replaces the whole project with the checkpoint's
 *  state. It is one recorded step, so Undo brings the current state back; the
 *  dialog says so, and that the checkpoint stays. */
function RestoreDialog({
  checkpoint, busy, lockReason, onCancel, onConfirm,
}: {
  checkpoint: HistoryCheckpointSummary;
  busy: boolean;
  lockReason: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const time = formatClock(checkpoint.created_at);
  const made = authorText(t, versionAuthor(checkpoint));
  return (
    <AppDialog
      title={t("shell.versions.restore_title", { label: checkpoint.label })}
      onClose={busy ? undefined : onCancel}
      panelClassName="settings-panel settings-panel--dialog version-restore-dialog"
    >
      <div className="settings-body dialog-body">
        <CardGroup>
          <div className="settings-card-body">
            <p className="settings-blurb">
              {time === "" ? made : t("shell.versions.made_at", { who: made, time })}
            </p>
            <p className="settings-blurb">{t("shell.versions.restore_body")}</p>
            <p className="settings-blurb">{t("shell.versions.restore_undo")}</p>
          </div>
          {lockReason !== null && (
            <div className="dialog-card-callout">
              <p className="settings-warn" role="status">{t("shell.versions.locked", { reason: lockReason })}</p>
            </div>
          )}
        </CardGroup>
      </div>
      <footer className="dialog-footer">
        <Button variant="secondary" size="lg" disabled={busy} onClick={onCancel}>
          {t("shell.versions.cancel")}
        </Button>
        <Button size="lg" variant="default" disabled={busy || lockReason !== null} onClick={onConfirm}>
          {busy ? t("shell.versions.restoring") : t("shell.versions.restore_confirm")}
        </Button>
      </footer>
    </AppDialog>
  );
}

function useMounted(): { current: boolean } {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
