import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHttp3Client, isHttp3Supported } from 'h3-only-client'

test('切换到不兼容的 Node 后，探测和创建都在原生加载前拒绝', () => {
  const incompatible = /No compatible HTTP\/3 prebuilt for Node .*OpenSSL/
  assert.equal(isHttp3Supported(), false)
  assert.throws(() => createHttp3Client(), incompatible)
})
