export interface ClientOptions {
  /** 相对地址按标准 URL 规则解析；绝对地址可覆盖基址。 */
  readonly baseURL?: string | URL
  /** 整个连接池的连接上限，默认 4，不限制单条连接的流数。 */
  readonly maxConnections?: number
  /** 请求总时限，默认 30 秒，包括等待应用消费最后一块响应的时间。 */
  readonly timeoutMs?: number
  /** 自定义 PEM 信任根，替代 Node 默认信任根。不会关闭证书校验。 */
  readonly ca?: Buffer | string
}

export interface Http3Request extends Http3RequestOptions {
  readonly url: string | URL
}

export interface Http3RequestOptions {
  /** 无请求体时默认 GET，有请求体时默认 POST。 */
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
  /** 只替换连接目的地，TLS 和 :authority 仍取自 URL。 */
  readonly connectTo?: { readonly address: string; readonly port?: number }
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** 只限制缓冲模式的响应体，默认 16 MiB；传入 onData 时不缓冲。 */
  readonly maxBufferedBytes?: number
  readonly body?: Uint8Array | AsyncIterable<Uint8Array>
  /** 按顺序消费响应块；返回的 Promise 未完成前，不交付下一块。 */
  readonly onData?: (chunk: Buffer) => void | Promise<void>
}

export interface Http3Response {
  readonly status: number
  readonly headers: Headers
  /** 提供 onData 时为空；否则包含完整的响应内容。 */
  readonly body: Buffer
  readonly httpVersion: '3'
}

export interface Http3Client extends Disposable {
  request(url: string | URL, options?: Http3RequestOptions): Promise<Http3Response>
  request(options: Http3Request): Promise<Http3Response>
  /** 取消在途请求并释放连接池，可重复调用。 */
  close(): void
}
