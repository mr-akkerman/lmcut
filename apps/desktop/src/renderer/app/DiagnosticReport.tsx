import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DiagnosticSummary } from '../../shared/diagnostics'
import { AppDialog } from '../components/AppDialog'
import { CardGroup } from '../components/CardGroup'
import { Button } from '@/components/ui/button'
import { AppIcon } from '@/components/AppIcon'
import { CheckIcon, ShieldCheckIcon } from 'lucide-react'
import { ISSUES_URL } from './links'
import { create } from 'zustand'

export function diagnosticIssueUrl(summary: DiagnosticSummary): string {
  const previous = summary.previousSession
  // The repository disables blank issues. Address the existing form and its
  // field IDs instead of a body= URL that bypasses the template chooser.
  return `${ISSUES_URL}/new?${new URLSearchParams({
    template: 'bug_report.yml',
    title: previous ? '[Bug] App did not exit normally' : '[Bug] ',
    version: summary.environment,
    ...(previous ? { what: `Previous session: ${previous.startedAt}, LMCut ${previous.version}, ${previous.reason}\n\nPlease describe what you were doing.` } : {}),
    logs: '<!-- Review the exported ZIP, then drag it here to attach. This issue is public. -->',
  })}`
}

export function DiagnosticReport({ onClose, initialSummary }: {
  onClose: () => void
  initialSummary?: DiagnosticSummary
}) {
  const { t } = useTranslation()
  const [summary, setSummary] = useState<DiagnosticSummary | null>(initialSummary ?? null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (initialSummary) return
    let active = true
    void window.api.diagnostics.summary().then(s => { if (active) setSummary(s) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [initialSummary])

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(false)
    try { await action() } catch { setError(true) }
    finally { setBusy(false) }
  }
  const close = () => {
    void run(async () => {
      try {
        if (summary?.previousSession) await window.api.diagnostics.dismissPrevious()
      } catch {
        // Best-effort: failing to clear the previous-session marker must never
        // trap the user inside the modal dialog.
      } finally {
        onClose()
      }
    })
  }
  return (
    <AppDialog
      title={t(summary?.previousSession ? 'diagnostics.previous_title' : 'diagnostics.title')}
      onClose={busy ? undefined : close}
      panelClassName="settings-panel settings-panel--dialog diagnostic-report-panel"
    >
      <div className="settings-body dialog-body diagnostic-report">
        {summary?.previousSession && <p className="settings-warn">{t('diagnostics.previous_description')}</p>}
        <p className="settings-blurb">{t('diagnostics.description')}</p>
        <CardGroup className="diagnostic-steps-card">
          <ol className="diagnostic-steps">
            <li className="diagnostic-step" data-done={saved ? '' : undefined}>
              <span className="diagnostic-step-mark" aria-hidden="true">
                {saved ? <AppIcon icon={CheckIcon} size="body" /> : '1'}
              </span>
              <div className="diagnostic-step-body">
                <strong>{t('diagnostics.step_export_title')}</strong>
                <p className="settings-toggle-hint">{t('diagnostics.step_export_hint')}</p>
                {summary && !summary.available && <p role="status" className="settings-warn">{t('diagnostics.unavailable')}</p>}
                {saved && <p role="status" className="diagnostic-saved">{t('diagnostics.saved', { path: saved })}</p>}
                <div className="diagnostic-step-actions">
                  <Button variant="secondary" disabled={busy || !summary?.available} onClick={() => void run(async () => {
                    const file = await window.api.diagnostics.exportBundle()
                    if (file) setSaved(file)
                  })}>{t('diagnostics.export')}</Button>
                  {saved && <Button variant="ghost" disabled={busy} onClick={() => void run(() => window.api.shell.reveal(saved))}>{t('diagnostics.reveal')}</Button>}
                </div>
              </div>
            </li>
            <li className="diagnostic-step">
              <span className="diagnostic-step-mark" aria-hidden="true">2</span>
              <div className="diagnostic-step-body">
                <strong>{t('diagnostics.step_issue_title')}</strong>
                <p className="settings-toggle-hint">{t('diagnostics.step_issue_hint')}</p>
                <div className="diagnostic-step-actions">
                  <Button variant={saved ? 'default' : 'secondary'} disabled={busy || !summary} onClick={() => void run(async () => {
                    await window.api.shell.open(diagnosticIssueUrl(summary!))
                    if (summary?.previousSession) await window.api.diagnostics.dismissPrevious()
                  })}>{t('diagnostics.github')}</Button>
                </div>
              </div>
            </li>
          </ol>
        </CardGroup>
        <CardGroup className="diagnostic-meta-card">
          <aside className="diagnostic-privacy">
            <AppIcon icon={ShieldCheckIcon} size="title" strokeWidth={1.5} aria-hidden />
            <p>{t('diagnostics.privacy')}</p>
          </aside>
          {summary && <p className="diagnostic-env">{summary.environment}</p>}
        </CardGroup>
        {error && <p role="alert" className="settings-warn">{t('diagnostics.error')}</p>}
      </div>
      <footer className="dialog-footer">
        <Button variant="secondary" size="lg" disabled={busy} onClick={close}>{t('diagnostics.later')}</Button>
      </footer>
    </AppDialog>
  )
}

/** Whether the previous session's report is still to be settled: the
 *  first-run tour (ADR 0179) waits for it rather than stacking over it. */
export const usePreviousSessionReportState = create<{ state: 'checking' | 'open' | 'done' }>(() => ({ state: 'checking' }))

/** Mounted once above the startup/editor route, after the splash. Merely
 * reading the notice does not acknowledge it (including React StrictMode). */
export function PreviousSessionReport() {
  const [summary, setSummary] = useState<DiagnosticSummary | null>(null)
  useEffect(() => {
    let active = true
    void window.api.diagnostics.summary().then(s => {
      if (!active) return
      if (s.previousSession) { setSummary(s); usePreviousSessionReportState.setState({ state: 'open' }) }
      else usePreviousSessionReportState.setState({ state: 'done' })
    }).catch(() => {
      // A failed diagnostics IPC cannot block opening a project.
      if (active) usePreviousSessionReportState.setState({ state: 'done' })
    })
    return () => { active = false }
  }, [])
  const close = () => { setSummary(null); usePreviousSessionReportState.setState({ state: 'done' }) }
  return summary ? <DiagnosticReport initialSummary={summary} onClose={close} /> : null
}
