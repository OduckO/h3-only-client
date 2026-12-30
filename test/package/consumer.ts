import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHttp3Client, isHttp3Supported, type Http3Request, type Http3Response } from 'h3-only-client'

const installed = new URL('./node_modules/h3-only-client/dist/index.js', import.meta.url)
assert.equal(fileURLToPath(import.meta.resolve('h3-only-client')), await realpath(installed))
assert.ok(isHttp3Supported())
const ca = await readFile(new URL('./ca.pem', import.meta.url))
const client = createHttp3Client({ ca, timeoutMs: 5_000 })
const connectTo = { address: '127.0.0.1', port: Number(process.argv[2]) }
try {
  const info = await client.request({ url: 'https://h3.test/meta', connectTo })
  const { alpn, sni, authority } = JSON.parse(info.body.toString())
  assert.deepEqual([alpn, sni, authority], ['h3', 'h3.test', 'h3.test'])
  const host = `127.0.0.1:${connectTo.port}`
  const direct = await client.request({ url: `https://${host}/meta` })
  assert.equal(direct.httpVersion, '3')
  assert.equal(JSON.parse(direct.body.toString()).authority, host)
  const body = Buffer.from([0, 1, 13, 128, 255])
  const request: Http3Request = { url: 'https://h3.test/echo', connectTo, body }
  const response: Http3Response = await client.request(request)
  const version: '3' = response.httpVersion
  assert.equal(version, '3')
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('x-method'), 'POST')
  assert.deepEqual(response.body, body)
  console.log(
    `${process.version} ABI ${process.versions.modules}: ${alpn}, ${response.status}, ${body.length} bytes`,
  )
} finally {
  client.close()
}
