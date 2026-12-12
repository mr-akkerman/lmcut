// Screening's Briefs tab (ADR 0165, ADR 0169): a card per agent question and
// per brief, with its status, place, the user's text and the agent's reply,
// and the user's actions on it. What is listed, in what order, and which
// status changes a card offers is `briefColumnModel.ts`'s.
//
// Selection is `state/briefSelectionStore.ts`, shared with the player's pins
// and the lane strip: a card's press selects its brief and seeks to it; a
// selection made there scrolls its card into view here. A selection never
// switches the column's tab. The card under the pointer or the keyboard focus
// outlines its lane mark, and the other way round (the store's hover). A
// question card is a tack's: the review focus and hover link it to its mark.
//
// Agent text (a question, a reply) is drawn as plain text and labelled as the
// agent's (ADR 0165 § Limits and trust).
//
// A card settles its brief's work (ADR 0166 § Three ways, paths 1 and 2) with
// the buttons `reviewButtons` picks from the scope `state/briefReviewStore.ts`
// reads. Its Open in Editing takes the brief's place to Editing
// (`openInEditing.ts`): the composition it stands on, a Group's included, and
// its clip selected for a clip brief.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PlusIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppDialog } from "../components/AppDialog";
import { AppIcon } from "../components/AppIcon";
import { Button } from "../components/ui/button";
import { briefPointerTarget, canCopyPointer, copyBriefPointer } from "../commands/pointerCommands";
import {
  reviewApproveAll,
  reviewBriefRevert,
  reviewBriefRevertCheck,
  reviewRevertAll,
  type BriefRevertCheck,
  type BriefRevertRefusal,
  type CompositionSummary,
  type ReviewVersion,
} from "../ipc";
import { parseCommandError } from "../errors/parseCommandError";
import { formatClock } from "../history/historyRows";
import { useAgentActivity } from "../agent/activityStore";
import { releaseReviewHover, setReviewFocus, setReviewHover, useIsReviewHovered, useReviewFocus } from "../agent/reviewFocus";
import { useEffectiveBindings } from "../shortcuts/bindings-context";
import { ariaKeyShortcut, resolveAccelerator } from "../shortcuts/match";
import { openBriefComposer } from "../state/briefComposerStore";
import { refreshBriefReview, useBriefReviewConsumer, useBriefReviewRead } from "../state/briefReviewStore";
import {
  hoverBrief,
  selectBrief,
  unhoverBrief,
  useBriefRevealed,
  useHoveredBriefId,
  useSelectedBriefId,
} from "../state/briefSelectionStore";
import {
  answerTack,
  askToRevert,
  briefRefusalText,
  deleteBrief,
  editBrief,
  setBriefStatus,
  tackBriefPlace,
  useBriefs,
  useBriefsConsumer,
} from "../state/briefsStore";
import { seekToClamped } from "../state/navigation";
import { compositionOrRoot, useProjectStore } from "../state/projectStore";
import type { TackView } from "../../shared/agent-activity";
import { BRIEF_TEXT_LIMIT, type BriefView } from "../../shared/brief";
import {
  BRIEF_CARD_ATTR,
  cardReviewButtons,
  columnEntries,
  placeLine,
  questionPlaceLine,
  revertAskOffered,
  revertRefusalKey,
  sameRefs,
  seekTargetUs,
  statusKey,
  revertOffered,
  sessionServes,
  userStatusActions,
  type BriefRef,
} from "./briefColumnModel";
import { briefEditingPlace, openBriefInEditing } from "./openInEditing";
import { laneSeekUs } from "./screeningLaneModel";

const NO_TACKS: readonly TackView[] = [];

export function BriefColumn() {
  const root = useProjectStore((s) => compositionOrRoot(s.summary, s.summary?.root_id ?? null));
  if (!root) return null;
  return <Column root={root} />;
}

