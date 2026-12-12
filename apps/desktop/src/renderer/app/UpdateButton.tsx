import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLineIcon } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { SidebarRow } from '@/components/SidebarRow'
import type { UpdateStatus } from '../../shared/updates'
import { useNoticedUpdate } from './updateStatus'
import { UpdateDialog } from './UpdateDialog'

function updateSubtitle(update: UpdateStatus, t: TFunction): string | undefined {
  if (!update.version) return undefined
  switch (update.phase) {
    case 'downloading':
      return t('updates.downloading', {
        version: update.version,
        percent: update.percent ?? 0,
      })
    case 'ready':
    case 'restarting':
      return t('updates.indicator_ready', { version: update.version })
    case 'error':
      return t('updates.indicator_error', { version: update.version })
    default:
      return t('updates.indicator_available', { version: update.version })
  }
}

export interface UpdateButtonProps {
  /** Icon-rail mode inside the floating sidebar footer. */
  collapsed?: boolean | undefined
}

/** Release notice row in the startup sidebar footer; development keeps the entry visible for UI work. */
export function UpdateButton({ collapsed = false }: UpdateButtonProps = {}) {
  const { t } = useTranslation()
  const update = useNoticedUpdate()
  const [open, setOpen] = useState(false)
  const available = !!update
  const showRow = available || import.meta.env.DEV
  if (!showRow && !open) return null
  const label = t(available ? 'updates.button' : 'help.check_updates')
  const subtitle = update ? updateSubtitle(update, t) : undefined
  const title = t(available ? 'updates.available' : 'help.check_updates')
  return <>
    {showRow && (
      <SidebarRow
        className="startup-update-toggle"
        data-testid="startup-sidebar-update"
        icon={<AppIcon icon={ArrowDownToLineIcon} size="heading" aria-hidden />}
        iconTone={available ? 'accent' : 'default'}
        label={label}
        subtitle={subtitle}
        dot={available ? 'accent' : undefined}
        dotLabel={available ? title : undefined}
        muted={!available}
        collapsed={collapsed}
        title={title}
        onClick={() => setOpen(true)}
      />
    )}
    {open && <UpdateDialog onClose={() => setOpen(false)} />}
  </>
}
