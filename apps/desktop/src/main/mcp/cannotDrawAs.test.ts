// A RendererCannotDraw refusal is worded for render_frames by the renderer;
// every other frame-drawing tool answers it in its own name.
import { describe, expect, it } from 'vitest'
import { cannotDrawAs } from './exportTools'

const refusal = {
  code: 'renderer_cannot_draw',
  message: 'render_frames refused: this host renders with the canvas fallback (no WebGL2), which cannot draw effects, and layer(s) L1 carry them at t_us 0. Nothing was drawn without them. To look anyway, pass without: ["effects"]: the frames render with effects skipped, and the answer lists them as omitted.',
  data: { error: 'RendererCannotDraw', missing: ['effects'], options: [{ action: 'render_without_effects', tool: 'render_frames', without: ['effects'] }] },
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
    expect(r.message).not.toContain('pass without')
    expect(r.data).toEqual({ error: 'RendererCannotDraw', missing: ['effects'] })
  })
})