function Column({ root }: { root: CompositionSummary }) {
  const { t } = useTranslation();
  useBriefsConsumer();
  useBriefReviewConsumer();
  const briefs = useBriefs((s) => s.briefs);
  const loaded = useBriefs((s) => s.loaded);
  const tacks = useAgentActivity((s) => s.snapshot?.tacks ?? NO_TACKS);
  const selectedId = useSelectedBriefId();
  const hoveredId = useHoveredBriefId();
  const revealed = useBriefRevealed();
  const entries = useMemo(() => columnEntries(briefs, tacks), [briefs, tacks]);
  const listRef = useRef<HTMLOListElement | null>(null);

  // A card's hover names its brief's lane mark (`state/briefSelectionStore.ts`).
  // A card unmounted under the pointer never hears it leave: the column going
  // (another tab) takes back the hover its cards set.
  const hoveredHere = useRef<string | null>(null);
  const onHover = useCallback((id: string) => {
    hoveredHere.current = id;
    hoverBrief(id);
  }, []);
  const onUnhover = useCallback((id: string) => {
    if (hoveredHere.current === id) hoveredHere.current = null;
    unhoverBrief(id);
  }, []);
  useEffect(() => () => {
    if (hoveredHere.current !== null) unhoverBrief(hoveredHere.current);
  }, []);

  // A selection made anywhere (a pin, a lane mark, a new brief) brings its
  // card into view once; one this column made is already there. A press on
  // the mark of the brief already selected asks again (`revealBrief`).
  // `entries` is a dependency only for a card that lands after its selection
  // (a new brief): every agent activity update rebuilds the entries, and
  // scrolling on each would pull the column back from wherever the user
  // scrolled it.
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    const key = selectedId === null ? null : `${selectedId}#${revealed}`;
    if (key === null || scrolledFor.current === key) {
      scrolledFor.current = key;
      return;
    }
    const card = listRef.current?.querySelector(`[${BRIEF_CARD_ATTR}="${CSS.escape(selectedId!)}"]`);
    if (!card) return;
    card.scrollIntoView?.({ block: "nearest" });
    scrolledFor.current = key;
  }, [selectedId, revealed, entries]);

  // A deleted card took the focus with it: it goes to the card that took its
  // place (the next one, else the one before), else to the Briefs tab. Only a
  // focus that was dropped is moved.
  const [deleted, setDeleted] = useState<{ id: string; near: HTMLElement | null } | null>(null);
  const onDeleted = useCallback((id: string) => {
    const card = listRef.current?.querySelector(`[${BRIEF_CARD_ATTR}="${CSS.escape(id)}"]`);
    const near = card?.nextElementSibling ?? card?.previousElementSibling ?? null;
    setDeleted({ id, near: near?.querySelector<HTMLElement>(".brief-card-head") ?? null });
  }, []);
  // A refused delete keeps its card, and the focus stays where the dialog
  // returns it: a later removal of that brief by another hand must not move it.
  const onDeleteRefused = useCallback((id: string) => {
    setDeleted((d) => (d?.id === id ? null : d));
  }, []);
  useEffect(() => {
    if (deleted === null || entries.some((e) => e.kind === "brief" && e.brief.id === deleted.id)) return;
    setDeleted(null);
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const target = deleted.near?.isConnected ? deleted.near : document.getElementById("screening-tab-briefs");
    target?.focus();
  }, [deleted, entries]);

  const seek = useCallback((at: { placed?: boolean; composition_id: string | null; t_us: number | null }) => {
    const tUs = seekTargetUs(at, root.id);
    if (tUs !== null) seekToClamped(laneSeekUs(tUs, root));
  }, [root]);
  // A card press, and a question's link to its answer: select the brief and
  // seek to it, as a lane mark does.
  const pick = useCallback((id: string) => {
    selectBrief(id);
    const brief = useBriefs.getState().briefs.find((b) => b.id === id);
    if (brief) seek(brief);
  }, [seek]);

  if (!loaded && entries.length === 0) return null;
  return (
    <div className="brief-column-scroll">
      {entries.length === 0 ? (
        <EmptyColumn />
      ) : (
        <ol ref={listRef} className="brief-column" aria-label={t("shell.briefs.list")}>
          {entries.map((e) =>
            e.kind === "question" ? (
              <QuestionCard key={`q-${e.tack.id}`} tack={e.tack} answers={e.answers} onSeek={seek} onPick={pick} />
            ) : (
              <BriefCard
                key={e.brief.id}
                brief={e.brief}
                n={e.n}
                reverts={e.reverts}
                revertedBy={e.revertedBy}
                selected={selectedId === e.brief.id}
                hovered={hoveredId === e.brief.id}
                onPick={pick}
                onHover={onHover}
                onUnhover={onUnhover}
                onDeleted={onDeleted}
                onDeleteRefused={onDeleteRefused}
              />
            ),
          )}
        </ol>
      )}
      <AddBriefRow />
    </div>
  );
}

