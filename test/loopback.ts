import { createSocket, type RemoteInfo } from 'node:dgram'
import { EventEmitter, once } from 'node:events'
import { buffer } from 'node:stream/consumers'
import type { TLSSocket } from 'node:tls'
import quico, { type QuicoServerResponse } from 'quico'
import selfsigned from 'selfsigned'

export const download = Buffer.alloc(512 * 1024, Buffer.from(Array.from({ length: 256 }, (_, i) => i)))

export const startLoopback = async () => {
  const { cert, private: key } = await selfsigned.generate([{ name: 'commonName', value: 'h3.test' }], {
    algorithm: 'sha256',
    extensions: [
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'h3.test' },
          { type: 7, ip: '127.0.0.1' },
        ],
      },
    ],
  })
  const socket = createSocket('udp4')
  socket.bind(0, '127.0.0.1')
  await once(socket, 'listening')

  const events = new EventEmitter()
  const waiting = new Map<object, { response: QuicoServerResponse; id: number }>()
  const cancelled = new Map<number, Set<number>>()
  const options = { key, cert, socket, http1: false, http2: false, altSvc: false }
  // quico 0.7 的类型未声明其公开的 handlePacket 和 getStats 接口。
  const server = quico.createServer(options, (req, res) => {
    const { alpnProtocol, remotePort, servername } = req.socket as TLSSocket & { servername?: string }
    // quico 0.7 的实现使用 _streamId，声明却写成了 streamId。
    const stream = (req as typeof req & { _streamId: number })._streamId
    switch (req.url) {
      case '/hold':
        res.write(String(stream))
        // quico 将最后一块留给 FIN，第二次写入才会发出流号。
        res.write('pending')
        break
      case '/pair': {
        const peer = waiting.get(req.socket)
        if (!peer) {
          waiting.set(req.socket, { response: res, id: stream })
          events.emit('pair')
          break
        }
        waiting.delete(req.socket)
        peer.response.end(`${remotePort}:${peer.id}`)
        res.end(`${remotePort}:${stream}`)
        break
      }
      case '/echo':
        void buffer(req).then(
          payload => {
            res.writeHead(201, { 'x-method': req.method, 'x-repeat': ['one', 'two'] }).end(payload)
          },
          error => res.destroy(error),
        )
        break
      case '/head':
        res.writeHead(200, { 'content-length': 4 }).end()
        break
      case '/stream':
        res.end(download)
        break
      case '/tiny':
        res.end('x')
        break
      default:
        res.end(
          JSON.stringify({
            alpn: alpnProtocol,
            connection: remotePort,
            stream,
            authority: req.headers[':authority'],
            sni: servername,
            cancelled: [...(cancelled.get(remotePort ?? 0) ?? [])],
            te: req.headers.te ?? '',
            priority: req.headers.priority,
            empty: req.headers['x-empty'],
            path: req.headers[':path'],
            method: req.method,
            negotiated: server.getStats().protocols.h3,
          }),
        )
    }
  }) as ReturnType<typeof quico.createServer> & {
    handlePacket(message: Buffer, remote: RemoteInfo): void
    getStats(): { protocols: { h3: number } }
  }
  server.on('stream_reset', (connection: { remotePort: number }, stream: number) => {
    const streams = cancelled.get(connection.remotePort) ?? new Set<number>()
    streams.add(stream)
    cancelled.set(connection.remotePort, streams)
    events.emit('reset', stream)
  })
  socket.on('message', (message, remote) => server.handlePacket(message, remote))

  return {
    ca: cert,
    port: socket.address().port,
    events,
    close: async () => {
      await new Promise<void>(resolve => server.close(resolve))
      await new Promise<void>(resolve => socket.close(resolve))
    },
  }
}
