import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { buildUnix } from '../scripts/native-deps.ts'
import type { SourceRelease } from '../scripts/source.ts'

test('libcurl 构建优先使用自建依赖头文件，并保留已有预处理选项', async t => {
  const prefix = await mkdtemp(resolve('.test-native-deps-'))
  t.after(() => rm(prefix, { recursive: true, force: true }))
  t.mock.method(globalThis, 'fetch', async () => new Response('source archive'))
  const source: SourceRelease = {
    version: '5.2.0',
    commit: 'a'.repeat(40),
    libcurl: '8.17.0',
    nghttp3: '1.12.0',
    ngtcp2: '1.17.0',
  }
  const env: NodeJS.ProcessEnv = { CPATH: '/usr/local/include', CPPFLAGS: '-DH3_BUILD_FLAG=1' }
  const includes = (
    [
      ['openssl', process.versions.openssl],
      ['nghttp3', source.nghttp3],
      ['ngtcp2', source.ngtcp2],
    ] as const
  ).map(([name, version]) => `-I${join(prefix, 'deps', name, 'build', version, 'include')}`)
  let configured = false
  await buildUnix(prefix, source, env, (command, args) => {
    if (command === 'bash' && args[0]?.endsWith('configure')) {
      configured = true
      assert.equal(env.CPPFLAGS, `${includes.join(' ')} -DH3_BUILD_FLAG=1`)
      assert.equal(env.CPATH, '/usr/local/include')
    }
  })
  assert.equal(configured, true)
})