function AddBriefRow() {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("newBrief");
  const key = binding ? resolveAccelerator(binding) : "";
  const keyShortcuts = binding ? ariaKeyShortcut(binding) : undefined;
  const label = t("shell.briefs.add_new");
  const title = key ? t("shell.shortcut_hint", { action: label, key }) : undefined;
  return (
    <button
      type="button"
      className="brief-column-add"
      data-testid="brief-column-add"
      {...(title ? { title } : {})}
      {...(keyShortcuts ? { "aria-keyshortcuts": keyShortcuts } : {})}
      onClick={() => openBriefComposer()}
    >
      <span className="brief-column-add-icon" aria-hidden="true">
        <AppIcon icon={PlusIcon} size="heading" aria-hidden />
      </span>
      <span className="brief-column-add-label">{label}</span>
    </button>
  );
}

function EmptyColumn() {
  const { t } = useTranslation();
  const binding = useEffectiveBindings("newBrief");
  const key = binding ? resolveAccelerator(binding) : "";
  return (
    <div className="brief-column-empty" role="status">
      <p className="brief-column-empty-title">{t("shell.briefs.empty_title")}</p>
      <p className="brief-column-empty-hint">
        {key ? t("shell.briefs.empty_hint", { key }) : t("shell.briefs.empty_hint_nokey")}
      </p>
    </div>
  );
}

function useComposition(id: string | null): CompositionSummary | undefined {
  return useProjectStore((s) => (id === null ? undefined : s.summary?.compositions[id]));
}

interface BriefCardProps {
  brief: BriefView;
  n: number;
  /** The brief this one asks the agent to put back (`columnEntries`). */
  reverts: BriefRef | "gone" | null;
  /** The briefs asking the agent to put this one's work back. */
  revertedBy: BriefRef[];
  selected: boolean;
  /** Its lane mark is under the pointer or the keyboard focus. */
  hovered: boolean;
  onPick: (id: string) => void;
  /** The pointer or the keyboard focus entered or left the card. */
  onHover: (id: string) => void;
  onUnhover: (id: string) => void;
  /** Called as the delete is sent, while the card is still in the page. */
  onDeleted?: (id: string) => void;
  /** Called when that delete was refused and the card stays. */
  onDeleteRefused?: (id: string) => void;
}

/** The links are rebuilt with every column update, so they compare by what
 *  they name; every other prop by identity. */
function sameCardProps(a: BriefCardProps, b: BriefCardProps): boolean {
  const sameReverts = a.reverts === b.reverts
    || (typeof a.reverts === "object" && typeof b.reverts === "object" && a.reverts !== null && b.reverts !== null && sameRefs([a.reverts], [b.reverts]));
  return sameReverts && sameRefs(a.revertedBy, b.revertedBy) && a.brief === b.brief && a.n === b.n && a.selected === b.selected
    && a.hovered === b.hovered && a.onPick === b.onPick && a.onHover === b.onHover && a.onUnhover === b.onUnhover
    && a.onDeleted === b.onDeleted && a.onDeleteRefused === b.onDeleteRefused;
}

