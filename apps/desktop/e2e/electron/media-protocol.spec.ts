import { test, expect } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launchApp, tmpDir } from './helpers/driver'

// A Windows CI run timed out without a call stack, then passed on retry.
// Keep the failing attempt's trace so launch, fetch and shutdown are separable.
const __dirname = path.dirname(fileURLToPath(import.meta.url))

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
    await test.step('refuse a file outside the app roots and the project', async () => {
      // The app's own package.json: on disk, but no project or root holds it.
      const outside = `lmcut-media://localhost/${encodeURIComponent(path.resolve(__dirname, '../../package.json'))}`
      const status = await page.evaluate(async (u) => (await fetch(u)).status, outside)
      expect(status).toBe(403)
    })
  } finally {
    await test.step('close Electron', () => app.close())
  }
})
