// The `.cube` colour lookup table format (ADR 0175): parse with bounds, lay
// out for the GPU, write one back as text. Pure: main parses a pooled file
// before serving it; the renderer only ever receives a parsed table.

/** Largest 3D table edge (65³ entries). */
export const CUBE_MAX_3D = 65
/** Largest 1D table length. */
export const CUBE_MAX_1D = 4096
/** Largest `.cube` file, in bytes: checked before a file is read or written. */
export const CUBE_MAX_BYTES = 8 * 1024 * 1024
/** Largest table value: the GPU holds the table as half floats, and a value
 *  past their range would turn into infinity there and NaN in the frame. */
export const CUBE_MAX_VALUE = 65504

/** A parsed LUT. `data` holds `size³` (3D) or `size` (1D) RGB triples, red
 *  fastest, as the file lists them. Input is mapped from
 *  `[domain_min, domain_max]` to the table's 0..1 before lookup. */
export interface CubeLut {
  dims: 1 | 3
  size: number
  title: string | null
  domain_min: [number, number, number]
  domain_max: [number, number, number]
  data: Float32Array
}

/** What the pool records about a LUT at import (`MediaItem.metadata.lut`). */
export interface LutMeta { dims: 1 | 3; size: number; title: string | null }

export type CubeParse = { ok: true; lut: CubeLut } | { ok: false; message: string }

const fail = (line: number, why: string): CubeParse => ({ ok: false, message: line > 0 ? `line ${line}: ${why}` : why })

/** Parse `.cube` text (Adobe / Resolve form): `TITLE`, `LUT_3D_SIZE` or
 *  `LUT_1D_SIZE`, optional `DOMAIN_MIN` / `DOMAIN_MAX`, then the triples.
 *  Comments (`#`) and blank lines are skipped; keywords Resolve adds
 *  (`LUT_3D_INPUT_RANGE`, `LUT_1D_INPUT_RANGE`) set the domain. Anything else
 *  before the data is refused, as is a short or long table, a non-finite
 *  number, a table value past ±65504 (the half floats the GPU holds), a
 *  domain a 32-bit float cannot span, or a size past the bounds. Lines are
 *  walked in place and split into at most a few tokens, so no input within
 *  the size bound allocates more than the table. */
