import { validateHeaderName, validateHeaderValue } from 'node:http'
import { isIP } from 'node:net'
import { check, HTTP3_ONLY, type Easy } from '#internal/native'
import type { Http3RequestOptions } from '#internal/types'

const forbiddenHeaders =
  /^(?:host|content-length|connection|keep-alive|proxy-connection|transfer-encoding|upgrade|http2-settings|trailer)$/i

export const resolveURL = (input: string | URL, base?: string): URL => {
  if (typeof input !== 'string' && !(input instanceof URL)) throw new TypeError('Expected a URL')
  const url = new URL(input, base)
  if (url.protocol !== 'https:') throw new TypeError('HTTP/3 requires HTTPS')
  if (url.username || url.password) throw new TypeError('URL credentials are not supported')
  return url
}

export const configureRequest = (
  easy: Easy,
  url: URL,
  options: Http3RequestOptions,
  trust: Buffer | string,
): void => {
  const { body, connectTo, method = body === undefined ? 'GET' : 'POST' } = options
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(method) || method === 'CONNECT') {
    throw new TypeError('Unsupported HTTP method')
  }
  if ((method === 'HEAD' || method === 'TRACE') && body !== undefined)
    throw new TypeError(`${method} cannot have a body`)

  const fields =
    options.headers &&
    Object.entries(options.headers).map(([name, raw]) => {
      validateHeaderName(name)
      validateHeaderValue(name, raw)
      const value = raw.replace(/^[ \t]+|[ \t]+$/g, '')
      if (
        forbiddenHeaders.test(name) ||
        (method === 'TRACE' && /^(?:authorization|proxy-authorization|cookie)$/i.test(name)) ||
        (name.toLowerCase() === 'te' && value.toLowerCase() !== 'trailers')
      ) {
        throw new TypeError(`Header not supported in HTTP/3 requests: ${name}`)
      }
      // libcurl 将 Name: 解释为删除字段，Name; 才会发送空值。
      return value ? `${name}: ${value}` : `${name};`
    })
  if (connectTo) {
    const originPort = Number(url.port || 443)
    const { address, port = originPort } = connectTo
    const family = isIP(address)
    if (!family || !Number.isInteger(port) || port < 1 || port > 65535)
      throw new TypeError('Invalid connectTo')
    const target = family === 6 ? `[${address}]` : address
    check(easy.setOpt('CONNECT_TO', [`${url.hostname}:${originPort}:${target}:${port}`]))
  }

  url.hash = ''
  check(easy.setOpt('URL', url.href))
  // URL.search 无法区分空查询与没有查询；libcurl 默认会省略末尾的问号。
  if (!url.search && url.href.endsWith('?')) check(easy.setOpt('REQUEST_TARGET', `${url.pathname}?`))
  check(easy.setOpt('HTTP_VERSION', HTTP3_ONLY))
  check(easy.setOpt('PROXY', ''))
  check(easy.setOpt('PIPEWAIT', true))
  check(easy.setOpt('SSL_VERIFYPEER', true))
  check(easy.setOpt('SSL_VERIFYHOST', 2))
  check(easy.setOpt('CAINFO_BLOB', trust))
  if (fields?.length) check(easy.setOpt('HTTPHEADER', fields))
  if (method === 'HEAD') check(easy.setOpt('NOBODY', true))
  check(easy.setOpt('CUSTOMREQUEST', method))
}
