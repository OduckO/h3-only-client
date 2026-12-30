# h3-only-client

Node.js 的纯 ESM HTTP/3 客户端，附 TypeScript 声明。适合必须使用 QUIC、不能降级到 TCP 的请求。每个客户端独立管理连接池，可在同一连接上并发请求，也可单独取消一条流。

> [!IMPORTANT]
> 服务端必须支持 HTTP/3，网络必须允许 UDP。客户端只接受 `https:`，不使用代理，不回落到 HTTP/2 或 HTTP/1.1，不自动跟随重定向。

**为什么不接受 `http://` 或代理？** HTTP/3 仍使用 HTTP 方法和状态码，但没有明文传输模式。[RFC 9114 §3.1.2](https://www.rfc-editor.org/rfc/rfc9114#section-3.1.2) 不允许通过 HTTP/3 直接访问 `http://` 源站。本包不发现替代服务。普通 HTTP `CONNECT` 建立 TCP 隧道，无法直接承载 QUIC 的 UDP 数据报。[CONNECT-UDP](https://www.rfc-editor.org/rfc/rfc9298) 是一种代理方案，但[当前 curl 后端](https://github.com/curl/curl/blob/curl-8_17_0/docs/cmdline-opts/http3.md)不支持通过代理发送 HTTP/3 请求。

## 安装

完整归档包含六个平台的原生扩展，使用支持的 Node.js 和包管理器安装。项目无生产依赖，没有 `preinstall`、`install` 或 `postinstall`：不会二次访问 GitHub，不会尝试本地编译，也不需要 `allowBuilds`。

```sh
npm install ./h3-only-client-0.1.0.tgz --offline --ignore-scripts
pnpm add ./h3-only-client-0.1.0.tgz --offline --ignore-scripts
```

首次取得归档仍可能需要联网；拿到完整 `.tgz` 后可用空缓存离线安装。无需安装系统 curl、C++ 工具链、Python、Rust 或 node-gyp。当前参考归档约 **25.6 MB**。生成方式见[开发与验收](#开发与验收)。

**运行时**：Node.js `^22.20.0`、`^24.5.0` 或 `^26.0.0`，使用带 OpenSSL 3.5 或更新 3.x 的官方发行版。同一平台使用一份 Node-API 扩展，不按 Node ABI 下载。较早的 22.x、24.x 缺少必需的 OpenSSL 符号，会在原生加载前拒绝。缺少目标文件或系统运行库时，`createHttp3Client()` 保留具体加载原因；`isHttp3Supported()` 返回 `false`。

下列为 CI 构建目标。

| 系统 | 架构 |
| --- | --- |
| Windows | x64 |
| macOS | Intel（x64）、Apple Silicon（arm64） |
| Linux glibc | x64、arm64，使用 Debian 12 构建 |
| Linux musl | x64，使用 Alpine 3.22 构建 |

Windows x64 已用同一官方参考原生件在本地实测 Node 22.20、24.5、24.22、26.15，以及 npm/pnpm 的空缓存离线安装。参考件仅用于验证封装，不用于发布，运行时仍需额外的 MSVCP/VCRUNTIME DLL。Windows CI 配置改用静态 C++ 运行库并检查导入表，尚待实编译验证；macOS 和 Linux 的新 CI 制品也尚待实编译和远端实测。

**Debian 12** 可以自行安装上述新版 Node，不受发行版自带 Node 版本限制。运行需满足原生件的 glibc、libstdc++ 和 CPU 架构要求。CI 的构建和验收配置使用 bookworm 的 amd64/arm64 容器，目标为 glibc 2.36、GCC 12；最终最低要求仍需检查生成的 ELF。当前上游 arm64 官方参考件要求 glibc 2.38，Debian 12 默认的 glibc 2.36 不满足要求。

## 发起请求

以下示例从命令行读取目标 HTTPS URL。`isHttp3Supported()` 检查本机扩展是否能加载并启用 HTTP/3，不探测远端服务。

```ts
import { createHttp3Client, isHttp3Supported } from 'h3-only-client'

const url = process.argv[2]
if (!url) throw new Error('请提供支持 HTTP/3 的 HTTPS 地址')
if (!isHttp3Supported()) throw new Error('请检查 Node.js 版本、平台和原生扩展')

const client = createHttp3Client({ maxConnections: 4, timeoutMs: 30_000 })
try {
  const { status, headers, body, httpVersion } = await client.request({ url })
  console.log(`HTTP/${httpVersion} ${status}`, headers.get('content-type'), body.length)
} finally {
  client.close()
}
```

在服务中复用同一个 `client`，停机时再调用 `close()`。它会取消所有在途请求并释放连接池；重复调用安全，关闭后不能发起新请求。

### 直接访问 IP，还是指定域名的连接地址？

用下面任一写法替换上例 `try` 中的请求。地址和端口换成你的 HTTP/3 服务。

```ts
// 证书的 subjectAltName 包含 IP 地址 127.0.0.1，不需要域名或 connectTo。
await client.request({ url: 'https://127.0.0.1:8443/meta' })

// 证书只签给 h3.test：直接连接指定 IP，仍用 h3.test 发送 SNI、校验证书和设置 :authority。
await client.request({
  url: 'https://h3.test/meta',
  connectTo: { address: '127.0.0.1', port: 8443 },
})
```

使用私有 CA 时，创建客户端时用 `ca` 传入受信任的 PEM。它只改变信任根，不能让域名证书匹配 IP。

## 流式上传和下载

`body` 接受 `Uint8Array`（含 `Buffer`）或 `AsyncIterable<Uint8Array>`。上传按需拉取。下载时，客户端会等 `onData` 返回的 Promise 完成，再交付下一块。

```ts
import { createReadStream } from 'node:fs'
import { createHttp3Client } from 'h3-only-client'

const [, , url, file] = process.argv
if (!url || !file) throw new Error('请提供 HTTPS 地址和待上传文件')
const client = createHttp3Client()
const signal = AbortSignal.timeout(30_000)
const body = createReadStream(file, { signal })
try {
  const response = await client.request({
    url,
    method: 'PUT',
    body,
    signal,
    onData: chunk => new Promise<void>((resolve, reject) => {
      process.stdout.write(chunk, error => error ? reject(error) : resolve())
    }),
  })
  console.error(`HTTP/${response.httpVersion} ${response.status}`)
} finally {
  body.destroy()
  client.close()
}
```

## API

`createHttp3Client(options?: ClientOptions)` 返回 `Http3Client`。`maxConnections` 默认 **4**，限制整个池的连接数，不限制单条连接的流数。`timeoutMs` 默认 **30 000 ms**，包括排队、传输和最后一块响应的消费时间。两项均为 1 至 2 147 483 647 的整数。

始终验证证书和主机名。默认使用 `tls.getCACertificates('default')` 返回的 Node 信任根。`ca` 接受 PEM 字符串或 `Buffer`，会替换默认信任根。

`client.request(options: Http3Request)` 返回 `Promise<Http3Response>`：

| 请求参数 | 行为 |
| --- | --- |
| `url` | 必填，`string` 或 `URL`，不接受 URL 用户名或密码。 |
| `method` | 无请求体默认 `GET`，有请求体默认 `POST`，保留大小写。不支持 `CONNECT`，`HEAD` 和 `TRACE` 不能带请求体。 |
| `headers` | 字符串键值对。先校验，再去掉两端 SP/HTAB；空字段仍会发送。不能覆盖 `Host`、`Content-Length` 或发送连接专用字段。`TE` 仅允许 `trailers`；`TRACE` 禁止 `Cookie`、`Authorization`、`Proxy-Authorization`。 |
| `connectTo` | `{ address: '127.0.0.1', port: 4433 }` 只改变连接 IP 和可选端口。SNI、证书主机名和 `:authority` 仍取自 URL。 |
| `body`、`onData` | 二进制上传和按顺序消费响应，见上例。 |
| `maxBufferedBytes` | 未传 `onData` 时，按实际接收字节计数，默认 **16 MiB**。非负安全整数，`0` 只允许空响应体。超限抛出 `RangeError`。 |
| `signal`、`timeoutMs` | `AbortSignal` 可单独取消请求；请求级超时覆盖客户端默认值。 |

响应包含 `status`、最终响应头 `headers: Headers`、`httpVersion: '3'` 和 `body: Buffer`。使用 `onData` 时 `body` 为空，不累计响应体。缓冲上限不限制原生库的内部缓冲或整个进程的内存。

HTTP 4xx/5xx 仍返回响应。原生传输错误可通过 `Http3Error.code` 识别。超时的错误名为 `TimeoutError`，客户端关闭为 `AbortError`。主动取消保留 `signal.reason`；上传迭代器或 `onData` 失败时保留原始错误。取消请求不能强制终止应用自己的异步任务，请将信号传给相关 I/O。

## 开发与验收

源码仓库使用 **pnpm 11.29.1**。CI 在 push、PR、手动触发和每天 UTC 03:00 检查上游正式版；每次只解析一次标签提交，六个平台使用同一源码快照。在隔离 runner 编译，收集原生件和第三方许可，再生成一个完整 `.tgz`。随后六个平台各验证 Node 22.20、24.5、26，消费同一个归档。不会自动提交、发布 npm 或创建 Release。

本地开发先取同次 CI 的全部 `native-*` 制品，解压到仓库根目录，保留 `prebuilds/` 和 `licenses/` 布局。源码构建需要的编译工具仅属于开发/CI，不属于安装者的要求。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run format:check
pnpm run lint
pnpm test
pnpm run test:pack
npm pack
```

`pnpm test` 检查类型并运行本机 QUIC/UDP、TLS、HTTP/3 回环，覆盖并发、取消、上传、背压和资源释放。`pnpm run test:pack` 分别用 npm/pnpm 打包，在各自空目录、空缓存、`--offline --ignore-scripts` 安装，确认 ESM 和声明来自安装产物，再验证域名、纯 IP 和二进制回显。维护端只有取源码、获取开发依赖和 CI 构建需要联网；HTTP/3 测试不访问公网。

协议边界见 [docs/protocol.md](docs/protocol.md)，二进制再分发说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
