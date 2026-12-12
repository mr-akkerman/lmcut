// @vitest-environment jsdom
// Right-click on Screening's lane strip: inside the dragged range it offers a
// brief for the range; elsewhere it seeks to the press and offers a brief at
// that frame. Each row requests focus on Directing's inline brief bar on that
// anchor without opening Editing's popover.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../i18n'
import { shellDocumentDefaults } from '../../shared/shell'

const mocks = vi.hoisted(() => ({ seekToClamped: vi.fn() }))
vi.mock('../agent/reviewStore', async (importActual) => ({
  ...await importActual<typeof import('../agent/reviewStore')>(),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../state/navigation', () => ({ seekToClamped: mocks.seekToClamped }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningLanes } from './ScreeningLanes'
import { useShell } from './shellStore'
import { closeBriefComposer, useBriefComposer } from '../state/briefComposerStore'
import { useProjectStore } from '../state/projectStore'
import { useScreeningRange } from '../state/screeningRangeStore'
import { ROOT_ID, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 0 })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 1000, height: 100, right: 1000, bottom: 100, x: 0, y: 0 } as DOMRect,
  )
  mocks.seekToClamped.mockReset()
  useShell.setState({ doc: { ...shellDocumentDefaults(), mode: 'screening' }, screeningTab: 'briefs' })
  useScreeningRange.setState({ range: null })
  useProjectStore.getState().apply(summaryFixture({ root: { fps_num: 25, fps_den: 1, duration_us: 10 * S } }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  act(() => closeBriefComposer())
  useShell.setState({ doc: shellDocumentDefaults(), screeningTab: 'activity' })
  useScreeningRange.setState({ range: null })
  useProjectStore.getState().apply(null)
})

describe('ScreeningLanes — context menu', () => {
  it('leaves the range alone on a Ctrl+click, which is the secondary click on macOS', () => {
    const range = { composition_id: ROOT_ID, t_us: 2 * S, end_t_us: 6 * S }
    useScreeningRange.setState({ range })
    render(<ScreeningLanes />)
    const body = screen.getByTestId('screening-lane-body')
    fireEvent.pointerDown(body, { button: 0, ctrlKey: true, clientX: 400, pointerId: 1 })
    fireEvent.pointerUp(body, { button: 0, ctrlKey: true, clientX: 400, pointerId: 1 })
    expect(useScreeningRange.getState().range).toEqual(range)
    expect(mocks.seekToClamped).not.toHaveBeenCalled()
  })

  it('offers a brief for the range when the press is inside it', async () => {
    const before = useBriefComposer.getState().focusRequest
    useScreeningRange.setState({ range: { composition_id: ROOT_ID, t_us: 2 * S, end_t_us: 6 * S } })
    render(<ScreeningLanes />)
    fireEvent.contextMenu(screen.getByTestId('screening-lane-body'), { clientX: 400, clientY: 50 })
    const row = await screen.findByRole('menuitem', { name: /New brief for this range/ })
    expect(mocks.seekToClamped).not.toHaveBeenCalled()
    fireEvent.click(row)
    await waitFor(() =>
      expect(useBriefComposer.getState()).toMatchObject({ open: false, anchor: 'range', focusRequest: before + 1 }),
    )
  })

  it('seeks to the press and offers a brief at that frame outside a range', async () => {
    const before = useBriefComposer.getState().focusRequest
    render(<ScreeningLanes />)
    fireEvent.contextMenu(screen.getByTestId('screening-lane-body'), { clientX: 800, clientY: 50 })
    expect(mocks.seekToClamped).toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('menuitem', { name: /New brief at this frame/ }))
    await waitFor(() =>
      expect(useBriefComposer.getState()).toMatchObject({ open: false, anchor: 'frame', focusRequest: before + 1 }),
    )
  })
})
