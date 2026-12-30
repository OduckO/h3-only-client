# HTTP/3 协议边界与验收

| RFC 要求 | libcurl、ngtcp2、nghttp3 的职责 | 本包保证与本地验收 |
| --- | --- | --- |
| [RFC 9114 §3](https://www.rfc-editor.org/rfc/rfc9114.html#section-3)、[RFC 9000 §1](https://www.rfc-editor.org/rfc/rfc9000.html#section-1)、[RFC 9001 §4、§8.1](https://www.rfc-editor.org/rfc/rfc9001.html#section-8.1)：QUIC 使用 UDP，集成 TLS 1.3，通过 ALPN 协商 `h3`，验证 URI 源站身份。 | 建立 QUIC 连接、协商 ALPN、验证证书及主机名。 | 仅允许 `https:`；专用 `Multi` 只接收 `HTTP_VERSION=3ONLY` 请求，不使用代理或 TCP 回落；交付前检查协商结果。TCP-only 回环不能收到连接。`connectTo` 只覆盖传输地址，验收检查 SNI、`:authority`、不受信任证书和主机名不匹配。 |
| [RFC 9114 §4、§6、§7](https://www.rfc-editor.org/rfc/rfc9114.html#section-4)：一次请求和响应共享一条客户端双向流；`HEADERS` 和 `DATA` 在请求流，`SETTINGS` 是每端控制流的首帧。连接专用字段禁止；`TE` 只允许 `trailers`。 | 创建请求流和控制流；编码、解析帧并处理协议错误。 | 复用同一 `Multi` 的连接缓存；回环用连接标识和流 ID 验证并发与复用；拒绝不合法的请求字段，伪首部由底层生成，不让应用覆盖 authority 或请求体长度。 |
| [RFC 9000 §2、§4](https://www.rfc-editor.org/rfc/rfc9000.html#section-4)、[RFC 9114 §4.1.1](https://www.rfc-editor.org/rfc/rfc9114.html#section-4.1.1)：QUIC 对连接和各流做流量控制；取消请求终止仍打开的流方向。 | 管理 QUIC 信用额度，必要时发送 `RESET_STREAM`、`STOP_SENDING`；决定连接是否还能复用。 | 上传按需取数据；异步响应消费者未完成时不再交付下一块；原生暂停的数据由 libcurl 重送。取消只移除对应 easy handle，回环保留同连接另一请求并验证后续复用。连接复用受后端、对端及网络错误影响；JS 背压控制交付节奏，原生层仍可能缓冲，精确内存上限需单独评估。 |
| [RFC 9204 §2、§4.2](https://www.rfc-editor.org/rfc/rfc9204.html#section-4.2)：QPACK 用静态表、动态表及独立编码/解码流压缩字段；动态引用可能暂时阻塞单条请求流。 | 管理 QPACK 表、控制流与阻塞，不由 JavaScript 干预。 | 只交付解码后的 HTTP 字段与内容，不暴露帧、QPACK 或 QUIC 控制接口。 |
| [RFC 9110 §5.5、§9.3.8](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.8)：字段两端的 SP/HTAB 不属于字段值；TRACE 不发送内容或敏感字段。 | 将请求方法和字段交给 HTTP/3 编码器。 | 先验证原始字段，再只剥离两端 SP/HTAB；用 libcurl 的 `Name;` 发送空字段，禁止 CR/LF。TRACE 拒绝请求体及 Cookie、Authorization、Proxy-Authorization；自定义敏感字段仍由调用方避免发送。 |
| [RFC 9114 §4.3.1](https://www.rfc-editor.org/rfc/rfc9114.html#section-4.3.1)、[RFC 9218](https://www.rfc-editor.org/rfc/rfc9218)：`:path` 包含编码后的路径与查询，Priority 是可选调度提示。 | 生成伪首部，向对端传递字段。 | 回环验证编码路径、查询及方法大小写不变，URL 片段不发送；`Priority: u=5, i` 可通过普通 headers 传递，实际调度由对端决定；本包不提供 PRIORITY_UPDATE 接口。 |

截至 2026-12-30，已复核上述核心 RFC 的状态和已验证勘误。RFC 9114 的 7014（路径与查询）、7702（填充）、7780（GOAWAY 控制流），及 RFC 9204 的 8410（QPACK 伪代码），由本包的 URL 行为或成熟底层实现覆盖；未采纳的报告不当作规范变更。

只交付最终响应头；临时 1xx 响应和尾部字段不混入 `headers`，Set-Cookie 保持独立。Content-Length 与 DATA 的一致性由 libcurl 检查；HEAD 可以有非零 Content-Length，但不收取内容。纯 IP URL 按证书的 `iPAddress` SAN 验证；只有域名证书时使用域名 URL 和 `connectTo`，不能关闭 TLS 校验绕过。

不主动实现 0-RTT、Alt-Svc 发现、服务端推送、HTTP Datagrams/Capsule、Extended CONNECT/WebSocket 或 CONNECT-UDP/MASQUE。libcurl/ngtcp2/nghttp3 负责协议栈，包括控制流、SETTINGS、GOAWAY、QPACK、流控与帧错误处理。

libcurl 的 [3ONLY](https://curl.se/libcurl/c/CURLOPT_HTTP_VERSION.html) 禁止降级，但同一缓存若混用版本仍可能复用已有连接，因此不共享外部连接缓存。[CONNECT_TO](https://curl.se/libcurl/c/CURLOPT_CONNECT_TO.html) 不改 TLS 名称或应用协议目标。[恢复](https://curl.se/libcurl/c/curl_easy_pause.html) 可能同步触发回调；应用回调和恢复都放在原生回调之外。[移除](https://curl.se/libcurl/c/curl_multi_remove_handle.html) 取消指定传输；`Multi.perform()` 结束后也先移除，再关闭 easy handle。
