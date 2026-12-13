// Shared update notice row for the floating sidebar footer on both Startup and
// the editor (ADR 0170): surfaces available, downloading, ready, macOS
// Squirrel.Mac staged, restarting, and download-error phases without starting
// a check or download on its own.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLineIcon } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { SidebarRow } from '@/components/SidebarRow'
import { useReturnFocusOnUnmount } from '../focus/useReturnFocusOnUnmount'
import {
  buildSidebarUpdateView,
  type SidebarUpdateView,
} from '../shell/sidebarStatusModel'
import { useNoticedUpdate } from './updateStatus'
import { UpdateDialog } from './UpdateDialog'

export interface UpdateButtonProps {
  /** Icon-rail mode inside the floating sidebar footer. */
  collapsed?: boolean | undefined
  /** Keep a muted "Check for Updates…" row visible in development builds when
   *  no release is offered (Startup passes true; the editor passes false so an
   *  idle sidebar footer stays empty). */
  showWhenIdleInDev?: boolean | undefined
  /** Opens a host-owned `UpdateDialog` instead of mounting a local instance. */
  onOpen?: (() => void) | undefined
  /** Optional class override for the `SidebarRow`. */
  className?: string | undefined
  /** Optional `data-testid` override for the `SidebarRow`. */
  testId?: string | undefined
}

/** Release notice row in the sidebar footer (Startup and editor). */
export function UpdateButton({
  collapsed = false,
  showWhenIdleInDev = true,
  onOpen,
  className = 'startup-update-toggle',
  testId = 'startup-sidebar-update',
}: UpdateButtonProps = {}) {
  const { t } = useTranslation()
  const update = useNoticedUpdate()
  const [open, setOpen] = useState(false)
  const view = buildSidebarUpdateView(
    t,
    update,
    showWhenIdleInDev && import.meta.env.DEV,
  )
  const ownsDialog = onOpen === undefined

  if (!view && (!ownsDialog || !open)) return null

  const handleClick = () => {
    if (onOpen) onOpen()
    else setOpen(true)
  }

  return (
    <>
      {view && (
        <UpdateSidebarRow
          view={view}
          collapsed={collapsed}
          className={className}
          testId={testId}
          onClick={handleClick}
        />
      )}
      {ownsDialog && open && <UpdateDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function UpdateSidebarRow({
  view,
  collapsed,
  className,
  testId,
  onClick,
}: {
  view: SidebarUpdateView
  collapsed: boolean
  className: string
  testId: string
  onClick: () => void
}) {
  const ref = useReturnFocusOnUnmount<HTMLButtonElement>()

  return (
    <SidebarRow
      ref={ref}
      as="button"
      className={className}
      data-testid={testId}
      icon={<AppIcon icon={ArrowDownToLineIcon} size="heading" aria-hidden />}
      iconTone={view.iconTone}
      label={view.label}
      subtitle={view.subtitle}
      subtitleTone={view.subtitleTone}
      dot={view.dotTone}
      dotPulse={view.dotPulse}
      dotLabel={view.dotLabel}
      muted={view.muted}
      collapsed={collapsed}
      title={view.title}
      dataAttributes={{
        'data-phase': view.phase,
        ...(view.staged ? { 'data-staged': 'true' } : {}),
      }}
      onClick={onClick}
    />
  )
}
