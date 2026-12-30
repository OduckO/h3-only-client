import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { Readable } from 'node:stream'
import { ReadableStream } from 'node:stream/web'
import { test } from 'node:test'
import { setup } from './fixture.ts'
import { download } from './loopback.ts'

test('按实际字节限制响应缓冲，超限可复用客户端，流式下载不累计', async t => {
  const { client, open } = await setup(t)
  const maxBufferedBytes = download.length - 1
  await assert.rejects(client.request(open('/stream', { maxBufferedBytes })), /maxBufferedBytes/)
  const exact = await client.request(open('/stream', { maxBufferedBytes: download.length }))
  assert.deepEqual(exact.body, download)
  let received = 0
  const response = await client.request(
    open('/stream', {
      maxBufferedBytes,
      onData: chunk => {
        received += chunk.length
      },
    }),
  )
  assert.equal(received, download.length)
  assert.equal(response.body.length, 0)
  for (const invalid of [-1, 0.5, NaN, Infinity]) {
    await assert.rejects(client.request(open('/tiny', { maxBufferedBytes: invalid })), RangeError)
  }
})

test('取消等待数据的 Node 上传流时销毁输入流', async t => {
  const { client, open } = await setup(t)
  const controller = new AbortController()
  const body = new Readable({ read: () => queueMicrotask(() => controller.abort()) })
  t.after(() => {
    body.destroy()
  })
  const request = client.request(open('/echo', { body, signal: controller.signal }))
  await assert.rejects(request, { name: 'AbortError' })
  assert.ok(body.destroyed)
})

test('关闭客户端时取消 Web 上传流并释放读取锁', async t => {
  const { client, open } = await setup(t)
  let cancelled = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull: () => client.close(),
      cancel: () => {
        cancelled++
      },
    },
    { highWaterMark: 0 },
  )
  await assert.rejects(client.request(open('/echo', { body })), { name: 'AbortError' })
  assert.equal(body.locked, false)
  assert.equal(cancelled, 1)
})

test('反复结束请求后移除监听器，取消等待中的上传只归还一次迭代器', async t => {
  const { client, open, meta } = await setup(t)
  const { signal } = new AbortController()
  const initial = getEventListeners(signal, 'abort').length
  let returned = 0
  for (let i = 0; i < 12; i++) {
    await client.request(open('/tiny', { signal }))
    const controller = new AbortController()
    const started = Promise.withResolvers<void>()
    const read = Promise.withResolvers<IteratorResult<Uint8Array>>()
    const body: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          started.resolve()
          return read.promise
        },
        return: async () => {
          returned++
          read.resolve({ done: true, value: undefined })
          return read.promise
        },
      }),
    }
    const pending = client.request(open('/echo', { body, signal: controller.signal }))
    void pending.catch(started.reject)
    await started.promise
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(returned, i + 1)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    assert.equal(getEventListeners(signal, 'abort').length, initial)
  }
  assert.equal((await meta()).alpn, 'h3')
})
