import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHttp3Client } from 'h3-only-client'
import { startLoopback } from './loopback.ts'

test('基址按 URL 规则解析，简写和对象请求复用同一条连接', async t => {
  const server = await startLoopback()
  t.after(() => server.close())
  const baseURL = new URL('https://h3.test/api/')
  const client = createHttp3Client({ baseURL, ca: server.ca, timeoutMs: 3_000 })
  t.after(() => client.close())
  baseURL.pathname = '/changed/'
  const connectTo = { address: '127.0.0.1', port: server.port }
  const first = await client.request('items?#local', { connectTo, headers: { priority: 'u=1' } })
  const facts = JSON.parse(first.body.toString())
  assert.deepEqual([facts.path, facts.priority, facts.sni], ['/api/items?', 'u=1', 'h3.test'])
  const second = await client.request({ url: '/meta', connectTo })
  const meta = JSON.parse(second.body.toString())
  assert.equal(meta.path, '/meta')
  assert.equal(meta.connection, facts.connection)
  const direct = await client.request(new URL(`https://127.0.0.1:${server.port}/tiny`))
  assert.equal(direct.body.toString(), 'x')
  class Sink {
    readonly connectTo = connectTo
    received = ''
    onData(chunk: Buffer) {
      this.received += chunk.toString()
    }
  }
  const sink = new Sink()
  const streamed = await client.request('/tiny', sink)
  assert.equal(sink.received, 'x')
  assert.equal(streamed.body.length, 0)
  const body = Uint8Array.of(0, 255, 42)
  const echo = await client.request('/echo', { body, connectTo })
  assert.equal(echo.headers.get('x-method'), 'POST')
  assert.deepEqual(echo.body, Buffer.from(body))
  await assert.rejects(client.request('http://h3.test/', { connectTo }), TypeError)
  await assert.rejects(client.request('/tiny', { signal: AbortSignal.abort() }), { name: 'AbortError' })
  client[Symbol.dispose]()
  await assert.rejects(client.request('/tiny'), { name: 'AbortError' })
})

test('创建时拒绝无效基址；没有基址时仍须传绝对 URL', async t => {
  for (const baseURL of ['/relative', 'http://h3.test/', 'https://user@h3.test/']) {
    assert.throws(() => createHttp3Client({ baseURL }), TypeError)
  }
  const client = createHttp3Client()
  t.after(() => client.close())
  await assert.rejects(client.request('/relative'), TypeError)
})
