import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { buildUnix } from '../scripts/native-deps.ts'
import type { SourceRelease } from '../scripts/source.ts'

for (const platform of ['darwin', 'linux'] as const) {
  test(`${platform} libcurl 的构建参数保留自建头文件顺序和已有预处理选项`, async t => {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: platform })
    t.after(() => Object.defineProperty(process, 'platform', { value: original }))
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
    const env: NodeJS.ProcessEnv = {
      CPATH: '/usr/local/include',
      CPPFLAGS: '-DH3_BUILD_FLAG=1',
      H3_LIBC: platform === 'linux' ? 'musl' : 'glibc',
    }
    const includes = (
      [
        ['openssl', process.versions.openssl],
        ['nghttp3', source.nghttp3],
        ['ngtcp2', source.ngtcp2],
      ] as const
    ).map(([name, version]) => `-I${join(prefix, 'deps', name, 'build', version, 'include')}`)
    const cppflags = `${includes.join(' ')} -DH3_BUILD_FLAG=1`
    const makeCommands: string[][] = []
    let opensslFlags: string[] | undefined
    let configured = false
    await buildUnix(prefix, source, env, (command, args) => {
      if (args[0] === 'scripts/ci/build-openssl.sh') {
        assert.equal(env.MAKEFLAGS, '-j2')
        opensslFlags = args.slice(3)
      }
      if (command === 'bash' && args[0]?.endsWith('configure')) {
        configured = true
        assert.equal(env.CPPFLAGS, cppflags)
        assert.equal(env.CPATH, '/usr/local/include')
      }
      if (command === 'make') makeCommands.push(args)
    })
    assert.deepEqual(opensslFlags, platform === 'linux' ? ['no-tests', 'no-async'] : ['no-tests'])
    assert.equal(configured, true)
    const overrides = platform === 'darwin' ? [`CPPFLAGS=${cppflags}`, 'V=1'] : []
    assert.deepEqual(makeCommands, [
      ['-j2', ...overrides],
      ['install', ...overrides],
    ])
  })
}
