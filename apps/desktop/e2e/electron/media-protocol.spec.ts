import { test, expect } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launchApp, tmpDir } from './helpers/driver'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// A Windows CI run timed out without a call stack, then passed on retry.
// Keep the failing attempt's trace so launch, fetch and shutdown are separable.
test.use({ trace: 'retain-on-failure' })

test('lmcut-media:// serves a local file with Range', async () => {
  // A 256-byte file of known content.
  const tmp = path.join(tmpDir('wc-proto-'), 'payload.bin')
  const buf = Buffer.alloc(256)
  for (let i = 0; i < 256; i++) buf[i] = i
  fs.writeFileSync(tmp, buf)

  const { app, page } = await test.step('launch Electron', () => launchApp())
  try {
    const url = `lmcut-media://localhost/${encodeURIComponent(tmp)}`
    await test.step('fetch and verify the requested byte range', async () => {
      const result = await page.evaluate(async (u) => {
        const res = await fetch(u, { headers: { Range: 'bytes=10-19' } })
        const ab = await res.arrayBuffer()
        return {
          status: res.status,
          contentRange: res.headers.get('Content-Range'),
          bytes: Array.from(new Uint8Array(ab)),
        }
      }, url)

      expect(result.status).toBe(206)
      expect(result.contentRange).toBe('bytes 10-19/256')
      expect(result.bytes).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19])
    })
    await test.step('refuse a file outside the app roots and the project, and a link to one', async () => {
      // The app's own package.json: on disk, but no project or root holds it.
      const target = path.resolve(__dirname, '../../package.json')
      const link = path.join(path.dirname(tmp), 'link.json')
      fs.symlinkSync(target, link)
      const statuses = await page.evaluate(async (urls) => Promise.all(urls.map(async (u) => (await fetch(u)).status)),
        [target, link].map((p) => `lmcut-media://localhost/${encodeURIComponent(p)}`))
      expect(statuses).toEqual([403, 403])
    })
    await test.step('answer a folder, an empty file and an empty range by what they are', async () => {
      const empty = path.join(path.dirname(tmp), 'empty.bin')
      fs.writeFileSync(empty, '')
      const url = (p: string) => `lmcut-media://localhost/${encodeURIComponent(p)}`
      const got = await page.evaluate(async ([folder, emptyFile, payload]) => {
        const folderRes = await fetch(folder)
        const emptyRes = await fetch(emptyFile)
        const noRange = await fetch(payload, { headers: { Range: 'bytes=-' } })
        return { folder: folderRes.status, empty: [emptyRes.status, (await emptyRes.arrayBuffer()).byteLength], noRange: noRange.status }
      }, [url(path.dirname(tmp)), url(empty), url(tmp)])
      expect(got).toEqual({ folder: 404, empty: [200, 0], noRange: 416 })
    })
  } finally {
    await test.step('close Electron', () => app.close())
  }
})
