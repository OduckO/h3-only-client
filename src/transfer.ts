import { check, PAUSE_CALLBACK, PAUSE_RECV, PAUSE_SEND, type Easy } from '#internal/native'
import type { Http3Request } from '#internal/types'

type Transfer = Pick<Http3Request, 'body' | 'onData' | 'maxBufferedBytes'>

export const configureTransfer = (
  easy: Easy,
  { body, onData, maxBufferedBytes = 16 * 1024 * 1024 }: Transfer,
  fail: (error: unknown) => void,
  attached: () => boolean,
) => {
  if (!Number.isSafeInteger(maxBufferedBytes) || maxBufferedBytes < 0)
    throw new RangeError('Invalid maxBufferedBytes')
  let buffered = 0
  let paused = 0
  let stopped = false
  let pending: Promise<void> | undefined
  const chunks: Buffer[] = []
  const resume = (direction: number) => {
    if (stopped || !attached() || !(paused & direction)) return
    paused &= ~direction
    check(easy.pause(paused))
  }

  check(
    easy.setOpt('WRITEFUNCTION', data => {
      if (!onData) {
        buffered += data.length
        if (buffered > maxBufferedBytes) {
          fail(new RangeError(`Response exceeds maxBufferedBytes (${maxBufferedBytes})`))
          return 0
        }
        // 绑定已复制数据到 Node Buffer，不需要在 JavaScript 再复制。
        chunks.push(data)
      } else if (pending) {
        // libcurl 会在恢复后重送这块，不能提前消费。
        paused |= PAUSE_RECV
        return PAUSE_CALLBACK
      } else {
        pending = Promise.resolve()
          .then(() => {
            if (!stopped) return onData(data)
          })
          .then(() => {
            pending = undefined
            resume(PAUSE_RECV)
          })
          .catch(fail)
      }
      return data.length
    }),
  )

  let iterator: AsyncIterator<Uint8Array> | undefined
  let current: Uint8Array | undefined
  if (body !== undefined) {
    check(easy.setOpt('UPLOAD', true))
    if (body instanceof Uint8Array) {
      current = body
      check(easy.setOpt('INFILESIZE_LARGE', body.length))
    } else {
      iterator = body[Symbol.asyncIterator]()
    }
    check(
      easy.setOpt('READFUNCTION', target => {
        if (!current && iterator) {
          const source = iterator
          paused |= PAUSE_SEND
          // 不从原生回调执行应用代码或重入 curl。
          void Promise.resolve()
            .then(async () => {
              while (!stopped) {
                const { done, value } = await source.next()
                if (stopped) return
                if (done) {
                  iterator = undefined
                  break
                }
                if (!(value instanceof Uint8Array)) throw new TypeError('Expected a binary upload chunk')
                if (value.length > 0) {
                  current = value
                  break
                }
              }
              resume(PAUSE_SEND)
            })
            .catch(fail)
          return PAUSE_CALLBACK
        }
        if (!current) return 0
        const length = Math.min(target.length, current.length)
        target.set(current.subarray(0, length))
        current = length === current.length ? undefined : current.subarray(length)
        return length
      }),
    )
  }

  return {
    result: async (): Promise<Buffer> => {
      await pending
      const [only] = chunks
      return only && chunks.length === 1 ? only : Buffer.concat(chunks, buffered)
    },
    [Symbol.dispose]: (): void => {
      stopped = true
      chunks.length = 0
      current = undefined
      pending = undefined
      const source = iterator
      iterator = undefined
      // 迭代器清理不能阻塞取消或覆盖首个错误。
      if (source)
        void Promise.resolve()
          .then(() => source.return?.())
          .catch(() => {})
    },
  }
}
