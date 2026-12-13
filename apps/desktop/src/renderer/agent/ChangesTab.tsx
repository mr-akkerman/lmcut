import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, ScissorsIcon, Undo2 } from 'lucide-react'
import { useProjectStore } from '../state/projectStore'
import { AppIcon } from '@/components/AppIcon'
import { approveAllChanges, revertAllChanges, setShowUser, useChangeWords, useReview, useReviewView } from './reviewStore'
import { groupChanges, sessionReason, sessionReasonIndex, type ChangeRow } from './changeModel'
import type { Change } from '../../shared/review'
import { changePlace, changeTitle, describeChange } from './changeWords'
import { canLocate } from './locate'
import { JumpButton } from './JumpButton'
import { openChangeInEditing } from '../shell/openInEditing'
import { useAgentActivity } from './activityStore'
import { releaseReviewHover, setReviewFocus, setReviewHover, useIsReviewFocused, useIsReviewHovered, useReviewFocus, type ReviewItem } from './reviewFocus'

export interface ChangesTabProps {
  /** Render whole-review Approve all / Revert all buttons in the toolbar.
   *  `ScreeningMode` passes `false` through `AgentPanel` so its pinned
   *  right-panel footer is the sole home for whole-review settlement
   *  (ADR 0170), leaving only the user-changes filter and stale badge here. */
  showReviewActions?: boolean | undefined
}

/** The Changes tab of Screening's agent panel (ADR 0115): what differs from
 *  the Review baseline because an agent touched it, grouped by composition and
 *  in timeline order. A row jumps the preview to its change, or opens it in
 *  Editing (docs/mcp.md#agent-panel-and-lifecycle).
 *
 *  The list is settled as a whole, never row by row: Approve all makes the
 *  current state the baseline, Revert all restores the baseline as one
 *  undoable commit (as a checkpoint restore does, so not under the history
 *  lock). Both compare whole states, so both take the user's own differences
 *  with the agent's.
 *
 *  "Show my changes" lists the differences only the user made, too. They need
 *  no approval — the baseline is what the user accepted, and their own edits
 *  are accepted by making them — so their rows are muted and marked as the
 *  user's. Main sends them only while shown.
 *
 *  Either action names the list on screen; one made after an agent changed
 *  the list does nothing and says so in the toolbar, over the fresh list.
 *
 *  A row's click focuses its change (the review focus, shared with the
 *  timelines: its range washed, its clips or ghost outlined, the others'
 *  marks stepping back); a second click lets it go. Hovering a row outlines
 *  its clips. Neither seeks — Locate does. In Screening, which holds the root,
 *  a row offers Jump (the player to its time) and Open in Editing (Locate,
 *  after switching the mode: `shell/openInEditing.ts`).
 *
 *  Each row describes one entity and identifies its work session.
 */
