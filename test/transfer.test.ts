import assert from 'node:assert/strict'
import { ReadableStream } from 'node:stream/web'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { setup } from './fixture.ts'
import { download } from './loopback.ts'

test('二进制传输和背压', { timeout: 20_000 }, async t => {
  const { client, open, meta } = await setup(t)

  const block = Buffer.alloc(128 * 1024 + 2, Buffer.from([1, 2, 3])).subarray(1)
  await t.test('二进制上传逐字节抵达，保留状态码和多值响应头', async () => {
    for (const body of [Uint8Array.of(0, 255, 13, 10, 128), new Uint8Array(), block]) {
      const response = await client.request(open('/echo', { body }))
      assert.equal(response.status, 201)
      assert.equal(response.httpVersion, '3')
      assert.equal(response.headers.get('x-method'), 'POST')
      // quico 0.7 发送的是 String(['one', 'two'])，并非两行字段。
      assert.equal(response.headers.get('x-repeat'), 'one,two')
      assert.deepEqual(response.body, Buffer.from(body))
    }
  })

  await t.test('Web 上传流正常结束时读完全部数据并释放读取锁', async () => {
    const body = new ReadableStream<Uint8Array>({
      start: controller => {
        controller.enqueue(Uint8Array.of(0, 255))
        controller.enqueue(Uint8Array.of(42))
        controller.close()
      },
    })
    const response = await client.request(open('/echo', { body }))
    assert.deepEqual(response.body, Buffer.from([0, 255, 42]))
    assert.equal(body.locked, false)
  })

  await t.test('上传数据已被确认后，单独到达的 EOF 仍能结束请求', async () => {
    const body = new ReadableStream<Uint8Array>({
      start: controller => controller.enqueue(Uint8Array.of(42)),
      pull: async controller => {
        // 让最后一块的 QUIC ACK 先到，发送 FIN 不能依赖下一次入站事件。
        await delay(100)
        controller.close()
      },
    })
    const response = await client.request(open('/echo', { body }))
    assert.equal(response.status, 201)
    assert.deepEqual(response.body, Buffer.from([42]))
    assert.equal(body.locked, false)
  })

  await t.test('异步上传不把空块当 EOF，也不并行拉取', async () => {
    const parts = [Buffer.alloc(0), block, Buffer.alloc(0), Buffer.from([0, 32])]
    const body = {
      [Symbol.asyncIterator]: (): AsyncIterator<Buffer> => {
        let busy = false
        return {
          next: async () => {
            assert.equal(busy, false)
            busy = true
            await delay(4)
            busy = false
            const value = parts.shift()
            return value ? { done: false, value } : { done: true, value: undefined }
          },
        }
      },
    }
    const response = await client.request(open('/echo', { method: 'PUT', body }))
    assert.equal(response.headers.get('x-method'), 'PUT')
    assert.deepEqual(response.body, Buffer.concat([block, Buffer.from([0, 32])]))
  })

  await t.test('同步消费完整响应，不缓冲且不重复交付', async () => {
    let offset = 0
    const result = await client.request(
      open('/stream', {
        maxBufferedBytes: 0,
        onData: chunk => {
          assert.deepEqual(chunk, download.subarray(offset, offset + chunk.length))
          offset += chunk.length
        },
      }),
    )
    assert.equal(offset, download.length)
    assert.equal(result.body.length, 0)
  })

  await t.test('异步消费者提供背压且不重复接收暂停块', async () => {
    const entered = Promise.withResolvers<Buffer>()
    const unblock = Promise.withResolvers<void>()
    const blocks: Buffer[] = []
    const result = client.request(
      open('/stream', {
        onData: async chunk => {
          if (blocks.push(chunk) === 1) {
            entered.resolve(chunk)
            await unblock.promise
          }
        },
      }),
    )
    void result.catch(entered.reject)
    const first = await entered.promise
    try {
      await delay(30)
      assert.equal(blocks.length, 1)
      assert.ok(first.length < download.length)
    } finally {
      unblock.resolve()
    }
    assert.deepEqual((await result).body, Buffer.alloc(0))
    assert.deepEqual(Buffer.concat(blocks), download)
  })

  await t.test('异步上传抛出 undefined 时保持原始拒绝原因', async () => {
    const body = {
      async *[Symbol.asyncIterator]() {
        yield Uint8Array.of(1)
        throw undefined
      },
    }
    await assert.rejects(client.request(open('/echo', { body })), error => error === undefined)
    assert.equal((await meta()).alpn, 'h3')
  })

  await t.test('请求等最后一块异步消费完成才返回', async () => {
    let consumed = false
    const onData = async () => {
      await delay(10)
      consumed = true
    }
    await client.request(open('/tiny', { onData }))
    assert.ok(consumed)
  })

  await t.test('末块消费者失败时保留原因，不影响后续请求', async () => {
    const reason = new Error('消费失败')
    const pending = client.request(open('/tiny', { onData: () => Promise.reject(reason) }))
    await assert.rejects(pending, error => error === reason)
    assert.equal((await meta()).alpn, 'h3')
  })
})
