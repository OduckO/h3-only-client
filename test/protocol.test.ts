import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { createHttp3Client, Http3Error, type Http3Request } from 'h3-only-client'
import { setup } from './fixture.ts'

test('HTTP/3、TLS 与地址覆盖', { timeout: 20_000 }, async t => {
  const { client, open, meta, connectTo } = await setup(t)

  await t.test('服务端证实 ALPN h3，SNI 与 :authority 仍取自 URL', async () => {
    const { alpn, sni, authority, negotiated } = await meta()
    assert.deepEqual(
      { alpn, sni, authority, negotiated },
      { alpn: 'h3', sni: 'h3.test', authority: 'h3.test', negotiated: 1 },
    )
  })

  await t.test('纯 IP URL 不传 connectTo，按证书中的 IP 地址验证', async () => {
    const host = `127.0.0.1:${connectTo.port}`
    const { body, httpVersion } = await client.request({ url: `https://${host}/meta` })
    const { alpn, authority } = JSON.parse(body.toString())
    assert.deepEqual([httpVersion, alpn, authority], ['3', 'h3', host])
  })

  await t.test('TRACE 禁止请求体及凭据字段', async () => {
    await assert.rejects(meta({ method: 'TRACE', body: Buffer.from('x') }), TypeError)
    for (const name of ['Cookie', 'authorization', 'Proxy-Authorization']) {
      await assert.rejects(meta({ method: 'TRACE', headers: { [name]: 'synthetic' } }), TypeError)
    }
    assert.equal((await meta({ method: 'TRACE' })).method, 'TRACE')
  })

  await t.test('保留方法大小写、编码路径与查询，去掉片段和字段两端的空白', async () => {
    const { method, path, priority, empty } = await meta({
      url: 'https://h3.test/a%2Fb?q=1%202#local',
      method: 'TestMethod',
      headers: { Priority: '  u=5, i\t', 'X-Empty': '  ' },
    })
    assert.deepEqual([method, path, priority, empty], ['TestMethod', '/a%2Fb?q=1%202', 'u=5, i', ''])
    assert.equal((await meta({ url: 'https://h3.test/meta?#local' })).path, '/meta?')
    assert.equal((await meta({ url: 'https://h3.test/meta#local?' })).path, '/meta')
  })

  await t.test('拒绝不合法的方法、URL、目标地址和字段', async () => {
    const invalid: Partial<Http3Request>[] = [
      { url: 'http://h3.test/' },
      { url: 'https://user@h3.test/' },
      { method: 'invalid method' },
      { headers: { 'invalid field': 'test' } },
      { headers: { 'Transfer-Encoding': 'chunked' } },
      { method: 'CONNECT' },
      { method: 'HEAD', body: new Uint8Array() },
      { connectTo: { address: 'h3.test' } },
      { connectTo: { address: '127.0.0.1', port: 65536 } },
      { headers: { connection: 'close' } },
      { headers: { upgrade: 'websocket' } },
      { headers: { host: 'wrong.test' } },
      { headers: { te: 'gzip' } },
      { headers: { 'content-length': '1' } },
      { headers: { 'x-value': 'bad\r\nline' } },
    ]
    for (const options of invalid) await assert.rejects(meta(options), TypeError)
    assert.equal((await meta({ headers: { te: 'trailers' } })).te, 'trailers')
    const head = await client.request(open('/head', { method: 'HEAD' }))
    assert.equal(head.headers.get('content-length'), '4')
    assert.equal(head.body.length, 0)
  })

  await t.test('拒绝未受信任的证书和证书主机名不匹配', async () => {
    const untrusted = createHttp3Client({ timeoutMs: 1_000 })
    const isCertError = (error: unknown) => error instanceof Http3Error && error.code === 60
    try {
      await assert.rejects(untrusted.request(open('/meta')), isCertError)
      await assert.rejects(meta({ url: 'https://wrong.test/meta' }), isCertError)
      await assert.rejects(meta({ url: 'https://127.0.0.2/meta' }), isCertError)
    } finally {
      untrusted.close()
    }
  })

  await t.test('不回落到 TCP；超时后可复用客户端', async () => {
    let connections = 0
    const tcp = createServer(socket => {
      connections++
      socket.destroy()
    })
    tcp.listen(0, '127.0.0.1')
    await once(tcp, 'listening')
    try {
      const endpoint = tcp.address()
      assert.ok(endpoint && typeof endpoint !== 'string')
      await assert.rejects(meta({ connectTo: { ...connectTo, port: endpoint.port }, timeoutMs: 150 }))
      assert.equal(connections, 0)
      await assert.rejects(client.request(open('/hold', { timeoutMs: 100 })), { name: 'TimeoutError' })
      assert.equal((await meta()).alpn, 'h3')
    } finally {
      await new Promise<void>(resolve => tcp.close(() => resolve()))
    }
  })
})
