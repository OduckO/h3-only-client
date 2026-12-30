import { createReadStream } from 'node:fs'
import { createHttp3Client } from 'h3-only-client'

const [, , url, file] = process.argv
if (!url || !file) throw new Error('用法：stream.ts <HTTPS 地址> <待上传文件>')

const client = createHttp3Client()
const signal = AbortSignal.timeout(30_000)
const body = createReadStream(file, { signal })
try {
  const response = await client.request({
    url,
    method: 'PUT',
    signal,
    body,
    onData: chunk =>
      new Promise<void>((resolve, reject) => {
        process.stdout.write(chunk, error => (error ? reject(error) : resolve()))
      }),
  })
  console.error(`HTTP/${response.httpVersion} ${response.status}`)
} finally {
  body.destroy()
  client.close()
}