// Memoized: agent activity rebuilds the column's entries on every update, and
// a card's own props change only with its brief, number, links or selection.
const BriefCard = memo(function BriefCard({
  brief, n, reverts, revertedBy, selected, hovered, onPick, onHover, onUnhover, onDeleted, onDeleteRefused,
}: BriefCardProps) {
  const { t } = useTranslation();
  const comp = useComposition(brief.composition_id);
  const place = placeLine(brief, comp);
  const placeText = t(place.key, place.values);
  const status = t(statusKey(brief.status));
  const actions = userStatusActions(brief.status);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  const actionsRef = useFocusAfterEditor(editing || asking);
  const projectId = useProjectStore((s) => s.summary?.project_id);
  // Open in Editing needs the place to stand in the project now; which Group
  // instance it opens through is read at the press (`openBriefInEditing`).
  const openable = useProjectStore((s) => briefEditingPlace(brief, s, 0) !== null);
  const openLostId = useId();
  // The request is offered only while the brief is out of the agent's hands:
  // an agent resuming it (done → taken), or a session that serves it while
  // it is closed, closes an editor opened before.
  const served = useAgentActivity((s) => sessionServes(s.snapshot?.session, brief.id));
  const offered = revertOffered(brief, served);
  useEffect(() => {
    if (!offered) setAsking(false);
  }, [offered]);
  // A revert refusal note that offers the request carries its own button;
  // the action row's would be a second one of the same name.
  const [noteOffersAsk, setNoteOffersAsk] = useState(false);

  const run = async (write: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      await write();
      return true;
    } catch (e) {
      if (mounted.current) setError(briefRefusalText(e, t, "shell.briefs.failed"));
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const askRevert = async (text: string) => {
    setBusy(true);
    setError(null);
    try {
      const request = await askToRevert(brief, text);
      // The request can land after a project switch: it selects nothing there.
      if (useProjectStore.getState().summary?.project_id === projectId) selectBrief(request.id);
      if (mounted.current) setAsking(false);
    } catch (e) {
      if (mounted.current) setError(briefRefusalText(e, t, "shell.briefs.revert_ask_failed"));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const copy = async () => {
    setError(null);
    try {
      await copyBriefPointer(brief);
      if (mounted.current) setCopied(true);
    } catch {
      if (mounted.current) setError(t("shell.briefs.copy_failed"));
    }
  };

  const headLabel = !editing && brief.text !== ""
    ? t("shell.briefs.select_with_text", { n, status, place: placeText, text: brief.text })
    : t("shell.briefs.select", { n, status, place: placeText });

  return (
    <li
      className="brief-card"
      {...{ [BRIEF_CARD_ATTR]: brief.id }}
      data-testid="brief-card"
      data-status={brief.status}
      data-selected={selected || undefined}
      data-hovered={hovered || undefined}
      onMouseEnter={() => onHover(brief.id)}
      onMouseLeave={() => onUnhover(brief.id)}
      onFocus={() => onHover(brief.id)}
      onBlur={() => onUnhover(brief.id)}
    >
      <button
        type="button"
        className="brief-card-head"
        aria-pressed={selected}
        aria-label={headLabel}
        onClick={() => onPick(brief.id)}
      >
        <span className="brief-card-number" data-status={brief.status} aria-hidden="true">{n}</span>
        <span className="brief-card-main">
          {!editing && <span className="brief-card-text">{brief.text}</span>}
          <span className="brief-card-meta">
            <span className="brief-card-status" data-status={brief.status}>{status}</span>
            <span className="brief-card-meta-sep" aria-hidden="true">·</span>
            <span className={brief.placed ? "brief-card-place" : "brief-card-place is-lost"}>{placeText}</span>
          </span>
        </span>
      </button>
      <div className="brief-card-details">
        {editing && (
          <BriefEditor
            initial={brief.text}
            busy={busy}
            onCancel={() => setEditing(false)}
            onSave={async (text) => {
              if (await run(() => editBrief(brief.id, { text })) && mounted.current) setEditing(false);
            }}
          />
        )}
        {brief.reply_to !== null && <p className="brief-card-origin">{t("shell.briefs.reply_to")}</p>}
        {reverts === "gone" && <p className="brief-card-origin">{t("shell.briefs.revert_request_for_gone")}</p>}
        {reverts !== null && reverts !== "gone" && (
          <div className="brief-card-answers">
            <span>{t("shell.briefs.revert_request_for")}</span>
            <button type="button" className="brief-card-answer" onClick={() => onPick(reverts.id)}>
              {t("shell.briefs.number", { n: reverts.n })}
            </button>
          </div>
        )}
        {brief.reply !== null && (
          <div className="brief-card-reply">
            <p className="brief-card-reply-by">{t("shell.briefs.reply_label", { client: brief.reply.by.client })}</p>
            {brief.reply.stale && <p className="brief-card-stale">{t("shell.briefs.reply_stale")}</p>}
            <p className="brief-card-reply-text">{brief.reply.text}</p>
          </div>
        )}
        {revertedBy.length > 0 && (
          <div className="brief-card-answers">
            <span>{t("shell.briefs.revert_asked_in")}</span>
            {revertedBy.map((r) => (
              <button key={r.id} type="button" className="brief-card-answer" onClick={() => onPick(r.id)}>
                {t("shell.briefs.number", { n: r.n })}
              </button>
            ))}
          </div>
        )}
        {asking && (
          <BriefEditor
            initial={t("shell.briefs.revert_ask_text")}
            sendUnchanged
            busy={busy}
            label={t("shell.briefs.revert_ask_label")}
            submitLabel={t("shell.briefs.revert_ask_send")}
            onCancel={() => setAsking(false)}
            onSave={askRevert}
          />
        )}
        {!editing && !asking && (
          <ReviewActions
            brief={brief}
            n={n}
            served={served}
            onAsk={() => { setCopied(false); setError(null); setAsking(true); }}
            onAskOffered={setNoteOffersAsk}
          />
        )}
        {!editing && !asking && (
          <div className="brief-card-actions brief-card-actions--quiet" ref={actionsRef}>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setCopied(false); setEditing(true); }}>
              {t("shell.briefs.edit")}
            </Button>
            {actions.reopen && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => setBriefStatus(brief.id, "open"))}>
                {t("shell.briefs.reopen")}
              </Button>
            )}
            {actions.close && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => setBriefStatus(brief.id, "closed"))}>
                {t("shell.briefs.close")}
              </Button>
            )}
            {offered && !noteOffersAsk && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setCopied(false); setError(null); setAsking(true); }}>
                {t("shell.briefs.revert_ask")}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={!openable}
              title={t(openable ? "shell.briefs.open_in_editing_hint" : "shell.briefs.open_in_editing_lost")}
              aria-describedby={openable ? undefined : openLostId}
              onClick={() => {
                setCopied(false);
                setError(null);
                // The place went between the render and the press: nothing moved.
                if (!openBriefInEditing(brief)) setError(t("shell.briefs.open_in_editing_lost"));
              }}
            >
              {t("shell.briefs.open_in_editing")}
            </Button>
            {!openable && <span id={openLostId} className="sr-only">{t("shell.briefs.open_in_editing_lost")}</span>}
            <Button size="sm" variant="ghost" disabled={!canCopyPointer(briefPointerTarget(brief))} onClick={() => void copy()}>
              {t("shell.briefs.copy")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDeleting(true)}>
              {t("shell.briefs.delete")}
            </Button>
          </div>
        )}
        {error !== null && <p className="brief-card-error" role="alert">{error}</p>}
        {copied && <p className="brief-card-note" role="status">{t("shell.briefs.copied")}</p>}
      </div>
      {deleting && (
        <DeleteDialog
          n={n}
          onCancel={() => setDeleting(false)}
          onConfirm={async () => {
            // A selection naming the deleted brief reads as none
            // (`briefSelectionStore.ts`); it is left as it is.
            onDeleted?.(brief.id);
            if (!(await run(() => deleteBrief(brief.id)))) onDeleteRefused?.(brief.id);
            if (mounted.current) setDeleting(false);
          }}
        />
      )}
    </li>
  );
}, sameCardProps);

