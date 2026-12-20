// The compiler door: one native compile per source and declarations, refusals
// cached but load failures not, the oldest entry leaving first; and the real
// addon compiling a filter and refusing a sandbox escape with its line.
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { compiledProjectFilter, createFilterCompiler, FILTER_CACHE_MAX, FILTER_COMPILE_SLOTS, type FilterCompilerNative } from './compileFilter'

const TINT = 'fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  return vec4f(mix(color.rgb, p.tint, p.amount), color.a);\n}\n'
const decls = [{ key: 'amount', kind: 'number' as const }, { key: 'tint', kind: 'color3' as const }]

function fake(answer: (src: string) => object) {
  const calls: string[] = []
  const native: FilterCompilerNative = { compileFilter: async (src) => { calls.push(src); return JSON.stringify(answer(src)) } }
  return { calls, compiler: createFilterCompiler(() => native) }
}

describe('createFilterCompiler', () => {
  it('runs at most its slots at once and queues the rest instead of answering busy', async () => {
    // Each native compile is held until the test releases it.
    let running = 0, peak = 0
    const held: Array<() => void> = []
    const native: FilterCompilerNative = { compileFilter: async () => {
      running++; peak = Math.max(peak, running)
      await new Promise<void>((r) => held.push(r))
      running--
      return JSON.stringify({ ok: true, wgsl: 'W', glsl: 'G' })
    } }
    const compiler = createFilterCompiler(() => native)
    const all = Promise.all(Array.from({ length: 10 }, (_, i) => compiler.compile(`fn f${i}() {}`, [])))
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    await settle()
    expect(running).toBe(FILTER_COMPILE_SLOTS)
    // Releasing one at a time never lets a fifth run beside four.
    while (held.length > 0) { held.shift()!(); await settle() }
    expect((await all).every((r) => r.ok)).toBe(true)
    expect(peak).toBe(FILTER_COMPILE_SLOTS)
  })

  it('asks again when another compiler holds the native slots', async () => {
    let busy = 2
    const { compiler } = fake(() => (busy-- > 0 ? { ok: false, retry: true, errors: [{ message: 'busy', line: 0, column: 0 }] } : { ok: true, wgsl: 'W', glsl: 'G' }))
    const r = await compiledProjectFilter({ filters: { a: { source_wgsl: TINT, params: {} } } }, 'a', compiler)
    expect(r).toMatchObject({ wgsl: 'W', glsl: 'G' })
  })

  it('compiles a source once and answers repeats from the cache', async () => {
    const { calls, compiler } = fake(() => ({ ok: true, wgsl: 'W', glsl: 'G', errors: [] }))
    const [a, b] = await Promise.all([compiler.compile(TINT, decls), compiler.compile(TINT, decls)])
    expect(a).toEqual(b)
    expect(a).toMatchObject({ ok: true, wgsl: 'W', glsl: 'G' })
    await compiler.compile(TINT, [decls[0]!])
    expect(calls.length).toBe(2)
  })

  it('caches a refusal of the source but not a busy compiler', async () => {
    let busy = true
    const { calls, compiler } = fake((src) => (src.includes('busy')
      ? { ok: false, retry: busy, errors: [{ message: busy ? 'too many filters are compiling; try again shortly' : 'x', line: 0, column: 0 }] }
      : { ok: false, errors: [{ message: 'bad', line: 2, column: 3 }] }))
    expect(await compiler.compile('bad', [])).toMatchObject({ ok: false, errors: [{ line: 2, column: 3 }] })
    await compiler.compile('bad', [])
    await compiler.compile('busy', [])
    busy = false
    expect(await compiler.compile('busy', [])).toMatchObject({ errors: [{ message: 'x' }] })
    expect(calls).toEqual(['bad', 'busy', 'busy'])
  })

  it('lets an evicted compile that fails leave a newer entry for its hash alone', async () => {
    let release: (v: string) => void = () => {}
    let first = true
    const native: FilterCompilerNative = {
      compileFilter: (src) => {
        if (src === 'slow' && first) { first = false; return new Promise((r) => { release = r }) }
        return Promise.resolve(JSON.stringify({ ok: true, wgsl: src, glsl: '', errors: [] }))
      },
    }
    const compiler = createFilterCompiler(() => native)
    const slow = compiler.compile('slow', [])
    for (let i = 0; i < FILTER_CACHE_MAX; i++) await compiler.compile(`s${i}`, [])
    const fresh = await compiler.compile('slow', [])
    release(JSON.stringify({ ok: false, retry: true, errors: [{ message: 'busy', line: 0, column: 0 }] }))
    expect(await slow).toMatchObject({ ok: false, retry: true })
    expect(await compiler.compile('slow', [])).toBe(fresh)
  })

  it('lets the oldest entry go past the cap', async () => {
    const { calls, compiler } = fake(() => ({ ok: true, wgsl: '', glsl: '', errors: [] }))
    for (let i = 0; i <= FILTER_CACHE_MAX; i++) await compiler.compile(`s${i}`, [])
    expect(compiler.size()).toBe(FILTER_CACHE_MAX)
    await compiler.compile(`s${FILTER_CACHE_MAX}`, [])
    await compiler.compile('s0', [])
    expect(calls.length).toBe(FILTER_CACHE_MAX + 2)
  })

  it('compiles through the real addon and refuses a read past src with its line', async () => {
    const native = createRequire(import.meta.url)('@lmcut/core') as FilterCompilerNative
    const compiler = createFilterCompiler(() => native)
    const ok = await compiler.compile(TINT, decls)
    expect(ok.ok).toBe(true)
    const bad = await compiler.compile('fn helper() -> f32 { return 1.0; }\nfn shade(color: vec4f, uv: vec2f) -> vec4f { return textureSampleLevel(uTexture, uSampler, uv, 0.0); }\n', [])
    expect(bad).toMatchObject({ ok: false, errors: [{ line: 2 }] })
  })
})
