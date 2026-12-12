// The agent pill (ADR 0167 § State and drawing, ADR 0169, ADR 0170,
// CONTEXT.md "Agent pill"): the active session agent's client, the brief it
// serves, its current step and its presence state — or live MCP connection
// status when no work session is open — as one compact header control. When
// `onOpenSettings` is provided, pressing the pill opens its popover holding
// MCP status, URL, registered clients, Unlock undo, End session, operation
// count, and links to Directing and Settings → Agent.
import { useCallback, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { AppPopoverPositioner } from '../components/PopupPositioner'
import { useMenuPointerFocusRelease } from '../menu/Menu'
import { formatClock } from '../history/historyRows'
import { useBriefs, useBriefsConsumer } from '../state/briefsStore'
import { useAgentActivity } from './activityStore'
import { toolLabel } from './activityRows'
import { useAgentConnections } from './agentConnections'
import { useAgentPresence } from './presence'
import { useUnreviewedCount } from './reviewStore'
import { AgentPillPopover } from './AgentPillPopover'
import './activity.css'

/** Longest brief text the pill shows before cutting it with an ellipsis; the
 *  tooltip carries the whole text. */
export const PILL_BRIEF_MAX_CHARS = 40

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}
const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** `text` cut to `max` characters with an ellipsis. A character is a grapheme,
 *  so the cut never splits an emoji sequence or a letter from its accent. */
export function truncateBrief(text: string, max = PILL_BRIEF_MAX_CHARS): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  const chars = graphemes ? Array.from(graphemes.segment(flat), s => s.segment) : [...flat]
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

export interface AgentPillProps {
  /** Opens Directing's Activity tab. Without `onOpenSettings`, pressing the
   *  pill invokes this directly; with `onOpenSettings`, the pill opens its
   *  status popover and offers this as a button inside it. */
  onOpen?: () => void
  /** Opens Directing's Changes list from the unreviewed-changes section inside
   *  the popover. Falls back to `onOpen` or the `openAgentPanel` command. */
  onOpenChanges?: () => void
  /** Enables the MCP status & connection popover (ADR 0169, ADR 0170) and
   *  keeps the pill visible even when no work session is active. */
  onOpenSettings?: () => void
  /** With no active session, show a compact "No agent" pill instead of nothing. */
  showWhenAbsent?: boolean
  /** Feeds presence while true; a header mounted but hidden passes false. */
  enabled?: boolean
  className?: string
}

