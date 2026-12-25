import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { assertLocalMediaFile, isInside, isAllowed, mediaReadAllowed, poolMediaFiles, samePath, type PoolMediaPaths } from './fsGuard'

// A host-valid absolute root (C:\app\data on Windows, /app/data on POSIX).
const ROOT = path.resolve('/app/data')

describe('isInside', () => {
  it('accepts the root itself', () => {
    expect(isInside(ROOT, ROOT)).toBe(true)
  })

  it('accepts a direct child file', () => {
    expect(isInside(ROOT, path.join(ROOT, 'file.txt'))).toBe(true)
  })

  it('accepts a deeply nested child', () => {
    expect(isInside(ROOT, path.join(ROOT, 'a', 'b', 'c.png'))).toBe(true)
  })

  it('accepts a literal name that merely starts with ".."', () => {
    // `..foo` is a real dir name, not a traversal segment.
    expect(isInside(ROOT, path.join(ROOT, '..foo'))).toBe(true)
  })

  it('rejects a sibling that shares a name prefix', () => {
    expect(isInside(ROOT, path.resolve('/app/dataother', 'x'))).toBe(false)
  })

  it('rejects an unrelated path', () => {
    expect(isInside(ROOT, path.resolve('/etc/passwd'))).toBe(false)
  })

  it('rejects a traversal that climbs out of the root', () => {
    expect(isInside(ROOT, path.join(ROOT, '..', 'escape'))).toBe(false)
    expect(isInside(ROOT, path.join(ROOT, 'sub', '..', '..', 'escape'))).toBe(false)
  })

  it('rejects the parent of the root', () => {
    expect(isInside(ROOT, path.dirname(ROOT))).toBe(false)
  })
})

describe('isInside — Windows case-insensitivity', () => {
  const win = process.platform === 'win32'
  it.runIf(win)('treats a differently-cased root as the same', () => {
    expect(isInside(ROOT, path.join(ROOT.toUpperCase(), 'f.txt'))).toBe(true)
  })
  it.runIf(win)('rejects a path on a different drive', () => {
    expect(isInside('C:\\app\\data', 'D:\\app\\data\\f.txt')).toBe(false)
  })
})

describe('isAllowed', () => {
  const TEMP = path.resolve('/tmp/weft')
  const USER = path.resolve('/home/u/userData')
  // The data root is user-relocatable and can live OUTSIDE userData; the backend
  // media cache + user Motifs now live under it, so it is an admitted root.
  const DATA = path.resolve('/mnt/media/lmcut-data')
  const roots = [TEMP, USER, DATA]

  it('accepts a path under any root', () => {
    expect(isAllowed(path.join(TEMP, 'export.mp4'), roots)).toBe(true)
    expect(isAllowed(path.join(USER, 'app_settings.json'), roots)).toBe(true)
  })

  it('accepts a path under the data root (backend cache + Motifs)', () => {
    // Backend cache lives at <dataRoot>/cache; user Motifs at <dataRoot>/motifs.
    expect(isAllowed(path.join(DATA, 'cache', 'x'), roots)).toBe(true)
    expect(isAllowed(path.join(DATA, 'motifs', 'm', 'index.html'), roots)).toBe(true)
  })

  it('rejects a path under no root', () => {
    expect(isAllowed(path.resolve('/etc/shadow'), roots)).toBe(false)
    // A sibling of the data root is NOT admitted — the data root admission does
    // not leak to adjacent paths.
    expect(isAllowed(path.join(path.dirname(DATA), 'other', 'x'), roots)).toBe(false)
  })

  it('rejects against an empty root list', () => {
    expect(isAllowed(path.join(TEMP, 'x'), [])).toBe(false)
  })
})

describe('assertLocalMediaFile', () => {
  const file = { isFile: () => true }
  const dir = { isFile: () => false }
  it('takes an absolute path to a regular file', () => {
    const p = process.platform === 'win32' ? 'C:\\u\\clip.mov' : '/home/u/clip.mov'
    expect(assertLocalMediaFile(p, () => file)).toBe(p)
  })
  it('refuses URLs, shares, relative paths, other file types and missing files', () => {
    for (const p of ['http://example.test/a.mp4', 'concat:a|b', 'clip.mov', '\\\\host\\share\\a.mov', '//host/share/a.mov', '', 42]) {
      expect(() => assertLocalMediaFile(p, () => file), String(p)).toThrow()
    }
    const abs = process.platform === 'win32' ? 'C:\\u\\fifo' : '/home/u/fifo'
    expect(() => assertLocalMediaFile(abs, () => dir)).toThrow(/not a regular file/)
    expect(() => assertLocalMediaFile(abs, () => { throw new Error('ENOENT') })).toThrow(/not found/)
  })
})

describe('mediaReadAllowed', () => {
  const DATA = path.resolve('/home/u/lmcut-data')
  const SRC = path.resolve('/media/shoot/a.mov')
  const PROXY = path.resolve('/old-cache/a-proxy.mp4')
  const THUMBS = path.resolve('/old-cache/thumbs/a')
  const item = (over: Partial<PoolMediaPaths> = {}): PoolMediaPaths => ({
    path_abs: SRC, conform_path: null, waveform_path: null, thumbnails_dir: THUMBS,
    decode_route: { route: 'proxied', quick_proxy: null, full_proxy: PROXY, format_version: 1 }, ...over,
  })
  const pool = poolMediaFiles({ a: item() })

  it('serves a pool source and its derivatives wherever they live', () => {
    expect(mediaReadAllowed(SRC, [DATA], pool)).toBe(true)
    expect(mediaReadAllowed(PROXY, [DATA], pool)).toBe(true)
    expect(mediaReadAllowed(path.join(THUMBS, 't0001.jpg'), [DATA], pool)).toBe(true)
    expect(mediaReadAllowed(path.join(DATA, 'cache', 'x.vconf'), [DATA], pool)).toBe(true)
  })

  it('refuses a file beside a pool source, and any path outside', () => {
    // A pool file admits itself, not its folder.
    expect(mediaReadAllowed(path.join(path.dirname(SRC), 'other.mov'), [DATA], pool)).toBe(false)
    expect(mediaReadAllowed(path.resolve('/etc/passwd'), [DATA], pool)).toBe(false)
    expect(mediaReadAllowed(path.join(path.dirname(SRC), '..', 'shoot', '..', 'x'), [DATA], pool)).toBe(false)
  })

  it('serves nothing from an empty pool but the roots', () => {
    const empty = poolMediaFiles({})
    expect(mediaReadAllowed(SRC, [DATA], empty)).toBe(false)
    expect(mediaReadAllowed(path.join(DATA, 'x'), [DATA], empty)).toBe(true)
  })

  it('ignores relative and missing derivative paths', () => {
    const p = poolMediaFiles({ a: item({ conform_path: 'rel/x.vconf', thumbnails_dir: null, decode_route: { route: 'bypass' } }) })
    expect([...p.files]).toEqual([path.resolve(SRC)])
    expect(p.dirs).toEqual([])
  })
})

describe('samePath', () => {
  it('compares resolved paths', () => {
    expect(samePath(path.resolve('/a/b/../c.mp4'), path.resolve('/a/c.mp4'))).toBe(true)
    expect(samePath(path.resolve('/a/c.mp4'), path.resolve('/a/d.mp4'))).toBe(false)
  })
})
