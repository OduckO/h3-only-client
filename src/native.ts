import { dlopen } from 'node:process'
import * as tls from 'node:tls'
import { fileURLToPath } from 'node:url'
import { assertRuntime, nativeTarget } from '#internal/runtime'

// 值由 libcurl 的公开 C API 定义，不依赖上游的 CommonJS 包装层。
export const HTTP3_ONLY = 31
export const HTTP3 = 30
export const PAUSE_RECV = 1
export const PAUSE_SEND = 4
export const PAUSE_CALLBACK = 0x10000001
const FEATURE_HTTP3 = 1 << 25

interface EasyOptions {
  URL: string
  REQUEST_TARGET: string
  HTTP_VERSION: number
  PROXY: string
  PIPEWAIT: boolean
  SSL_VERIFYPEER: boolean
  SSL_VERIFYHOST: number
  CAINFO_BLOB: Buffer | string
  CONNECT_TO: string[]
  HTTPHEADER: string[]
  CUSTOMREQUEST: string
  NOBODY: boolean
  UPLOAD: boolean
  INFILESIZE_LARGE: number
  HEADERFUNCTION: (data: Buffer) => number
  WRITEFUNCTION: (data: Buffer) => number
  READFUNCTION: (target: Buffer) => number
}

export interface Easy {
  setOpt<K extends keyof EasyOptions>(key: K, value: EasyOptions[K]): number
  getInfo(key: 'HTTP_VERSION' | 'RESPONSE_CODE'): { code: number; data: number }
  pause(mask: number): number
  close(): void
}

interface Multi {
  setOpt(key: 'MAX_TOTAL_CONNECTIONS', value: number): number
  perform(easy: Easy): Promise<void>
  removeHandle(easy: Easy): number
  close(): void
}

interface Native {
  Easy: new () => Easy
  Multi: new () => Multi
  CurlVersionInfo: { rawFeatures: number }
}

export class Http3Error extends Error {
  override name = 'Http3Error'
  readonly code: number

  constructor(message: string, code: number, options?: ErrorOptions) {
    super(message, options)
    this.code = code
  }
}

export const check = (code: number): void => {
  if (code !== 0) throw new Http3Error(`libcurl operation failed (code ${code})`, code)
}

let result: { binding: Native } | { error: unknown } | undefined

const load = (): NonNullable<typeof result> => {
  if (result) return result
  try {
    assertRuntime(process.versions)
    const target = nativeTarget()
    const module = { exports: {} as Native }
    // 上游原生初始化在加载时读取 TLS 默认 CA 和错误构造器。
    const globals: typeof globalThis & {
      __libcurlCurlEasyError?: typeof Http3Error
      __libcurlTls?: typeof tls
    } = globalThis
    const previous = globals.__libcurlCurlEasyError
    const previousTls = globals.__libcurlTls
    globals.__libcurlCurlEasyError = Http3Error
    globals.__libcurlTls = tls
    try {
      dlopen(module, fileURLToPath(new URL(`../prebuilds/${target}.node`, import.meta.url)))
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`HTTP/3 prebuilt unavailable for ${target} on Node ${process.version}: ${detail}`, {
        cause,
      })
    } finally {
      if (previous === undefined) delete globals.__libcurlCurlEasyError
      else globals.__libcurlCurlEasyError = previous
      if (previousTls === undefined) delete globals.__libcurlTls
      else globals.__libcurlTls = previousTls
    }
    const binding = module.exports
    if (!(binding.CurlVersionInfo.rawFeatures & FEATURE_HTTP3))
      throw new Error('libcurl has no HTTP/3 support')
    const probe = new binding.Easy()
    try {
      check(probe.setOpt('HTTP_VERSION', HTTP3_ONLY))
    } finally {
      probe.close()
    }
    result = { binding }
  } catch (error) {
    result = { error }
  }
  return result
}

export const isHttp3Supported = (): boolean => 'binding' in load()

export const native = (): Native => {
  const loaded = load()
  if ('error' in loaded) throw loaded.error
  return loaded.binding
}