/** `asks`: the refusal whose note offers asking the agent instead, re-checked
 *  on every render (`revertAskOffered`), so the offer follows the brief's
 *  status and the session serving it; null for a note that offers none. */
type ReviewNote = { text: string; asks: BriefRevertRefusal | null };
/** What the confirmation will act on. A Revert all names the view of the
 *  scope read when Revert was pressed, so a change landing while the
 *  confirmation is open refuses it rather than being reverted unseen. */
type RevertConfirm = { kind: "all"; version: ReviewVersion } | { kind: "history"; check: BriefRevertCheck };

/** The card's Approve and Revert (ADR 0166 § Three ways, paths 1 and 2), when
 *  changes of this brief's await review. With only its changes: Approve all
 *  and Revert all, naming the view the scope was read against, so nothing
 *  landed since is settled unseen. With others' too: Approve all, so
 *  labelled, and a revert through history, checked first; a refusal is said
 *  in the card, offering `onAsk` (path 3) where asking the agent is the way
 *  left; `onAskOffered` says whether that offer is shown. */
function ReviewActions({
  brief, n, served, onAsk, onAskOffered,
}: {
  brief: BriefView;
  n: number;
  served: boolean;
  onAsk: () => void;
  onAskOffered: (shown: boolean) => void;
}) {
  const { t } = useTranslation();
  const read = useBriefReviewRead(brief.id);
  const scope = read?.scope ?? "none";
  const buttons = cardReviewButtons(brief, scope);
  const locked = useAgentActivity((s) => s.snapshot?.lock_reason != null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ReviewNote | null>(null);
  const [confirm, setConfirm] = useState<RevertConfirm | null>(null);
  const mounted = useMounted();
  // A confirmation belongs to the buttons it was opened from: when they go
  // (the scope emptied, the brief went back to open), it goes too rather
  // than coming back by itself with a stale view. A note stays: it answers
  // the user's own action, and the next action clears it.
  const offered = buttons !== null;
  useEffect(() => {
    if (!offered && !busy) setConfirm(null);
  }, [offered, busy]);
  const noteAsks = note !== null && note.asks !== null && revertAskOffered(note.asks, brief, served);
  const askShown = offered && noteAsks;
  useEffect(() => {
    onAskOffered(askShown);
    return () => onAskOffered(false);
  }, [askShown, onAskOffered]);

  if (buttons === null) {
    return note === null ? null : (
      <div className="brief-card-review-note" role="alert">
        <p className="brief-card-error">{note.text}</p>
      </div>
    );
  }

  const refused = (reason: BriefRevertRefusal) => {
    setNote({ text: t(revertRefusalKey(reason)), asks: reason });
  };
  const settle = async (act: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await act();
    } catch (e) {
      if (!mounted.current) return;
      if (parseCommandError(e)?.error === "HistoryLocked") refused("HistoryLocked");
      else setNote({ text: t("shell.briefs.review_failed"), asks: null });
    } finally {
      if (mounted.current) setBusy(false);
      void refreshBriefReview();
    }
  };

  // The version is the one this render's label came from.
  const version = read?.version ?? null;
  const approve = () => settle(async () => {
    if (!version) return;
    const r = await reviewApproveAll({ version });
    if (!r.applied && mounted.current) setNote({ text: t("shell.briefs.approve_stale"), asks: null });
  });

  // Revert all asks at once; a revert through history is checked first and
  // asks only when allowed, listing the user's entries it takes along.
  const revert = () => {
    if (buttons.revert === "all") {
      if (version) {
        setNote(null);
        setConfirm({ kind: "all", version });
      } else refused("ViewMoved");
      return;
    }
    void settle(async () => {
      const check = await reviewBriefRevertCheck(brief.id);
      if (!mounted.current) return;
      if (check.allowed && check.version !== null) setConfirm({ kind: "history", check });
      else refused(check.reason ?? "ViewMoved");
    });
  };

  const confirmed = async (c: RevertConfirm) => {
    await settle(async () => {
      if (c.kind === "all") {
        const r = await reviewRevertAll({ version: c.version });
        if (!r.applied && mounted.current) refused("ViewMoved");
      } else {
        const r = await reviewBriefRevert({ brief_id: brief.id, version: c.check.version! });
        if (!r.applied && mounted.current) refused(r.reason ?? "ViewMoved");
      }
    });
    if (mounted.current) setConfirm(null);
  };

  const revertTitle = locked
    ? t(revertRefusalKey("HistoryLocked"))
    : t(buttons.revert === "all" ? "shell.briefs.revert_all_hint" : "shell.briefs.revert_history_hint");
  const approveTitle = t(buttons.revert === "all" ? "shell.briefs.approve_hint" : "shell.briefs.approve_all_hint");
  return (
    <>
      <div className="brief-card-actions brief-card-review" data-review-scope={scope}>
        <Button size="sm" variant="ghost" disabled={busy || locked} title={revertTitle} onClick={revert}>
          {t("shell.briefs.revert")}
        </Button>
        <Button size="sm" variant="default" disabled={busy} title={approveTitle} onClick={() => void approve()}>
          {t(buttons.approveKey)}
        </Button>
      </div>
      {note !== null && (
        <div className="brief-card-review-note" role="alert">
          <p className="brief-card-error">{note.text}</p>
          {noteAsks && (
            <Button size="sm" variant="ghost" onClick={() => { setNote(null); onAsk(); }}>
              {t("shell.briefs.revert_ask")}
            </Button>
          )}
        </div>
      )}
      {confirm !== null && (
        <RevertDialog n={n} confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={() => confirmed(confirm)} />
      )}
    </>
  );
}

