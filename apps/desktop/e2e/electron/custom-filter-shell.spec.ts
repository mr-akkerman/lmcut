import { test, expect, type Page } from '@playwright/test'
import { createRequire } from 'node:module'
import { launchApp } from './helpers/driver'
import { BUILTIN_FILTERS } from '../../src/shared/filters/builtin'
import { BUILTIN_PROGRAMS } from '../../src/shared/filters/builtin/generated'
import { filterParamDecls, filterStoredSpecs, packFilterUniforms } from '../../src/shared/filters/contract'

// The custom filter compiler's two outputs drawn by Pixi's real filter paths
// (ADR 0174: proving the GLSL shell against WebGL2's FilterSystem): the same
// sources compile once in the native core and draw over a solid sprite on
// WebGL2 and on WebGPU, reading params, uv, the frame context and the seeded
// hash identically. GPU-dependent, so local-only like the other effect gates.

const core = createRequire(import.meta.url)('@lmcut/core') as { compileFilter(source: string, paramsJson: string): Promise<string> }

interface Compiled { wgsl: string; glsl: string }
interface Probe { backend: string; width: number; height: number; pixels: number[]; glError: number | null }

async function compile(source: string, params: Array<{ key: string; kind: string }> = []): Promise<Compiled> {
  const r = JSON.parse(await core.compileFilter(source, JSON.stringify(params))) as { ok: boolean; wgsl: string; glsl: string; errors: unknown[] }
  if (!r.ok) throw new Error(`did not compile: ${JSON.stringify(r.errors)}`)
  return { wgsl: r.wgsl, glsl: r.glsl }
}

/** The 104-float block: 24 slots, then frame0 (time, frame, seed) and frame1 (resolution). */
function block(slots: number[][], ctx: { time: number; frame: number; seed: number; w: number; h: number }): number[] {
  const out = new Array<number>(104).fill(0)
  slots.forEach((s, i) => s.forEach((v, c) => { out[i * 4 + c] = v }))
  out.splice(96, 6, ctx.time, ctx.frame, ctx.seed, 0, ctx.w, ctx.h)
  return out
}

async function probe(page: Page, compiled: Compiled, preference: 'webgl' | 'webgpu', uniforms: number[], size = 8, opts: { bare?: boolean; alpha?: number } = {}): Promise<Probe> {
  return (await page.evaluate(
    (a) => (window as any).__lmcutTest.probeCustomFilter(a),
    { compiled, preference, uniforms, color: 0x808080, size, ...opts },
  )) as Probe
}

const at = (p: Probe, x: number, y: number) => p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)
const CTX = { time: 2.25, frame: 51, seed: 1234, w: 2048, h: 1024 }

test('a compiled custom filter draws the same on WebGL2 and WebGPU', async () => {
  test.skip(!!process.env.CI, 'GPU-dependent: local-only')
  const { app, page } = await launchApp()
  try {
    await page.waitForFunction(() => typeof (window as any).__lmcutTest?.probeCustomFilter === 'function', null, { timeout: 30_000 })

    const tint = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f {\n  return vec4f(mix(color.rgb, p.tint, p.amount), color.a);\n}\n', [{ key: 'amount', kind: 'number' }, { key: 'tint', kind: 'color3' }])
    const uv = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(uv.x, uv.y, 0.0, 1.0); }\n')
    const ctx = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(fract(ctx.time_s), ctx.frame / 255.0, ctx.resolution.x / 16.0, 1.0); }\n')
    const identity = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f { return color; }\n')
    // Reads far outside the frame: src clamps them to its edge, never into
    // the pooled texture's spare area.
    const outside = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f { return src(uv * 3.0 - vec2f(1.0)); }\n')
    const noise = await compile('fn shade(color: vec4f, uv: vec2f) -> vec4f { return vec4f(vec3f(hash(vec3f(floor(uv * 4.0), ctx.frame))), 1.0); }\n')

    const results: Record<string, Record<string, Probe>> = {}
    for (const backend of ['webgl', 'webgpu'] as const) {
      const r: Record<string, Probe> = {}
      r.bare = await probe(page, tint, backend, block([], CTX), 8, { bare: true })
      r.tint = await probe(page, tint, backend, block([[1], [1, 0.5, 0]], CTX))
      if (r.tint.backend !== backend) {
        test.info().annotations.push({ type: 'skip-backend', description: `${backend} unavailable (got ${r.tint.backend})` })
        continue
      }
      r.half = await probe(page, tint, backend, block([[0.5], [1, 1, 1]], CTX))
      // 13 px: the filter texture comes from a power-of-two pool, so the
      // wrapper's frame scale and clamp are not 1 and the texture edge.
      r.uv = await probe(page, uv, backend, block([], CTX), 13)
      r.outside = await probe(page, outside, backend, block([], CTX), 13)
      r.translucent = await probe(page, identity, backend, block([], CTX), 13, { alpha: 0.5 })
      r.bareTranslucent = await probe(page, identity, backend, block([], CTX), 13, { alpha: 0.5, bare: true })
      r.ctx = await probe(page, ctx, backend, block([], CTX))
      r.noise = await probe(page, noise, backend, block([], CTX), 16)
      r.reseeded = await probe(page, noise, backend, block([], { ...CTX, seed: 99 }), 16)
      results[backend] = r

      for (const [k, v] of Object.entries(r)) expect(v.glError ?? 0, `${backend} ${k} GL error`).toBe(0)
      console.log(`CUSTOM_FILTER ${backend} tint`, at(r.tint, 4, 4), 'half', at(r.half, 4, 4), 'ctx', at(r.ctx, 4, 4), 'translucent', at(r.translucent, 6, 6))
      expectNear(at(r.bare, 4, 4), [128, 128, 128, 255])
      // Params from their slots: amount 1 replaces grey with the tint.
      expectNear(at(r.tint, 4, 4), [255, 128, 0, 255])
      // Half-way to white from the 0x80 grey the shade reads through src.
      expectNear(at(r.half, 4, 4), [192, 192, 192, 255])
      // Frame context: fract(2.25), frame 51 from the block; the resolution is
      // the filter's own input frame (8 px wide), written by the filter: 8 / 16.
      expectNear(at(r.ctx, 4, 4), [64, 51, 128, 255])
      // uv spans the frame: red grows left to right, green top to bottom.
      expect(at(r.uv, 12, 6)[0]).toBeGreaterThan(at(r.uv, 0, 6)[0] + 200)
      expect(at(r.uv, 6, 12)[1]).toBeGreaterThan(at(r.uv, 6, 0)[1] + 200)
      for (let i = 0; i < r.outside.pixels.length; i += 4) expectNear(r.outside.pixels.slice(i, i + 4), [128, 128, 128, 255])
      // Straight colour in and out: a half-transparent layer through an
      // identity shade reads back as it does with no filter at all.
      const t = at(r.translucent, 6, 6)
      expect(Math.abs(t[3]! - 128), JSON.stringify(t)).toBeLessThanOrEqual(3)
      expectNear(t, at(r.bareTranslucent, 6, 6))
      // The hash varies across cells and with the seed.
      expect(new Set(r.noise.pixels.filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(4)
      expect(r.reseeded.pixels).not.toEqual(r.noise.pixels)
    }
    expect(results.webgl, 'WebGL2 is the export backend and must run').toBeDefined()
    if (results.webgl && results.webgpu) {
      // The integer hash is exact, so the two backends agree to the byte;
      // the rest to rounding.
      expect(results.webgpu.noise.pixels).toEqual(results.webgl.noise.pixels)
      // (Translucent read-backs are compared per backend above: Pixi's
      // extract returns premultiplied pixels on WebGL2 and straight on WebGPU.)
      for (const k of ['tint', 'half', 'ctx', 'uv', 'outside']) {
        results.webgpu[k]!.pixels.forEach((v, i) => expect(Math.abs(v - results.webgl![k]!.pixels[i]!), `${k}[${i}]`).toBeLessThanOrEqual(2))
      }
    }
  } finally {
    await app.close()
  }
})

