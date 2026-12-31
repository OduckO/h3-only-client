import { addAbortListener } from 'node:events'
import * as tls from 'node:tls'
import { check, HTTP3, native } from '#internal/native'
import { configureRequest, resolveURL } from '#internal/request'
import { ResponseHeaders } from '#internal/response'
import { configureTransfer } from '#internal/transfer'
import type {
  ClientOptions,
  Http3Client,
  Http3Request,
  Http3RequestOptions,
  Http3Response,
} from '#internal/types'

let defaultCa: Buffer | undefined

const positiveInt32 = (value: number, option: string): number => {
  if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647)
    throw new RangeError(`Invalid ${option}`)
  return value
}

export const createHttp3Client = ({
  baseURL,
  maxConnections = 4,
  timeoutMs = 30_000,
  ca,
}: ClientOptions = {}): Http3Client => {
  positiveInt32(maxConnections, 'maxConnections')
  positiveInt32(timeoutMs, 'timeoutMs')
  const base = baseURL === undefined ? undefined : resolveURL(baseURL).href
  const { Easy, Multi } = native()
  const trust = ca ?? (defaultCa ??= Buffer.from(tls.getCACertificates('default').join('\n')))
  const pool = new Multi()
  const poolStatus = pool.setOpt('MAX_TOTAL_CONNECTIONS', maxConnections)
  if (poolStatus !== 0) {
    pool.close()
    check(poolStatus)
  }
  const shutdown = new AbortController()
  let active = 0

  const request = async (
    input: Http3Request | string | URL,
    init?: Http3RequestOptions,
  ): Promise<Http3Response> => {
    const shorthand = typeof input === 'string' || input instanceof URL
    const options = shorthand ? (init ?? {}) : input
    const signal = options.signal ? AbortSignal.any([shutdown.signal, options.signal]) : shutdown.signal
    signal.throwIfAborted()
    const timeout =
      options.timeoutMs === undefined ? timeoutMs : positiveInt32(options.timeoutMs, 'timeoutMs')
    const easy = new Easy()
    active++
    let attached = false
    const detach = () => {
      if (!attached) return
      check(pool.removeHandle(easy))
      attached = false
    }
    const { promise: interrupted, reject: fail } = Promise.withResolvers<never>()
    const deadline = performance.now() + timeout
    const timedOut = () => new DOMException(`HTTP/3 request timed out after ${timeout} ms`, 'TimeoutError')
    const timer = setTimeout(() => fail(timedOut()), timeout)
    try {
      const url = resolveURL(shorthand ? input : input.url, base)
      configureRequest(easy, url, options, trust)
      const response = new ResponseHeaders()
      check(
        easy.setOpt('HEADERFUNCTION', data => {
          try {
            response.append(data.toString('latin1'))
            return data.length
          } catch (error) {
            fail(error)
            return 0
          }
        }),
      )
      using io = configureTransfer(easy, options, fail, signal, () => attached)
      signal.throwIfAborted()
      using _listener = addAbortListener(signal, () => fail(signal.reason))
      const performing = pool.perform(easy)
      attached = true
      await Promise.race([interrupted, performing])
      const version = easy.getInfo('HTTP_VERSION')
      const status = easy.getInfo('RESPONSE_CODE')
      // perform 完成后句柄仍在池里。先移除，再等待应用层消费最后一块。
      detach()
      check(version.code)
      check(status.code)
      if (version.data !== HTTP3) throw new Error('Expected HTTP/3')
      const pending = io.drain()
      if (pending) await Promise.race([interrupted, pending])
      signal.throwIfAborted()
      const body = io.result()
      // 同步 onData 可能阻塞事件循环，定时器还没机会触发。
      if (performance.now() >= deadline) throw timedOut()
      return { status: status.data, headers: response.headers, body, httpVersion: '3' }
    } finally {
      clearTimeout(timer)
      detach()
      easy.close()
      if (--active === 0 && shutdown.signal.aborted) pool.close()
    }
  }

  const close = (): void => {
    if (shutdown.signal.aborted) return
    shutdown.abort(new DOMException('HTTP/3 client closed', 'AbortError'))
    if (active === 0) pool.close()
  }

  return { request, close, [Symbol.dispose]: close }
}