export function AgentPill({
  onOpen,
  onOpenChanges,
  onOpenSettings,
  showWhenAbsent = false,
  enabled = true,
  className,
}: AgentPillProps) {
  const { t } = useTranslation()
  const popoverMode = onOpenSettings !== undefined
  const [open, setOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const { triggerRef, onOpenChange: trackFocusRelease, finalFocus } = useMenuPointerFocusRelease()

  const presence = useAgentPresence(enabled)
  const connections = useAgentConnections(undefined, enabled && popoverMode, refreshKey)
  const trackReview = enabled && (popoverMode || onOpenChanges !== undefined)
  const rawUnreviewedCount = useUnreviewedCount(trackReview)
  const unreviewedCount = trackReview ? rawUnreviewedCount : 0
  const briefId = presence?.brief_id
  useBriefsConsumer(enabled && briefId !== undefined)
  const briefText = useBriefs(s => briefId === undefined ? undefined : s.briefs.find(b => b.id === briefId)?.text)
  const briefStatus = useBriefs(s => briefId === undefined ? undefined : s.briefs.find(b => b.id === briefId)?.status)
  const startedAt = useAgentActivity(s => {
    const session = s.snapshot?.session
    return presence && session?.id === presence.session_id ? session.started_at : undefined
  })
  const lockReason = useAgentActivity(s => s.snapshot?.lock_reason ?? null)
  const locked = lockReason !== null
  const noMotion = useSyncExternalStore(subscribeReducedMotion, reducedMotion, () => false)

  const handleOpenChange = useCallback(
    (next: boolean, details: { reason: string; event?: Event | undefined }) => {
      trackFocusRelease(next, details)
      setOpen(next)
      if (next) setRefreshKey(k => k + 1)
    },
    [trackFocusRelease],
  )

  const closeFromAction = useCallback(
    (event?: ReactMouseEvent<HTMLButtonElement>) => {
      trackFocusRelease(false, { reason: 'close-press', event: event?.nativeEvent })
      setOpen(false)
    },
    [trackFocusRelease],
  )

  if (!presence && !showWhenAbsent && !popoverMode) return null

  const connectedClients = connections?.available ? connections.connections : []
  const state = presence
    ? presence.state
    : popoverMode && connections !== null && !connections.available
      ? 'offline'
      : popoverMode && connectedClients.length > 0
        ? 'ready'
        : 'absent'
  const stateLabel = t(`agent_pill.state.${state}`)
  const client = presence
    ? presence.client || t('agent_pill.unnamed_client')
    : state === 'ready'
      ? connectedClients.length === 1
        ? connectedClients[0]!.client || t('agent_pill.unnamed_client')
        : t('agent_pill.clients_count', { count: connectedClients.length })
      : state === 'offline'
        ? t('agent_pill.offline')
        : t('agent_pill.no_agent')
  const brief = briefText ? truncateBrief(briefText) : null
  const step = presence?.step ? toolLabel(t, presence.step) : null
  const lockLabel = locked
    ? lockReason
      ? `${t('agent_panel.locked')}: ${lockReason}`
      : t('agent_panel.locked')
    : null
  const baseTooltip = presence
    ? [
        t('agent_pill.tooltip_client', { client }),
        t('agent_pill.tooltip_connection', { id: presence.connection_id }),
        ...(startedAt ? [t('agent_pill.tooltip_started', { time: formatClock(startedAt) })] : []),
        ...(briefText ? [t('agent_pill.tooltip_brief', { text: briefText })] : []),
      ].join('\n')
    : state === 'ready'
      ? `${t('agent_panel.service_ready')} · ${client}`
      : state === 'offline'
        ? t('agent_panel.service_offline')
        : popoverMode
          ? t('agent_pill.no_agent_popover_hint')
          : t('agent_pill.no_agent_hint')
  const tooltipParts = [baseTooltip]
  if (unreviewedCount > 0) {
    tooltipParts.push(t('agent_pill.tooltip_unreviewed', { count: unreviewedCount }))
  }
  if (popoverMode && lockLabel) tooltipParts.push(lockLabel)
  const tooltip = tooltipParts.join('\n')
  const pulse = state === 'working' && !noMotion
  const interactive = popoverMode || onOpen !== undefined

  const body = <>
    <span className={`agent-pill-dot${pulse ? ' is-pulsing' : ''}`} aria-hidden />
    <span className="agent-pill-client">{client}</span>
    {brief && <span className="agent-pill-brief">{brief}</span>}
    {brief && briefStatus && <span className="agent-pill-brief-status">{t(`agent_pill.brief_status.${briefStatus}`)}</span>}
    {step && <span className="agent-pill-step">{step}</span>}
    {/* In the button the state is part of its name; in the status span the
        live region below already reads it. Outside a work session, a ready
        pill names only the client visually, so append the state for screen
        readers. */}
    {presence && <span className="agent-pill-state" aria-hidden={!interactive}>{stateLabel}</span>}
    {!presence && popoverMode && state === 'ready' && (
      <span className="sr-only"> · {stateLabel}</span>
    )}
    {unreviewedCount > 0 && (
      <span className="agent-pill-review" data-testid="agent-pill-review">
        {t('changes.status', { count: unreviewedCount })}
      </span>
    )}
    {popoverMode && locked && (
      <>
        <AppIcon icon={Lock} size="caption" className="agent-pill-lock" aria-hidden />
        <span className="sr-only"> · {lockLabel}</span>
      </>
    )}
  </>
  // Only the state is live: the step changes with every call and would flood
  // a screen reader. The region sits beside the pill, never inside a button,
  // whose children are presentational and may not announce.
  const liveState = presence || (popoverMode && connections !== null) ? stateLabel : ''
  const live = <span className="sr-only" role="status" aria-live="polite">{liveState}</span>
  const classes = `agent-pill${className ? ` ${className}` : ''}`

  if (onOpenSettings !== undefined) {
    return (
      <>
        <Popover.Root open={open} onOpenChange={handleOpenChange}>
          <Popover.Trigger
            ref={triggerRef}
            className={classes}
            data-state={state}
            {...(unreviewedCount > 0 ? { 'data-unreviewed': String(unreviewedCount) } : {})}
            data-testid="agent-pill"
            title={tooltip}
          >
            {body}
          </Popover.Trigger>
          <Popover.Portal>
            <AppPopoverPositioner
              sticky={false}
              align="end"
              sideOffset={6}
              className="app-popup-positioner"
            >
              <Popover.Popup
                className="app-menu-list agent-pill-popover"
                data-testid="agent-pill-popover"
                finalFocus={finalFocus}
              >
                <AgentPillPopover
                  connections={connections}
                  unreviewedCount={unreviewedCount}
                  onClose={closeFromAction}
                  onOpenSettings={onOpenSettings}
                  {...(onOpen ? { onOpen } : {})}
                  {...(onOpenChanges ? { onOpenChanges } : {})}
                />
              </Popover.Popup>
            </AppPopoverPositioner>
          </Popover.Portal>
        </Popover.Root>
        {live}
      </>
    )
  }

  const unreviewedAttr = unreviewedCount > 0 ? { 'data-unreviewed': String(unreviewedCount) } : {}
  return onOpen
    ? <><button type="button" className={classes} data-state={state} {...unreviewedAttr} title={tooltip} onClick={onOpen}>{body}</button>{live}</>
    : <span className={classes} data-state={state} {...unreviewedAttr} title={tooltip}>{body}{live}</span>
}