export function ChangesTab({ showReviewActions = true }: ChangesTabProps = {}) {
  const { t } = useTranslation()
  const view = useReviewView()
  const showUser = useReview(s => s.showUser)
  const stale = useReview(s => s.actionStale)
  const summary = useProjectStore(s => s.summary)
  const [busy, setBusy] = useState(false)
  const focus = useReviewFocus(s => s.focus)
  const list = useRef<HTMLDivElement>(null)
  const activity = useAgentActivity(s => s.snapshot)
  const reasons = useMemo(() => sessionReasonIndex(activity), [activity])
  const words = useChangeWords({ frame: 'review' })
  const unreviewed = view?.unreviewed ?? []
  const groups = useMemo(
    () => (view ? groupChanges(view.unreviewed, showUser ? view.user : [], summary?.root_id ?? null) : []),
    [view, showUser, summary?.root_id])

  // A ghost focuses a change; bring its row into view.
  useEffect(() => {
    if (focus?.kind !== 'change' || focus.source !== 'review') return
    const row = list.current?.querySelector<HTMLElement>(`[data-change-id="${CSS.escape(focus.id)}"]`)
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [focus])

  const locked = activity?.lock_reason != null
  const settle = async (run: () => Promise<boolean>) => {
    if (busy) return
    setBusy(true)
    try { await run() } finally { setBusy(false) }
  }

  /** A group heading: the composition's name, whole-composition changes
   *  under "Groups", a composition gone since as a removed group. */
  const heading = (id: string | null): string =>
    id === null ? t('changes.group_project') : words.compositionName(id) ?? t('changes.group_gone')

  const row = (r: ChangeRow) => {
    const { change: c, source } = r
    const when = changePlace(c, words)
    return <ChangeRowView key={`${source}-${c.id}`} change={c} source={source}
      title={changeTitle(c, words)} line={[describeChange(c, words), when?.text].filter(Boolean).join(' · ')} timecode={when?.timecode}
      reason={source === 'agent' ? sessionReason(c, reasons) : null}
      locatable={canLocate({ kind: 'change', change: c })} />
  }

  const userCount = view?.user_count ?? 0
  const empty = !view ? 'agent_panel.loading' : !view.has_baseline ? 'changes.no_baseline' : 'changes.empty'
  const canShowUser = userCount > 0
  const showButtons = showReviewActions && unreviewed.length > 0
  const toolbar = canShowUser || stale !== null || showButtons
  return <div className="agent-tacks agent-changes" role="tabpanel" aria-label={t('agent_panel.tab_changes')}>
    {/* The unreviewed count is the tab's badge; the subtitle, its title. The
        toolbar holds only what can act: the user's filter while they have
        changes, any stale-view notice, and (when no host footer owns them)
        Approve all and Revert all while something awaits review. */}
    {toolbar && <div className="agent-activity-toolbar">
      {canShowUser && <button type="button" aria-pressed={showUser} title={t('changes.show_mine_hint')}
        onClick={() => setShowUser(!showUser)}>{t('changes.show_mine', { count: userCount })}</button>}
      {stale && <span className="agent-changes-stale" role="status" title={t(`changes.${stale}_stale`)}>{t(`changes.${stale}_stale_short`)}</span>}
      {showButtons && <>
        <button type="button" className="agent-changes-revert-all" disabled={busy || locked}
          title={locked ? t('changes.revert_all_locked') : t('changes.revert_all_hint')}
          onClick={() => void settle(revertAllChanges)}><AppIcon icon={Undo2} size="body" />{t('changes.revert_all')}</button>
        <button type="button" className="agent-changes-approve-all" disabled={busy} title={t('changes.approve_all_hint')}
          onClick={() => void settle(approveAllChanges)}><AppIcon icon={CheckCheck} size="body" />{t('changes.approve_all')}</button>
      </>}
    </div>}
    <div className="agent-activity-list" ref={list}>
      {!groups.length && (view
        ? <div className="agent-empty"><p>{t(empty)}</p><p className="agent-empty-subtitle">{t('changes.retention')}</p></div>
        : <p className="agent-empty">{t(empty)}</p>)}
      {groups.map(g => <section key={g.compositionId ?? 'project'} className="agent-work-group agent-change-group">
        <h3 className="agent-change-group-heading"><span>{heading(g.compositionId)}</span>
          <small>{t('changes.group_count', { count: g.rows.filter(r => r.source === 'agent').length })}</small></h3>
        {g.rows.map(row)}
      </section>)}
      {groups.length > 0 && <p className="agent-retention-note agent-list-footnote">{t('changes.retention')}</p>}
    </div>
  </div>
}

interface ChangeRowViewProps {
  change: Change
  source: ChangeRow['source']
  title: string
  /** What changed and where, on one line. */
  line: string
  timecode: string | undefined
  /** The work session that last edited it: an agent row's only. */
  reason: string | null
  locatable: boolean
}

/** One change's row. Its selection and hover are read here, by its id, so a
 *  hover moving between rows or lane marks re-renders the two rows it names,
 *  never the list. */
const ChangeRowView = memo(function ChangeRowView({ change: c, source, title, line, timecode, reason, locatable }: ChangeRowViewProps) {
  const { t } = useTranslation()
  const focused = useIsReviewFocused('change', c.id, 'review')
  // A mark under the pointer or the keyboard focus on the lane strip names
  // its row here.
  const hovered = useIsReviewHovered('change', c.id, 'review')
  const item = useMemo<ReviewItem>(() => ({ kind: 'change', source: 'review', id: c.id }), [c.id])
  // A row unmounted under the pointer never hears it leave.
  useEffect(() => () => releaseReviewHover(item), [item])
  // Open in Editing found the change's place gone between the render and the
  // press: the row says so while the place stays gone.
  const [openLost, setOpenLost] = useState(false)
  const reasonId = useId()
  return <article data-change-id={c.id} data-source={source} data-selected={focused ? 'true' : undefined}
    data-hovered={hovered ? 'true' : undefined}
    className={`agent-change class-${c.class} source-${source}`}
    onMouseEnter={() => setReviewHover(item)} onMouseLeave={() => releaseReviewHover(item)}
    onFocus={() => setReviewHover(item)} onBlur={() => releaseReviewHover(item)}>
    <div className="agent-tack-row">
      <button type="button" className="agent-tack-main agent-change-main" aria-pressed={focused}
        onClick={() => setReviewFocus(focused ? null : item)}>
        <span className={`agent-change-badge class-${c.class}`}>{t(`changes.class_${c.class}`)}</span>
        <span className="agent-activity-copy agent-change-copy"><span>{title}</span>
          <small title={timecode}>{line}</small>
          {reason && <small className="agent-change-from">{t('changes.from_session', { reason })}</small>}</span>
      </button>
      {source === 'user' && <span className="agent-change-mine" title={t('changes.mine_hint')}>{t('changes.mine')}</span>}
      <JumpButton item={{ kind: 'change', change: c }} onJump={() => setReviewFocus(item)} />
      <button type="button" aria-label={t('changes.open_in_editing')}
        title={locatable ? t('changes.open_in_editing') : t('changes.open_in_editing_gone')} disabled={!locatable}
        aria-describedby={locatable ? undefined : reasonId}
        onClick={() => {
          // A place gone since the render moves nothing, the focus included.
          const opened = openChangeInEditing(c)
          setOpenLost(!opened)
          if (opened) setReviewFocus(item)
        }}><AppIcon icon={ScissorsIcon} size="body" /></button>
      {!locatable && <span id={reasonId} className="sr-only">{t('changes.open_in_editing_gone')}</span>}
    </div>
    {openLost && !locatable && <p className="agent-change-error" role="alert">{t('changes.open_in_editing_gone')}</p>}
  </article>
})