/** The revert's confirmation: what goes back, the user's own entries it takes
 *  along (a revert through history), and that it is one undo step. */
function RevertDialog({
  n, confirm, onCancel, onConfirm,
}: {
  n: number;
  confirm: RevertConfirm;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const discarded = confirm.kind === "history" ? confirm.check.discarded : [];
  return (
    <AppDialog
      title={t("shell.briefs.revert_title", { n })}
      onClose={busy ? undefined : onCancel}
      panelClassName="settings-panel brief-delete-dialog"
    >
      <div className="settings-body">
        <div className="settings-card">
          <p className="settings-blurb">
            {t(confirm.kind === "all" ? "shell.briefs.revert_all_body" : "shell.briefs.revert_history_body")}
          </p>
          {discarded.length > 0 && (
            <>
              <p className="settings-blurb">{t("shell.briefs.revert_discarded")}</p>
              <ul className="brief-revert-discarded" aria-label={t("shell.briefs.revert_discarded")}>
                {discarded.map((e) => (
                  <li key={e.op_id}>
                    <span>{t(e.label_key, { ...(e.label_args ?? {}), defaultValue: e.summary })}</span>
                    <time dateTime={e.timestamp}>{formatClock(e.timestamp)}</time>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="settings-blurb">{t("shell.briefs.revert_undo")}</p>
          <div className="export-actions">
            <Button size="lg" disabled={busy} onClick={onCancel}>
              {t("shell.briefs.cancel")}
            </Button>
            <Button
              variant="destructive"
              size="lg"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onConfirm();
              }}
            >
              {t("shell.briefs.revert_confirm")}
            </Button>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

/** Text editor shared by a brief's edit, a question's answer and a revert
 *  request. Mod+Enter saves; Esc cancels and goes no further, so the window's
 *  Esc handlers do not also fire. */
function BriefEditor({
  initial, sendUnchanged = false, busy, label, placeholder, submitLabel, onSave, onCancel,
}: {
  initial: string;
  /** The initial text is a proposal to send as it is, not the text being
   *  edited, so an unchanged text saves. */
  sendUnchanged?: boolean;
  busy: boolean;
  label?: string;
  placeholder?: string;
  submitLabel?: string;
  onSave: (text: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const trimmed = text.trim();
  const canSave = !busy && trimmed !== "" && trimmed.length <= BRIEF_TEXT_LIMIT && (sendUnchanged || trimmed !== initial.trim());
  const save = () => { if (canSave) void onSave(trimmed); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      save();
    }
  };
  return (
    <div className="brief-card-editor">
      <textarea
        className="app-input brief-card-input"
        aria-label={label ?? t("shell.briefs.text")}
        placeholder={placeholder}
        maxLength={BRIEF_TEXT_LIMIT}
        rows={3}
        value={text}
        disabled={busy}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="brief-card-actions">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("shell.briefs.cancel")}
        </Button>
        <Button size="sm" variant="default" disabled={!canSave} onClick={save}>
          {submitLabel ?? t("shell.briefs.save")}
        </Button>
      </div>
    </div>
  );
}

function DeleteDialog({ n, onCancel, onConfirm }: { n: number; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <AppDialog
      title={t("shell.briefs.delete_title", { n })}
      onClose={busy ? undefined : onCancel}
      panelClassName="settings-panel brief-delete-dialog"
    >
      <div className="settings-body">
        <div className="settings-card">
          <p className="settings-blurb">{t("shell.briefs.delete_body")}</p>
          <div className="export-actions">
            <Button size="lg" disabled={busy} onClick={onCancel}>
              {t("shell.briefs.cancel")}
            </Button>
            <Button
              variant="destructive"
              size="lg"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onConfirm();
              }}
            >
              {t("shell.briefs.delete_confirm")}
            </Button>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}

/** An agent question waiting on the user, answered by writing a brief at its
 *  place (`answerTack`). It stays open after an answer: only the agent or the
 *  Activity tab settles a tack; the card lists the briefs that answer it. */
function QuestionCard({
  tack, answers, onSeek, onPick,
}: {
  tack: TackView;
  answers: BriefRef[];
  onSeek: (at: { composition_id: string | null; t_us: number | null }) => void;
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const comp = useComposition(tack.composition_id);
  const place = questionPlaceLine(tack, comp);
  const placeText = t(place.key, place.values);
  const questionBy = t("shell.briefs.question_by", { client: tack.client });
  const headLabel = tack.label !== ""
    ? t("shell.briefs.select_question_with_text", { status: questionBy, place: placeText, text: tack.label })
    : t("shell.briefs.select_question", { status: questionBy, place: placeText });
  const answerable = tackBriefPlace(tack) !== null;
  const [answering, setAnswering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMounted();
  const actionsRef = useFocusAfterEditor(answering);
  const projectId = useProjectStore((s) => s.summary?.project_id);
  // The question is a tack: the review focus and hover link the card to its
  // lane mark (`agent/reviewFocus.ts`), as a Tacks tab row is linked.
  const focus = useReviewFocus((s) => (s.focus?.kind === "tack" && s.focus.id === tack.id ? s.focus : null));
  const hovered = useIsReviewHovered("tack", tack.id);
  const cardRef = useRef<HTMLLIElement | null>(null);
  // A lane mark selects the question: bring the card into view, per select,
  // so a repeated press finds a card the column has scrolled away from.
  useEffect(() => {
    if (focus !== null) cardRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [focus]);
  // A card unmounted under the pointer never hears it leave.
  useEffect(() => () => {
    releaseReviewHover({ kind: "tack", id: tack.id });
  }, [tack.id]);
  const enter = () => setReviewHover({ kind: "tack", id: tack.id });
  const leave = () => releaseReviewHover({ kind: "tack", id: tack.id });

  const answer = async (text: string) => {
    setBusy(true);
    setError(null);
    try {
      const brief = await answerTack(tack.id, text, tack);
      // The answer can land after a project switch: it selects nothing there.
      if (useProjectStore.getState().summary?.project_id === projectId) selectBrief(brief.id);
      if (mounted.current) setAnswering(false);
    } catch (e) {
      if (mounted.current) setError(briefRefusalText(e, t, "shell.briefs.answer_failed"));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <li
      ref={cardRef}
      className="brief-card is-question"
      data-testid="question-card"
      data-tack-id={tack.id}
      data-selected={focus !== null || undefined}
      data-hovered={hovered || undefined}
      onMouseEnter={enter}
      onMouseLeave={leave}
      onFocus={enter}
      onBlur={leave}
    >
      <button
        type="button"
        className="brief-card-head"
        aria-label={headLabel}
        aria-pressed={focus !== null}
        onClick={() => {
          setReviewFocus({ kind: "tack", id: tack.id });
          onSeek(tack);
        }}
      >
        <span className="brief-card-number is-question" aria-hidden="true">?</span>
        <span className="brief-card-main">
          <span className="brief-card-text brief-card-question-label">{tack.label}</span>
          <span className="brief-card-meta">
            <span className="brief-card-status" data-status="question">
              {questionBy}
            </span>
            <span className="brief-card-meta-sep" aria-hidden="true">·</span>
            <span className={tack.t_us === null ? "brief-card-place is-lost" : "brief-card-place"}>{placeText}</span>
          </span>
        </span>
      </button>
      <div className="brief-card-details">
        {tack.body !== "" && (
          <div className="brief-card-reply">
            <p className="brief-card-reply-text">{tack.body}</p>
          </div>
        )}
        {answers.length > 0 && (
          <div className="brief-card-answers">
            <span>{t("shell.briefs.answered_in")}</span>
            {answers.map((a) => (
              <button key={a.id} type="button" className="brief-card-answer" onClick={() => onPick(a.id)}>
                {t("shell.briefs.number", { n: a.n })}
              </button>
            ))}
          </div>
        )}
        {answering ? (
          <BriefEditor
            initial=""
            busy={busy}
            label={t("shell.briefs.answer_text")}
            placeholder={t("shell.briefs.answer_placeholder")}
            submitLabel={t("shell.briefs.answer_send")}
            onCancel={() => setAnswering(false)}
            onSave={answer}
          />
        ) : answerable ? (
          <div className="brief-card-actions" ref={actionsRef}>
            <Button size="sm" variant="default" onClick={() => { setError(null); setAnswering(true); }}>
              {t("shell.briefs.answer")}
            </Button>
          </div>
        ) : (
          <p className="brief-card-note">{t("shell.briefs.answer_no_place")}</p>
        )}
        {error !== null && <p className="brief-card-error" role="alert">{error}</p>}
      </div>
    </li>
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

/** Where focus goes when a card's editor closes: the editor held it, and its
 *  unmount drops it to the page, so it moves to the card's first action. A
 *  focus the user has since put elsewhere is left there. A layout effect, so
 *  the move lands in the commit that removes the editor: a passive one leaves
 *  the page focused until it runs, and a key pressed then goes nowhere. */
function useFocusAfterEditor(open: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed) return;
    const active = document.activeElement;
    if (active === null || active === document.body) ref.current?.querySelector("button")?.focus();
  }, [open]);
  return ref;
}
