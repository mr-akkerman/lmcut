// The font library's license gate at pack time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkFontLicenses } from './after-pack-licensing.mjs'

function tree(packaged) {
  const root = mkdtempSync(join(tmpdir(), 'font-licenses-'))
  const source = join(root, 'source'), resources = join(root, 'resources')
  mkdirSync(source, { recursive: true })
  mkdirSync(join(resources, 'fonts', 'licenses'), { recursive: true })
  for (const f of ['A-OFL.txt', 'B-OFL.txt']) writeFileSync(join(source, f), 'license')
  for (const f of packaged) writeFileSync(join(resources, 'fonts', 'licenses', f), 'license')
  return { root, source, resources }
}

test('passes when every source license reached the package', () => {
  const t = tree(['A-OFL.txt', 'B-OFL.txt'])
  try { assert.doesNotThrow(() => checkFontLicenses(t.resources, t.source)) } finally { rmSync(t.root, { recursive: true }) }
})

test('refuses a package missing any license, naming it', () => {
  const t = tree(['A-OFL.txt'])
  try { assert.throws(() => checkFontLicenses(t.resources, t.source), /B-OFL\.txt/) } finally { rmSync(t.root, { recursive: true }) }
})

test('the real source tree has licenses to check', () => {
  const t = tree([])
  try { assert.throws(() => checkFontLicenses(t.resources), /OFL\.txt/) } finally { rmSync(t.root, { recursive: true }) }
})
