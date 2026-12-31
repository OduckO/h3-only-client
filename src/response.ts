/** libcurl 按行交付解码后的字段，可能包含 1xx 响应和尾部字段。 */
export class ResponseHeaders {
  #headers?: Headers
  #inFields = false

  get headers(): Headers {
    return (this.#headers ??= new Headers())
  }

  append(line: string): void {
    if (line.startsWith('HTTP/')) {
      this.#headers = undefined
      this.#inFields = true
    } else if (line === '\r\n') {
      this.#inFields = false
    } else if (this.#inFields) {
      const colon = line.indexOf(':')
      if (colon > 0) this.headers.append(line.slice(0, colon), line.slice(colon + 1))
    }
  }
}
