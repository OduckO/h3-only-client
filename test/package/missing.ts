import assert from 'node:assert/strict'
import { createHttp3Client, isHttp3Supported } from 'h3-only-client'

assert.equal(isHttp3Supported(), false)
assert.throws(() => createHttp3Client(), new RegExp(`prebuilt unavailable for ${process.argv[2]}`))
