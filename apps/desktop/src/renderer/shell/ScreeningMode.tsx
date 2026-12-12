// Screening («Режиссура», UI word Directing; ADR 0169, ADR 0170): the player,
// the lane strip under it and the collapsible right panel with Briefs, Versions
// and Activity pill tabs (`RightPanel`). One fixed layout owned by this file;
// the App frame around it owns the floating sidebar, the header, the dialogs
// and the status bar.
//
// The player is THE player surface while Screening is up: the Editing preview
// is unmounted with Editing, so there is still one decode session. It shows
// the root and the brief marks (`PreviewSurface`'s `screening`), with the
// film's timecode under it (`ScreeningTimecode`); the lane strip is
// `ScreeningLanes`, the Briefs tab `BriefColumn`, the Versions tab
// `VersionsColumn`. With no agent connected, Briefs and Versions open on the
// way to connect one: a brief waits for an agent that is not there.
import { forwardRef, useLayoutEffect, useMemo, useRef, type ForwardedRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { PillTabItem } from '../components/PillTabs'
import { Button } from '../components/ui/button'
import { PreviewSurface, type PreviewSurfaceHandle } from '../preview/PreviewSurface'
import { AgentPanel } from '../agent/AgentPanel'
import { AgentConnectBanner } from '../agent/AgentConnectHint'
import { useAgentActivity } from '../agent/activityStore'
import { useUnreviewedCount } from '../agent/reviewStore'
import { BriefColumn } from './BriefColumn'
import { RightPanel } from './RightPanel'
import { ScreeningLanes } from './ScreeningLanes'
import { ScreeningReviewFooter } from './ScreeningReviewFooter'
import { ScreeningTimecode } from './ScreeningTimecode'
import { VersionsColumn } from './VersionsColumn'
import { SCREENING_ZONE_BOUNDS, SCREENING_ZONES } from './screeningLayoutModel'
import { SPLITTER_THICKNESS } from './editingLayoutModel'
import { Splitter, useRoom, useZone } from './ZoneSplitter'
import { bumpPreviewLayoutEpoch } from '../preview/layoutRectCache'
import { useUiScale } from '../settings/layoutTheme'
import {
  SCREENING_RIGHT_PANEL_ZONE,
  SCREENING_TABPANEL_ID,
  SCREENING_TABS,
  setRightPanelCollapsed,
  setScreeningTab,
  setShellMode,
  useRightPanelCollapsed,
  useShell,
  type ScreeningTab,
} from './shellStore'

interface ScreeningModeProps {
  hasContent: boolean
  /** The session's decodability verdict, as the Editing preview gets it: the
   *  one player must pick the same source for a clip in either mode. */
  previewDecodableOf?: (mediaId: string) => boolean
}

export const ScreeningMode = forwardRef(function ScreeningMode(
  { hasContent, previewDecodableOf }: ScreeningModeProps,
  previewRef: ForwardedRef<PreviewSurfaceHandle>,
) {
  const { t } = useTranslation()
  const tab = useShell(s => s.screeningTab)
  const agentTab = useAgentActivity(s => s.tab)
  const unreviewed = useUnreviewedCount()
  const columnCollapsed = useRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE)
  const scale = useUiScale()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const room = useRoom(rootRef, scale)
  // The splitter's own row is not room either zone can take.
  const lanes = useZone(SCREENING_ZONES.lanes, SCREENING_ZONE_BOUNDS.lanes, Math.max(0, room.height - SPLITTER_THICKNESS))
  const tabs = useMemo<readonly PillTabItem<ScreeningTab>[]>(
    () => SCREENING_TABS.map(id => ({ value: id, label: t(`shell.tab.${id}`) })),
    [t],
  )
  // The player's overlays read a cached canvas box; the strip resizing or the
  // right panel collapsing/expanding is a relayout no canvas observer catches
  // ahead of the next frame.
  useLayoutEffect(() => {
    bumpPreviewLayoutEpoch()
  }, [lanes.size, scale, columnCollapsed])
  return (
    <div
      ref={rootRef}
      className="screening-shell"
      data-shell-mode="screening"
      style={{ gridTemplateRows: `minmax(0, 1fr) auto ${lanes.size * scale}px` }}
    >
      <section className="screening-player" aria-label={t('shell.zone.player')}>
        <div id="video-surface" className="video-surface">
          <PreviewSurface
            ref={previewRef}
            hasContent={hasContent}
            screening
            empty={<NothingToWatch />}
            {...(previewDecodableOf ? { previewDecodableOf } : {})}
          />
        </div>
        {hasContent && <ScreeningTimecode />}
      </section>
      <div className="screening-lanes-splitter">
        <Splitter zone={lanes} axis="y" label={t('shell.zone.lanes_splitter')} />
      </div>
      <section className="screening-lanes" aria-label={t('shell.zone.lanes')}>
        <ScreeningLanes />
      </section>
      <RightPanel<ScreeningTab>
        className="screening-column"
        data-testid="screening-column"
        title={t('shell.tab.briefs')}
        ariaLabel={t('shell.zone.column')}
        tabs={tabs}
        activeTab={tab}
        onTabChange={setScreeningTab}
        tabsLabel={t('shell.zone.column')}
        tabsIdPrefix="screening"
        tabPanelId={SCREENING_TABPANEL_ID}
        bodyScrolls={false}
        bodyClassName="screening-tabpanel"
        footer={
          unreviewed > 0 ? (
            <ScreeningReviewFooter
              showStaleNotice={!(tab === 'activity' && agentTab === 'changes')}
            />
          ) : undefined
        }
        collapsed={columnCollapsed}
        onCollapsedChange={next => setRightPanelCollapsed(SCREENING_RIGHT_PANEL_ZONE, next)}
      >
        {/* After the panel's own Tab stop, so Tab still reaches the tabs
            first; the Activity tab says the same in the agent panel. */}
        {tab !== 'activity' && <AgentConnectBanner hintKey="shell.connect.hint" className="screening-connect" testId="screening-agent-connect" />}
        {tab === 'briefs' && <BriefColumn />}
        {tab === 'versions' && <VersionsColumn />}
        {tab === 'activity' && <AgentPanel showReviewActions={false} />}
      </RightPanel>
    </div>
  )
})

/** The player of a film with no clip: what Screening needs before it has
 *  anything to show, and the way to Editing, where clips are added. */
function NothingToWatch() {
  const { t } = useTranslation()
  return (
    <div className="screening-empty" role="status" data-testid="screening-empty">
      <p className="screening-empty-title">{t('shell.empty.title')}</p>
      <p className="screening-empty-hint">{t('shell.empty.hint')}</p>
      <Button size="sm" onClick={() => setShellMode('editing')}>
        {t('shell.empty.open_editing')}
      </Button>
    </div>
  )
}
