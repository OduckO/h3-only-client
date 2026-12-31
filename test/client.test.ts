import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createHttp3Client, isHttp3Supported } from 'h3-only-client'
import { setup } from './fixture.ts'

test('连接池和请求生命周期', { timeout: 20_000 }, async t => {
  assert.equal(isHttp3Supported(), true)
  const { client, open, meta, events } = await setup(t)

  await t.test('连接数和超时不能溢出原生整数或定时器', async () => {
    for (const invalid of [0, -1, 0.5, NaN, 2 ** 31, 2 ** 32]) {
      assert.throws(() => createHttp3Client({ maxConnections: invalid }), RangeError)
      assert.throws(() => createHttp3Client({ timeoutMs: invalid }), RangeError)
      await assert.rejects(meta({ timeoutMs: invalid }), RangeError)
    }
  })

  await t.test('复用同一 QUIC 连接并并发打开两条流', async () => {
    const original = await meta()
    const pair = await Promise.all([client.request(open('/pair')), client.request(open('/pair'))])
    const streams = new Set<number>()
    for (const { body } of pair) {
      const [connection, stream] = body.toString().split(':').map(Number)
      assert.equal(connection, original.connection)
      assert.ok(stream !== undefined && stream >= 0)
      streams.add(stream)
    }
    assert.equal(streams.size, 2)
    assert.equal((await meta()).negotiated, 1)
  })

  await t.test('共用信号取消后不再交付其他流已排队的响应', async () => {
    const controller = new AbortController()
    let delivered = 0
    const options = open('/pair', {
      signal: controller.signal,
      onData: () => {
        delivered++
        controller.abort()
      },
    })
    const requests = [client.request(options), client.request(options)]
    await Promise.all(requests.map(request => assert.rejects(request, { name: 'AbortError' })))
    assert.equal(delivered, 1)
  })

  // 总时限从发请求算起，给繁忙的 CI 留出收到首块的时间。
  const timeoutMs = 1_000
  await t.test('末块同步消费阻塞定时器时仍执行总时限', async () => {
    let consumed = false
    const request = client.request(
      open('/tiny', {
        timeoutMs,
        onData: () => {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, timeoutMs + 10)
          consumed = true
        },
      }),
    )
    await assert.rejects(request, { name: 'TimeoutError' })
    assert.ok(consumed)
  })

  await t.test('取消指定流；同连接的在途请求和后续复用不受影响', async () => {
    const previous = await meta()
    const entered = Promise.withResolvers<number>()
    const controller = new AbortController()
    const pending = client.request(
      open('/hold', {
        signal: controller.signal,
        onData: chunk => entered.resolve(Number(chunk)),
      }),
    )
    void pending.catch(entered.reject)
    const stream = await entered.promise
    const paired = once(events, 'pair', { signal: AbortSignal.timeout(2_000) })
    const other = client.request(open('/pair'))
    await Promise.race([paired, other])
    const reset = once(events, 'reset', { signal: AbortSignal.timeout(2_000) })
    const reason = new Error('只取消指定的流')
    controller.abort(reason)
    await assert.rejects(pending, error => error === reason)
    const [first, second, resetArgs] = await Promise.all([other, client.request(open('/pair')), reset])
    for (const { body } of [first, second]) {
      assert.equal(body.toString().split(':')[0], String(previous.connection))
    }
    assert.deepEqual(resetArgs, [stream])
    const after = await meta()
    assert.equal(after.connection, previous.connection)
    assert.equal(after.negotiated, previous.negotiated)
    assert.ok(after.cancelled.includes(stream))
  })

  await t.test('取消和超时能结束永不完成的末块回调', async () => {
    const controller = new AbortController()
    const entered = Promise.withResolvers<void>()
    const blocked = Promise.withResolvers<void>()
    const pending = client.request(
      open('/tiny', {
        signal: controller.signal,
        onData: () => {
          entered.resolve()
          return blocked.promise
        },
      }),
    )
    void pending.catch(entered.reject)
    await entered.promise
    await delay(15)
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    let consuming = false
    const timed = client.request(
      open('/tiny', {
        timeoutMs,
        onData: () => {
          consuming = true
          return blocked.promise
        },
      }),
    )
    await assert.rejects(timed, { name: 'TimeoutError' })
    assert.ok(consuming)
    blocked.resolve()
    assert.equal((await meta()).alpn, 'h3')
  })

  await t.test('关闭客户端会拒绝在途及后续请求，并可重复关闭', async () => {
    const entered = Promise.withResolvers<void>()
    const pending = client.request(open('/hold', { onData: () => entered.resolve() }))
    void pending.catch(entered.reject)
    await entered.promise
    client.close()
    await assert.rejects(pending, { name: 'AbortError' })
    await assert.rejects(client.request(open('/meta')), { name: 'AbortError' })
    client.close()
  })
})
