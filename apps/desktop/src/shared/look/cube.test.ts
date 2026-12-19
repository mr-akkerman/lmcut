import { describe, expect, it } from 'vitest'
import { applyCube, cubeAtlas, cubeTexels, lutSwatch, parseCube, writeCube, CUBE_MAX_BYTES } from './cube'

const identity = (size: number) => writeCube(size, (r, g, b) => [r, g, b], 'Identity')

describe('parseCube', () => {
  it('reads a 3D table with its title, red fastest', () => {
    const r = parseCube(identity(3))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.lut).toMatchObject({ dims: 3, size: 3, title: 'Identity', domain_min: [0, 0, 0], domain_max: [1, 1, 1] })
    // Entry (r=1, g=0, b=0) is the second row.
    expect([...r.lut.data.slice(3, 6)]).toEqual([0.5, 0, 0])
  })

  it('reads a 1D table, comments, CRLF and a domain', () => {
    const text = '# made by hand\r\nTITLE "ramp"\r\nLUT_1D_SIZE 2\r\nDOMAIN_MIN 0 0 0\r\nDOMAIN_MAX 2 2 2\r\n0 0 0\r\n1 1 1 # top\r\n'
    const r = parseCube(text)
    expect(r.ok && r.lut).toMatchObject({ dims: 1, size: 2, domain_max: [2, 2, 2] })
    if (r.ok) expect(applyCube(r.lut, [1, 1, 1])).toEqual([0.5, 0.5, 0.5])
  })

  it('takes the Resolve input-range keyword as the domain', () => {
    const r = parseCube('LUT_3D_INPUT_RANGE 0 2\nLUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8))
    expect(r.ok && r.lut.domain_max).toEqual([2, 2, 2])
  })

  it.each([
    ['LUT_3D_SIZE 66\n', /2 to 65/],
    ['LUT_1D_SIZE 4097\n', /2 to 4096/],
    ['LUT_3D_SIZE 1\n', /2 to 65/],
    ['LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(7), /7 table rows, 8 declared/],
    ['LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(9), /more rows/],
    ['LUT_3D_SIZE 2\n0 0 NaN\n', /not a finite number/],
    ['LUT_3D_SIZE 2\n0 0\n', /three numbers/],
    ['0 0 0\n', /before LUT_3D_SIZE/],
    ['LUT_3D_SIZE 2\nLUT_1D_SIZE 2\n', /second table size/],
    ['LUT_3D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 1 1 1\n' + '0 0 0\n'.repeat(8), /must exceed/],
    ['FOO 1\n', /unknown keyword FOO/],
    ['TITLE "x"\n', /no LUT_3D_SIZE/],
    ['LUT_3D_SIZE 2\n0 0 0\nTITLE "late"\n', /keyword after the table rows/],
  ])('refuses %j', (text, why) => {
    const r = parseCube(text)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(why)
  })

  it('refuses a file past the size bound without parsing it', () => {
    const r = parseCube('#'.repeat(CUBE_MAX_BYTES + 1))
    expect(r.ok).toBe(false)
  })

  it('parses the largest table it allows', () => {
    const r = parseCube(identity(65))
    expect(r.ok && r.lut.data.length).toBe(65 ** 3 * 3)
  })
})

describe('applyCube', () => {
  it('is the identity for an identity table, between entries too', () => {
    const r = parseCube(identity(5))
    if (!r.ok) throw new Error(r.message)
    for (const rgb of [[0, 0, 0], [1, 1, 1], [0.3, 0.6, 0.9], [0.125, 0.5, 0.875]] as const) {
      applyCube(r.lut, rgb).forEach((v, c) => expect(v).toBeCloseTo(rgb[c]!, 6))
    }
  })

  it('clamps input outside the domain', () => {
    const r = parseCube(writeCube(2, (r, g, b) => [1 - r, g, b]))
    if (!r.ok) throw new Error(r.message)
    expect(applyCube(r.lut, [2, -1, 0.5])).toEqual([0, 0, 0.5])
  })
})

describe('cubeTexels', () => {
  it('lays 65³ out as 9 × 8 tiles, within every backend limit', () => {
    expect(cubeAtlas(65)).toEqual({ cols: 9, rows: 8, width: 585, height: 520 })
  })

  it('puts entry (r, g, b) at tile b, column r, row g', () => {
    const r = parseCube(writeCube(3, (r, g, b) => [r, g, b]))
    if (!r.ok) throw new Error(r.message)
    const t = cubeTexels(r.lut)
    expect([t.width, t.height]).toEqual([6, 6])
    // b = 2 is the first tile of the second row (cols = 2): origin (0, 3).
    const at = (x: number, y: number) => [...t.rgba.slice((y * t.width + x) * 4, (y * t.width + x) * 4 + 4)]
    expect(at(0 + 1, 3 + 2)).toEqual([0.5, 1, 1, 1])
    expect(at(3, 3)).toEqual([0, 0, 0, 0])
  })

  it('lays a 1D table out as one row', () => {
    const r = parseCube('LUT_1D_SIZE 3\n0 0 0\n0.5 0.5 0.5\n1 1 1\n')
    if (!r.ok) throw new Error(r.message)
    const t = cubeTexels(r.lut)
    expect([t.width, t.height]).toEqual([3, 1])
    expect([...t.rgba.slice(4, 8)]).toEqual([0.5, 0.5, 0.5, 1])
  })
})

describe('lutSwatch', () => {
  it('shows the table: an inverting LUT inverts the identity swatch', () => {
    const id = parseCube(identity(9)), inv = parseCube(writeCube(9, (r, g, b) => [1 - r, 1 - g, 1 - b]))
    if (!id.ok || !inv.ok) throw new Error('parse')
    const a = lutSwatch(id.lut, 16, 8), b = lutSwatch(inv.lut, 16, 8)
    expect(a.length).toBe(16 * 8 * 4)
    for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) expect(Math.abs(a[i + c]! + b[i + c]! - 255)).toBeLessThanOrEqual(2)
  })
})

describe('parseCube bounds the GPU holds', () => {
  it('refuses a table value past the half-float range and a domain a 32-bit float cannot span', () => {
    expect(parseCube('LUT_1D_SIZE 2\n0 0 0\n70000 1 1\n')).toMatchObject({ ok: false, message: expect.stringMatching(/line 3: 70000 is past ±65504/) })
    expect(parseCube('LUT_1D_SIZE 2\nDOMAIN_MIN -1e39 0 0\n0 0 0\n1 1 1\n')).toMatchObject({ ok: false, message: expect.stringMatching(/32-bit/) })
    expect(parseCube('LUT_1D_SIZE 2\nDOMAIN_MIN -3e38 0 0\nDOMAIN_MAX 3e38 1 1\n0 0 0\n1 1 1\n')).toMatchObject({ ok: false, message: expect.stringMatching(/32-bit/) })
    expect(parseCube('LUT_1D_SIZE 2\n0 0 0\n65504 1 1\n').ok).toBe(true)
  })

  it('counts lines across CRLF and CR endings, and reads a long TITLE whole', () => {
    expect(parseCube('TITLE "a b c d e f g"\r\nLUT_1D_SIZE 2\r0 0 0\r\nx 1 1\n')).toMatchObject({ ok: false, message: expect.stringMatching(/^line 4: a keyword after the table rows/) })
    const r = parseCube('TITLE ' + 'w '.repeat(500) + '\nLUT_1D_SIZE 2\n0 0 0\n1 1 1\n')
    expect(r.ok && r.lut.title?.length).toBe(200)
  })
})
