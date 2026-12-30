import type { TestContext } from 'node:test'
import { createHttp3Client, type Http3Request } from 'h3-only-client'
import { startLoopback } from './loopback.ts'

interface ServerFacts {
  alpn: string
  connection: number
  stream: number
  authority: string
  sni: string
  cancelled: number[]
  te: string
  priority?: string
  empty?: string
  path: string
  method: string
  negotiated: number
}

export const setup = async (t: TestContext) => {
  const server = await startLoopback()
  t.after(() => server.close())
  const client = createHttp3Client({ ca: server.ca, maxConnections: 1, timeoutMs: 3_000 })
  t.after(() => client.close())
  const connectTo = { address: '127.0.0.1', port: server.port }
  const open = (path: string, options?: Partial<Http3Request>): Http3Request => ({
    url: `https://h3.test${path}`,
    connectTo,
    ...options,
  })
  const meta = async (options?: Partial<Http3Request>): Promise<ServerFacts> => {
    const { body } = await client.request(open('/meta', options))
    return JSON.parse(body.toString())
  }
  return { client, open, meta, events: server.events, connectTo }
}