export function parseCube(text: string): CubeParse {
  if (text.length > CUBE_MAX_BYTES) return fail(0, `a .cube file is at most ${CUBE_MAX_BYTES / 1024 / 1024} MB`)
  let title: string | null = null
  let dims: 1 | 3 | null = null
  let size = 0
  let min: [number, number, number] = [0, 0, 0]
  let max: [number, number, number] = [1, 1, 1]
  let data: Float32Array | null = null
  let n = 0
  let lineNo = 0
  for (let at = 0; at <= text.length;) {
    let end = at
    while (end < text.length && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++
    const raw = text.slice(at, end)
    at = end + (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10 ? 2 : 1)
    lineNo++
    const hash = raw.indexOf('#')
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim()
    if (!line) continue
    const first = line.charCodeAt(0)
    const numeric = (first >= 48 && first <= 57) || first === 45 || first === 43 || first === 46
    if (numeric) {
      if (!data) return fail(lineNo, 'a table row before LUT_3D_SIZE or LUT_1D_SIZE')
      const parts = line.split(/\s+/, 4)
      if (parts.length !== 3) return fail(lineNo, 'a table row is three numbers')
      if (n >= data.length / 3) return fail(lineNo, `more rows than the declared ${dims === 3 ? `${size}³` : size}`)
      for (let c = 0; c < 3; c++) {
        const v = Number(parts[c])
        if (!Number.isFinite(v)) return fail(lineNo, `${parts[c]} is not a finite number`)
        if (Math.abs(v) > CUBE_MAX_VALUE) return fail(lineNo, `${parts[c]} is past ±${CUBE_MAX_VALUE}`)
        data[n * 3 + c] = v
      }
      n++
      continue
    }
    if (data && n > 0) return fail(lineNo, 'a keyword after the table rows')
    // TITLE is read whole from the line; every other keyword takes at most
    // three values, so the split stops at five tokens.
    const [key, ...rest] = line.split(/\s+/, 5)
    const keyword = key!.toUpperCase()
    if (keyword === 'TITLE') {
      const m = /^TITLE\s+"(.*)"\s*$/i.exec(line) ?? /^TITLE\s+(.*)$/i.exec(line)
      title = (m?.[1] ?? '').slice(0, 200) || null
    } else if (keyword === 'LUT_3D_SIZE' || keyword === 'LUT_1D_SIZE') {
      if (dims !== null) return fail(lineNo, 'a second table size')
      const s = Number(rest[0])
      const three = keyword === 'LUT_3D_SIZE'
      const cap = three ? CUBE_MAX_3D : CUBE_MAX_1D
      if (rest.length !== 1 || !Number.isInteger(s) || s < 2 || s > cap) return fail(lineNo, `${keyword} is an integer from 2 to ${cap}`)
      dims = three ? 3 : 1
      size = s
      data = new Float32Array((three ? s * s * s : s) * 3)
    } else if (keyword === 'DOMAIN_MIN' || keyword === 'DOMAIN_MAX') {
      const v = rest.map(Number)
      if (v.length !== 3 || !v.every(Number.isFinite)) return fail(lineNo, `${keyword} is three finite numbers`)
      if (keyword === 'DOMAIN_MIN') min = v as [number, number, number]
      else max = v as [number, number, number]
    } else if (keyword === 'LUT_3D_INPUT_RANGE' || keyword === 'LUT_1D_INPUT_RANGE') {
      const v = rest.map(Number)
      if (v.length !== 2 || !v.every(Number.isFinite)) return fail(lineNo, `${keyword} is two finite numbers`)
      min = [v[0]!, v[0]!, v[0]!]
      max = [v[1]!, v[1]!, v[1]!]
    } else {
      return fail(lineNo, `unknown keyword ${key}`)
    }
  }
  if (!data || dims === null) return fail(0, 'no LUT_3D_SIZE or LUT_1D_SIZE')
  if (n !== data.length / 3) return fail(0, `${n} table rows, ${data.length / 3} declared`)
  for (let c = 0; c < 3; c++) {
    // The shader holds the domain as 32-bit floats: both ends and the span
    // must stay finite there.
    const lo = Math.fround(min[c]!), hi = Math.fround(max[c]!)
    if (!(hi > lo) || !Number.isFinite(Math.fround(hi - lo)) || !Number.isFinite(lo) || !Number.isFinite(hi)) return fail(0, 'DOMAIN_MAX must exceed DOMAIN_MIN on every channel, within 32-bit float range')
  }
  return { ok: true, lut: { dims, size, title, domain_min: min, domain_max: max, data } }
}

/** The tile grid a 3D table is laid out in (ADR 0175): `size` tiles of
 *  `size²`, `cols` across. 65 → 9 × 8 tiles, a 585 × 520 texture. */
export function cubeAtlas(size: number): { cols: number; rows: number; width: number; height: number } {
  const cols = Math.ceil(Math.sqrt(size))
  const rows = Math.ceil(size / cols)
  return { cols, rows, width: cols * size, height: rows * size }
}

/** RGBA texels for the GPU: a 3D table as its tile atlas (blue picks the
 *  tile, red runs across a tile, green down it), a 1D one as a single row.
 *  Alpha is 1; unused atlas cells are 0. */
export function cubeTexels(lut: CubeLut): { width: number; height: number; rgba: Float32Array } {
  if (lut.dims === 1) {
    const rgba = new Float32Array(lut.size * 4)
    for (let i = 0; i < lut.size; i++) {
      rgba[i * 4] = lut.data[i * 3]!; rgba[i * 4 + 1] = lut.data[i * 3 + 1]!; rgba[i * 4 + 2] = lut.data[i * 3 + 2]!; rgba[i * 4 + 3] = 1
    }
    return { width: lut.size, height: 1, rgba }
  }
  const s = lut.size
  const { cols, width, height } = cubeAtlas(s)
  const rgba = new Float32Array(width * height * 4)
  for (let b = 0; b < s; b++) {
    const ox = (b % cols) * s, oy = Math.floor(b / cols) * s
    for (let g = 0; g < s; g++) for (let r = 0; r < s; r++) {
      const src = ((b * s + g) * s + r) * 3
      const dst = ((oy + g) * width + ox + r) * 4
      rgba[dst] = lut.data[src]!; rgba[dst + 1] = lut.data[src + 1]!; rgba[dst + 2] = lut.data[src + 2]!; rgba[dst + 3] = 1
    }
  }
  return { width, height, rgba }
}

/** Look `rgb` (display values) up in `lut` on the CPU, as the shader does:
 *  domain mapped to 0..1 and clamped, trilinear (3D) or linear per channel
 *  (1D). The reference the GPU path is tested against. */
export function applyCube(lut: CubeLut, rgb: readonly [number, number, number]): [number, number, number] {
  const s = lut.size
  const u = [0, 1, 2].map((c) => Math.min(1, Math.max(0, (rgb[c]! - lut.domain_min[c]!) / (lut.domain_max[c]! - lut.domain_min[c]!))) * (s - 1))
  if (lut.dims === 1) {
    return [0, 1, 2].map((c) => {
      const i0 = Math.floor(u[c]!), i1 = Math.min(s - 1, i0 + 1), f = u[c]! - i0
      return lut.data[i0 * 3 + c]! * (1 - f) + lut.data[i1 * 3 + c]! * f
    }) as [number, number, number]
  }
  const at = (r: number, g: number, b: number, c: number) => lut.data[((b * s + g) * s + r) * 3 + c]!
  const i0 = u.map(Math.floor), i1 = i0.map((v) => Math.min(s - 1, v + 1)), f = u.map((v, c) => v - i0[c]!)
  return [0, 1, 2].map((c) => {
    let acc = 0
    for (let k = 0; k < 8; k++) {
      const r = k & 1 ? i1[0]! : i0[0]!, g = k & 2 ? i1[1]! : i0[1]!, b = k & 4 ? i1[2]! : i0[2]!
      const w = (k & 1 ? f[0]! : 1 - f[0]!) * (k & 2 ? f[1]! : 1 - f[1]!) * (k & 4 ? f[2]! : 1 - f[2]!)
      acc += at(r, g, b, c) * w
    }
    return acc
  }) as [number, number, number]
}

/** `.cube` text for a 3D table of edge `size` whose entries `fn` gives, red
 *  fastest: how a computed transfer (`match_look`) or a test writes one. */
export function writeCube(size: number, fn: (r: number, g: number, b: number) => readonly [number, number, number], title?: string): string {
  const out: string[] = []
  if (title) out.push(`TITLE "${title.replace(/"/g, "'")}"`)
  out.push(`LUT_3D_SIZE ${size}`)
  const d = size - 1
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const v = fn(r / d, g / d, b / d)
    out.push(`${v[0].toFixed(6)} ${v[1].toFixed(6)} ${v[2].toFixed(6)}`)
  }
  return `${out.join('\n')}\n`
}

/** RGBA bytes of a `w` × `h` swatch graded through `lut`: hue across, from
 *  light to dark down, at moderate saturation, so a pool card shows what the
 *  table does to the whole colour range. */
export function lutSwatch(lut: CubeLut, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4))
  for (let y = 0; y < h; y++) {
    const l = 0.85 - (0.7 * y) / Math.max(1, h - 1)
    for (let x = 0; x < w; x++) {
      const hue = (x / Math.max(1, w - 1)) * 6
      const c = (1 - Math.abs(2 * l - 1)) * 0.65
      const k = c * (1 - Math.abs((hue % 2) - 1))
      const [r1, g1, b1] = hue < 1 ? [c, k, 0] : hue < 2 ? [k, c, 0] : hue < 3 ? [0, c, k] : hue < 4 ? [0, k, c] : hue < 5 ? [k, 0, c] : [c, 0, k]
      const m = l - c / 2
      const graded = applyCube(lut, [r1 + m, g1 + m, b1 + m])
      const i = (y * w + x) * 4
      out[i] = graded[0] * 255; out[i + 1] = graded[1] * 255; out[i + 2] = graded[2] * 255; out[i + 3] = 255
    }
  }
  return out
}
