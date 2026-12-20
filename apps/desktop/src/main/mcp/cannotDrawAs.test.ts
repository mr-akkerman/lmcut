// A RendererCannotDraw refusal is worded for render_frames by the renderer;
// every other frame-drawing tool answers it in its own name.
import { describe, expect, it } from 'vitest'
import { cannotDrawAs } from './exportTools'
import { cannotDrawMessage, RENDER_WITHOUT_EFFECTS, RENDERER_NEEDS, type RendererCannotDraw } from '../../renderer/render/rendererCapability'

// The refusal exactly as the renderer words it, so a change to its sentence
// cannot leave a tool offering a way out it does not take.
const fault: RendererCannotDraw & { t_us: number[] } = { error: 'RendererCannotDraw', renderer: 'canvas', missing: ['effects'], layer_ids: ['L1'], needs: RENDERER_NEEDS, t_us: [0] }
const refusal = {
  code: 'renderer_cannot_draw',
  message: cannotDrawMessage(fault, 'render_frames'),
  data: { ...fault, options: [RENDER_WITHOUT_EFFECTS] } as Record<string, unknown>,
}

describe('cannotDrawAs', () => {
  it('leaves render_frames and other refusals as they are', () => {
    expect(cannotDrawAs(refusal, 'render_frames')).toBe(refusal)
    const busy = { code: 'export_busy', message: 'render_frames refused: busy' }
    expect(cannotDrawAs(busy, 'analyze_look')).toBe(busy)
  })

  it('names analyze_look, whose without stays the way out', () => {
    const r = cannotDrawAs(refusal, 'analyze_look')
    expect(r.message.startsWith('analyze_look refused:')).toBe(true)
    expect(r.message).toContain('without: ["effects"]')
    expect((r.data as { options: Array<{ tool: string }> }).options[0]!.tool).toBe('analyze_look')
  })

  it('drops the without way out for a tool that does not take it', () => {
    const r = cannotDrawAs(refusal, 'preview_filter')
    expect(r.message.startsWith('preview_filter refused:')).toBe(true)
    expect(r.message).not.toContain('without:')
    expect(r.data).not.toHaveProperty('options')
    expect(r.data).toMatchObject({ error: 'RendererCannotDraw', missing: ['effects'] })
  })
})