// One test per built-in kind: each mounts a renderer per probe on two
// backends, and run as one test the eleven kinds outgrew any timeout once the
// machine was busy with the rest of the suite.
for (const [kind, def] of Object.entries(BUILTIN_FILTERS)) {
  test(`built-in shader filter ${kind} draws on WebGL2 and WebGPU, and amount 0 passes the frame through`, async () => {
    test.skip(!!process.env.CI, 'GPU-dependent: local-only')
    test.setTimeout(90_000)
    const { app, page } = await launchApp()
    try {
      await page.waitForFunction(() => typeof (window as any).__lmcutTest?.probeCustomFilter === 'function', null, { timeout: 30_000 })
      const compiled = BUILTIN_PROGRAMS[def.source]!
      const specs = filterStoredSpecs(def.params)
      const pack = (amount: number, t: number, top = false) => [...packFilterUniforms(filterParamDecls(def.params), (k) => (k === 'amount' ? amount : top ? specs[k]!.range[1] : specs[k]!.default), { time_s: t, frame: Math.round(t * 30), seed: 777, width: 0, height: 0 })]
      const firstLook: Partial<Record<'webgl' | 'webgpu', Probe>> = {}
      for (const backend of ['webgl', 'webgpu'] as const) {
        const off = await probe(page, compiled, backend, pack(0, 1.5), 32)
        if (off.backend !== backend) continue
        firstLook[backend] = await probe(page, compiled, backend, pack(100, 0.5), 32)
        expect(off.glError ?? 0, `${kind} ${backend} GL error`).toBe(0)
        for (let i = 0; i < off.pixels.length; i += 4) expectNear(off.pixels.slice(i, i + 4), [128, 128, 128, 255])
        // Some looks (a glitch burst) come and go: the look shows within a
        // few seconds of the clip, on a flat grey frame, at its defaults or
        // with every param at its top (flat mid-grey is a comic's own level).
        let changed = false
        for (let t = 0.5; t < 8 && !changed; t += 0.5) {
          const on = await probe(page, compiled, backend, pack(100, t, t >= 4), 32)
          expect(on.glError ?? 0, `${kind} ${backend} GL error`).toBe(0)
          changed = on.pixels.some((v, i) => i % 4 !== 3 && Math.abs(v - 128) > 6)
        }
        expect(changed, `${kind} ${backend}: the look changes a grey frame`).toBe(true)
      }
      expect(firstLook.webgl, `${kind}: WebGL2 is the export backend and must run`).toBeDefined()
      if (firstLook.webgl && firstLook.webgpu) {
        // Preview (WebGPU) and export (WebGL2) draw the same look: on average
        // within rounding, whatever a float noise lattice does per pixel.
        const a = firstLook.webgl.pixels, b = firstLook.webgpu.pixels
        const mean = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length
        expect(mean, `${kind}: WebGPU and WebGL2 differ`).toBeLessThanOrEqual(2)
      }
    } finally {
      await app.close()
    }
  })
}

function expectNear(actual: number[], expected: number[], tol = 3): void {
  expected.forEach((v, i) => expect(Math.abs(actual[i]! - v), `${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`).toBeLessThanOrEqual(tol))
}
