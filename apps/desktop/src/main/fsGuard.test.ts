import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { addPoolMediaFiles, assertLocalMediaFile, emptyPoolMediaFiles, isInside, isAllowed, isNetworkPath, poolServes, samePath, type PoolMediaPaths } from './fsGuard'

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

describe('poolServes', () => {
  const SRC = path.resolve('/media/shoot/a.mov')
  const PROXY = path.resolve('/old-cache/a-proxy.mp4')
  const CONFORM = path.resolve('/old-cache/audio/a.vconf')
  const item = (over: Partial<PoolMediaPaths> = {}): PoolMediaPaths => ({
    path_abs: SRC, conform_path: CONFORM,
    decode_route: { route: 'proxied', quick_proxy: null, full_proxy: PROXY, format_version: 1 }, ...over,
  })

  it('serves a pool source, its conform and its proxy wherever they live', () => {
    const pool = addPoolMediaFiles(emptyPoolMediaFiles(), { a: item() })
    expect(poolServes(SRC, pool)).toBe(true)
    expect(poolServes(PROXY, pool)).toBe(true)
    expect(poolServes(CONFORM, pool)).toBe(true)
  })

  it('refuses a file beside a pool source, and any path outside the pool', () => {
    const pool = addPoolMediaFiles(emptyPoolMediaFiles(), { a: item() })
    // A pool file admits itself, not its folder.
    expect(poolServes(path.join(path.dirname(SRC), 'other.mov'), pool)).toBe(false)
    expect(poolServes(path.resolve('/etc/passwd'), pool)).toBe(false)
  })

  it('serves a retime stem beside a conform, and nothing else in that folder', () => {
    const pool = addPoolMediaFiles(emptyPoolMediaFiles(), { a: item() })
    expect(poolServes(path.join(path.dirname(CONFORM), 'retime-ab12-c-dialog.vconf'), pool)).toBe(true)
    expect(poolServes(path.join(path.dirname(CONFORM), 'notes.txt'), pool)).toBe(false)
    expect(poolServes(path.resolve('/elsewhere/retime-ab12-c-dialog.vconf'), pool)).toBe(false)
  })

  it('keeps a path served after the item moves, so an open reader is not cut off', () => {
    const pool = addPoolMediaFiles(emptyPoolMediaFiles(), { a: item() })
    const moved = path.resolve('/projects/p/Media/a.mov')
    addPoolMediaFiles(pool, { a: item({ path_abs: moved }) })
    expect(poolServes(SRC, pool)).toBe(true)
    expect(poolServes(moved, pool)).toBe(true)
  })

  it('skips relative, missing and malformed entries', () => {
    const pool = addPoolMediaFiles(emptyPoolMediaFiles(), {
      a: item({ conform_path: 'rel/x.vconf', decode_route: { route: 'bypass' } }),
      b: item({ path_abs: 'rel.mov', conform_path: null, decode_route: null }),
    })
    expect([...pool.files]).toEqual([path.resolve(SRC)])
    expect(pool.conformDirs.size).toBe(0)
  })
})

describe('isNetworkPath', () => {
  it('names a share in any spelling, and no local path', () => {
    expect(isNetworkPath('\\\\host\\share\\f.mov')).toBe(true)
    expect(isNetworkPath('//host/share/f.mov')).toBe(true)
    expect(isNetworkPath('\\\\?\\UNC\\host\\share')).toBe(true)
    expect(isNetworkPath('/Users/u/f.mov')).toBe(false)
    expect(isNetworkPath('C:\\u\\f.mov')).toBe(false)
  })
})

describe('samePath', () => {
  it('compares resolved paths', () => {
    expect(samePath(path.resolve('/a/b/../c.mp4'), path.resolve('/a/c.mp4'))).toBe(true)
    expect(samePath(path.resolve('/a/c.mp4'), path.resolve('/a/d.mp4'))).toBe(false)
  })
})
