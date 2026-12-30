import assert from 'node:assert/strict'
import { readdir, stat } from 'node:fs/promises'
import { targets } from '#internal/runtime'

const expected = targets.map(target => `${target}.node`)
const files = await readdir('prebuilds')
assert.deepEqual(files.filter(file => file.endsWith('.node')).sort(), expected.toSorted(), '预构建目标不匹配')
for (const file of expected) {
  const info = await stat(`prebuilds/${file}`)
  assert.ok(info.isFile() && info.size > 0, file)
}
