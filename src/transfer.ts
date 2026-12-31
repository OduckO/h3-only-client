import { Readable } from 'node:stream'
import { ReadableStream, ReadableStreamDefaultReader } from 'node:stream/web'
import { check, PAUSE_CALLBACK, PAUSE_RECV, PAUSE_SEND, type Easy } from '#internal/native'
import type { Http3RequestOptions } from '#internal/types'

const ready = Promise.resolve()

export const configureTransfer = (
  easy: Easy,
  options: Http3RequestOptions,
  fail: (error: unknown) => void,
  signal: AbortSignal,
  attached: () => boolean,
) => {
  const { body, onData, maxBufferedBytes = 16 * 1024 * 1024 } = options
  if (!Number.isSafeInteger(maxBufferedBytes) || maxBufferedBytes < 0)
    throw new RangeError('Invalid maxBufferedBytes')
  let buffered = 0
  let paused = 0
  let disposed = false
  const stopped = () => disposed || signal.aborted
  let pending = false
  let drained: PromiseWithResolvers<void> | undefined
  const chunks: Buffer[] = []
  const resume = (direction: number) => {
    if (stopped() || !attached() || !(paused & direction)) return
    paused &= ~direction
    check(easy.pause(paused))
  }

  const consumed = () => {
    pending = false
    if (drained) drained.resolve()
    else resume(PAUSE_RECV)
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
        pending = true
        queueMicrotask(() => {
          if (stopped()) return
          try {
            const result = onData.call(options, data)
            if (result) void Promise.resolve(result).then(consumed).catch(fail)
            else consumed()
          } catch (error) {
            fail(error)
          }
        })
      }
      return data.length
    }),
  )

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let iterator: AsyncIterator<Uint8Array> | undefined
  let current: Uint8Array | undefined
  if (body !== undefined) {
    let offset = 0
    check(easy.setOpt('UPLOAD', true))
    if (body instanceof Uint8Array) {
      current = body
      check(easy.setOpt('INFILESIZE_LARGE', body.length))
    } else if (body instanceof ReadableStream) {
      reader = body.getReader()
    } else {
      iterator = body[Symbol.asyncIterator]()
    }
    check(
      easy.setOpt('READFUNCTION', target => {
        const source = reader ?? iterator
        if (!current && source) {
          paused |= PAUSE_SEND
          // 不从原生回调执行应用代码或重入 curl。
          void ready
            .then(async () => {
              while (!stopped()) {
                const { done, value } = await (source instanceof ReadableStreamDefaultReader
                  ? source.read()
                  : source.next())
                if (stopped()) return
                if (done) {
                  reader?.releaseLock()
                  reader = undefined
                  iterator = undefined
                  break
                }
                if (!(value instanceof Uint8Array)) throw new TypeError('Expected a binary upload chunk')
                if (value.length > 0) {
                  current = value
                  offset = 0
                  break
                }
              }
              resume(PAUSE_SEND)
            })
            .catch(fail)
          return PAUSE_CALLBACK
        }
        if (!current) return 0
        const length = Math.min(target.length, current.length - offset)
        target.set(length === current.length ? current : current.subarray(offset, offset + length))
        offset += length
        if (offset === current.length) current = undefined
        return length
      }),
    )
  }

  return {
    drain: () => {
      if (pending) return (drained ??= Promise.withResolvers<void>()).promise
    },
    result: (): Buffer => {
      const [only] = chunks
      return only && chunks.length === 1 ? only : Buffer.concat(chunks, buffered)
    },
    [Symbol.dispose]: (): void => {
      disposed = true
      chunks.length = 0
      current = undefined
      drained = undefined
      // 流的异步迭代器会把 return 排在挂起的 next 后，必须主动中断读取。
      if (reader) {
        void reader.cancel(signal.reason).catch(() => {})
        reader.releaseLock()
        reader = undefined
      }
      if (iterator && body instanceof Readable) body.destroy()
      const source = iterator
      iterator = undefined
      // 迭代器清理不能阻塞取消或覆盖首个错误。
      if (source) void ready.then(() => source.return?.()).catch(() => {})
    },
  }
}
