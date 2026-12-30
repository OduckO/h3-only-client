import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { setup } from './fixture.ts'

test('并发完成、流级取消和应用回调失败后，连接仍可复用且监听器释放', { timeout: 20_000 }, async t => {
  const { client, open, meta } = await setup(t)
  const first = await meta()
  const streams = new Set<number>()
  for (let round = 0; round < 3; round++) {
    const requests = Array.from({ length: 64 }, (_, index) => {
      const controller = new AbortController()
      const reason = new Error(`synthetic-${round}-${index}`)
      const payload = Buffer.alloc(4097, index)
      const kind = index % 4
      const request =
        kind === 0
          ? open('/meta')
          : kind === 1
            ? open('/echo', {
                method: 'PUT',
                body: (async function* () {
                  yield payload.subarray(0, 2048)
                  yield new Uint8Array()
                  yield payload.subarray(2048)
                })(),
              })
            : open(kind === 2 ? '/hold' : '/tiny', {
                signal: controller.signal,
                onData: () => {
                  if (kind === 2) controller.abort(reason)
                  else throw reason
                },
              })
      return {
        kind,
        controller,
        payload,
        reason,
        pending: client.request({ ...request, signal: controller.signal }),
      }
    })
    const results = await Promise.allSettled(requests.map(({ pending }) => pending))
    for (const [index, result] of results.entries()) {
      const request = requests[index]
      assert.ok(request)
      assert.equal(getEventListeners(request.controller.signal, 'abort').length, 0)
      if (request.kind >= 2) {
        assert.ok(result.status === 'rejected')
        assert.equal(result.reason, request.reason)
      } else {
        assert.ok(result.status === 'fulfilled')
        assert.equal(result.value.httpVersion, '3')
        if (request.kind === 1) {
          assert.equal(result.value.status, 201)
          assert.deepEqual(result.value.body, request.payload)
        } else {
          const { connection, stream } = JSON.parse(result.value.body.toString())
          assert.equal(connection, first.connection)
          assert.ok(!streams.has(stream))
          streams.add(stream)
        }
      }
    }
    assert.equal((await meta()).connection, first.connection)
  }
  assert.equal(streams.size, 48)
})
