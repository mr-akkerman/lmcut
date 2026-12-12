// Popover body of the header's agent pill (ADR 0169, ADR 0170): MCP service
// status and URL, registered clients (or "Connect an agent…" leading to
// Settings → Agent), active work session and operation count, Unlock undo,
// End work session, and the button to Directing's Activity tab.
import { useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { useTranslation } from 'react-i18next'
import { Lock, Settings } from 'lucide-react'
import { invoke } from '@/bridge/ipc'
import { AppIcon } from '@/components/AppIcon'
import { Button } from '@/components/ui/button'
import type { AgentConnectionSnapshot } from '../../shared/agent-activity'
import { getCommand } from '../commands/registry'
import { agentSessionEnd } from '../ipc'
import { tryMutate } from '../errors/tryMutate'
import { formatClock } from '../history/historyRows'
import { useShellMode } from '../shell/shellStore'
import { useAgentActivity } from './activityStore'
import { noAgentConnected } from './agentConnections'

export interface AgentPillPopoverProps {
  connections: AgentConnectionSnapshot | null
  /** Count of unreviewed agent changes (ADR 0115); hides the review section at 0. */
  unreviewedCount?: number
  /** Closes the popover before navigating away (Directing or Settings). */
  onClose: (event?: ReactMouseEvent<HTMLButtonElement>) => void
  /** Opens Settings → Agent. */
  onOpenSettings: () => void
  /** Opens Directing's Activity tab. */
  onOpen?: () => void
  /** Opens Directing's Activity → Changes list. Falls back to `onOpen` or `openAgentPanel`. */
  onOpenChanges?: () => void
}

export function AgentPillPopover({
  connections,
  unreviewedCount = 0,
  onClose,
  onOpenSettings,
  onOpen,
  onOpenChanges,
}: AgentPillPopoverProps) {
  const { t } = useTranslation()
  const snapshot = useAgentActivity(s => s.snapshot)
  const inScreening = useShellMode() === 'screening'
  const actionPending = useRef(false)
  const [busy, setBusy] = useState<string | null>(null)

  const session = snapshot?.session ?? null
  const activities = snapshot?.activities ?? []
  const running = activities.filter(a => a.state === 'running').length
  const sessionOps = session ? activities.filter(a => a.session_id === session.id).length : 0
  const locked = snapshot?.lock_reason != null
  const connectedClients = connections?.available ? connections.connections : []
  const offline = connections !== null && !connections.available
  const disconnected = noAgentConnected(connections, session !== null)

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    if (actionPending.current) return
    actionPending.current = true
    setBusy(key)
    try {
      await tryMutate(fn, key)
    } finally {
      actionPending.current = false
      setBusy(null)
    }
  }

  const handleOpenSettings = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClose(event)
    onOpenSettings()
  }

  const handleOpenDirecting = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClose(event)
    onOpen?.()
  }

  const handleOpenChanges = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClose(event)
    useAgentActivity.setState({ tab: 'changes' })
    if (onOpenChanges) onOpenChanges()
    else if (onOpen) onOpen()
    else void getCommand('openAgentPanel')?.run()
  }

  const dotClass = connections === null
    ? 'agent-service-dot'
    : connections.available
      ? 'agent-service-dot available'
      : 'agent-service-dot offline'

  const serviceLabel = t(
    connections === null
      ? 'agent_panel.service_unknown'
      : connections.available
        ? 'agent_panel.service_ready'
        : 'agent_panel.service_offline',
  )

  return (
    <div className="agent-pill-popover-body">
      <Popover.Title className="sr-only">{t('agent_pill.popover.title')}</Popover.Title>

      {/* MCP service availability and local endpoint URL. */}
      <section className="agent-popover-section" data-testid="agent-popover-service">
        <div className="agent-popover-service-row">
          <span className={dotClass} aria-hidden="true" />
          <span className="agent-popover-service-label">{serviceLabel}</span>
        </div>
        {connections?.available && connections.url && (
          <code className="agent-popover-url">{connections.url}</code>
        )}
      </section>

      {/* Active work session / operation count, End work session, Unlock undo. */}
      <section className="agent-popover-section" data-testid="agent-popover-session">
        {session ? (
          <div className="agent-popover-session-row">
            <div className="agent-popover-session-copy">
              <strong
                className="agent-popover-session-reason"
                title={`${session.client} · ${session.reason}`}
              >
                {session.reason}
              </strong>
              <small className="agent-popover-session-meta">
                {session.client || t('agent_pill.unnamed_client')} · {t('agent_panel.operation_count', { count: sessionOps })}
                {running > 0 ? ` · ${t('agent_panel.running_count', { count: running })}` : ''}
              </small>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              aria-label={t('agent_panel.end_session')}
              title={t('agent_panel.end_hint')}
              aria-description={t('agent_panel.end_hint')}
              onClick={() => void runAction('agent_session_end', agentSessionEnd)}
            >
              {t('agent_panel.end_short')}
            </Button>
          </div>
        ) : (
          <div className="agent-popover-status-line" role="status">
            <span>
              {running > 0
                ? t('agent_panel.running_count', { count: running })
                : t('agent_panel.no_running')}
            </span>
            {activities.length > 0 && (
              <small>{t('agent_panel.operation_count', { count: activities.length })}</small>
            )}
          </div>
        )}

        {locked && (
          <div className="agent-popover-lock" data-testid="agent-popover-lock">
            <AppIcon icon={Lock} size="label" aria-hidden />
            <span
              className="agent-popover-lock-reason"
              title={snapshot?.lock_reason || t('agent_panel.locked')}
            >
              {snapshot?.lock_reason || t('agent_panel.locked')}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void runAction('agent_unlock_history', () => invoke('agent_unlock_history'))}
            >
              {t('agent_panel.unlock')}
            </Button>
          </div>
        )}
      </section>

      {/* Unreviewed agent changes (ADR 0115, ADR 0170): quick jump to Changes. */}
      {unreviewedCount > 0 && (
        <section className="agent-popover-section" data-testid="agent-popover-review">
          <div className="agent-popover-review-row">
            <div className="agent-popover-review-copy">
              <strong className="agent-popover-review-title">
                {t('changes.status', { count: unreviewedCount })}
              </strong>
              <small className="agent-popover-muted">{t('changes.subtitle')}</small>
            </div>
            <Button
              size="xs"
              variant="default"
              data-testid="agent-popover-review-button"
              onClick={handleOpenChanges}
            >
              {t('agent_pill.popover.review_changes')}
            </Button>
          </div>
        </section>
      )}

      {/* Registered clients or "Connect an agent…" prompt. */}
      <section className="agent-popover-section" data-testid="agent-popover-clients">
        {disconnected ? (
          <div className="agent-popover-connect" data-testid="agent-popover-not-connected">
            <p className="agent-popover-connect-title">{t('agent_panel.not_connected')}</p>
            <p className="agent-popover-muted">{t('agent_pill.popover.not_connected_hint')}</p>
            <Button size="sm" variant="default" onClick={handleOpenSettings}>
              {t('agent_panel.connect')}
            </Button>
          </div>
        ) : connectedClients.length > 0 ? (
          <>
            <p className="agent-popover-section-label">{t('agent_pill.popover.clients_heading')}</p>
            <ul className="agent-popover-client-list">
              {connectedClients.map(c => (
                <li key={c.id} className="agent-popover-client">
                  <strong>{c.client} {c.version}</strong>
                  <small>{t('agent_panel.last_activity', { time: formatClock(c.last_activity_at) })}</small>
                </li>
              ))}
            </ul>
            <p className="agent-popover-note">{t('agent_panel.connection_note')}</p>
          </>
        ) : connections !== null && !offline ? (
          <>
            <p className="agent-popover-muted">{t('agent_panel.no_connections')}</p>
            <p className="agent-popover-note">{t('agent_panel.connection_note')}</p>
          </>
        ) : null}
      </section>

      {/* Footer actions: Directing's Activity tab and Settings → Agent. */}
      {(onOpen || !disconnected) && (
        <footer className="agent-popover-footer" data-testid="agent-popover-footer">
          {onOpen && (
            <Button size="sm" variant="secondary" onClick={handleOpenDirecting}>
              {t(inScreening ? 'agent_pill.popover.open_activity' : 'agent_pill.popover.open_directing')}
            </Button>
          )}
          {!disconnected && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t('agent_panel.connection_settings')}
              title={t('agent_panel.connection_settings')}
              onClick={handleOpenSettings}
            >
              <AppIcon icon={Settings} size="body" aria-hidden />
              <span>{t('agent_pill.popover.connection_settings')}</span>
            </Button>
          )}
        </footer>
      )}
    </div>
  )
}
