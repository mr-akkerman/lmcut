// docs/filter-authoring.md teaches by example: every ```wgsl block in it,
// with the ```json params block that follows it, has to be a filter the
// project accepts — inside the contract and compiling with the same
// compiler `create_filter` uses (filters plan 21.15).
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { filterParamDecls } from '../../shared/filters/contract'
import { parseFilterParams, parseFilterSource } from './filterDefinition'
import type { FilterCompilerNative } from './compileFilter'

const DOC = fileURLToPath(new URL('../../../../../docs/filter-authoring.md', import.meta.url))

/** Each wgsl block and the params of the json block right after it. */
function examples(text: string): Array<{ heading: string; source: string; params: Record<string, unknown> }> {
  const out: Array<{ heading: string; source: string; params: Record<string, unknown> }> = []
  const block = /^```(\w+)\n([\s\S]*?)^```$/gm
  const blocks: Array<{ lang: string; body: string; at: number }> = []
  for (let m = block.exec(text); m; m = block.exec(text)) blocks.push({ lang: m[1]!, body: m[2]!, at: m.index })
  blocks.forEach((b, i) => {
    if (b.lang !== 'wgsl') return
    // Its params are the json block right after it, in the same section.
    const next = blocks[i + 1]
    const paired = next?.lang === 'json' && !/^#/m.test(text.slice(b.at, next.at))
    const heading = [...text.slice(0, b.at).matchAll(/^#+ (.+)$/gm)].at(-1)?.[1] ?? '?'
    out.push({ heading, source: b.body, params: paired ? JSON.parse(next!.body) : {} })
  })
  return out
}

describe('docs/filter-authoring.md', () => {
  const all = examples(readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n'))

  it('has its recipes', () => {
    // Grain, row shift, aberration and curves are what the plan asks the
    // guide to teach; more may follow.
    expect(all.map((e) => e.heading)).toEqual(expect.arrayContaining(['Film grain', 'Row shift', 'Chromatic aberration', 'Curves in the shader']))
  })

  it('teaches only filters that compile', async () => {
    const native = createRequire(import.meta.url)('@lmcut/core') as FilterCompilerNative
    for (const e of all) {
      expect(() => parseFilterSource(e.source), e.heading).not.toThrow()
      const params = parseFilterParams(structuredClone(e.params))
      const r = JSON.parse(await native.compileFilter(e.source, JSON.stringify(filterParamDecls(params))))
      expect(r.errors ?? [], e.heading).toEqual([])
      expect(typeof r.wgsl === 'string' && typeof r.glsl === 'string', `${e.heading}: both programs`).toBe(true)
    }
  })
})
