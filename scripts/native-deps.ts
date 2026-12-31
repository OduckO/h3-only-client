import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { releaseVersion, type SourceRelease } from './source.ts'

type Run = (command: string, args: string[], cwd?: string) => void

export const buildUnix = async (prefix: string, source: SourceRelease, env: NodeJS.ProcessEnv, run: Run) => {
  env.MAKEFLAGS ??= '-j2'
  const openssl = releaseVersion(process.versions.openssl)
  const components = [
    ['openssl', openssl],
    ['nghttp3', source.nghttp3],
    ['ngtcp2', source.ngtcp2],
  ] as const
  for (const [name, version] of components) {
    const destination = join(prefix, 'deps', name)
    const flags = name === 'openssl' ? ['no-tests'] : []
    if (name === 'openssl' && env.H3_LIBC === 'musl') flags.push('no-async')
    run('bash', [`scripts/ci/build-${name}.sh`, version, destination, ...flags])
    env[`${name.toUpperCase()}_BUILD_FOLDER`] = join(destination, 'build', version)
  }
  env.PKG_CONFIG_PATH = components
    .map(([name, version]) => join(prefix, 'deps', name, 'build', version, 'lib/pkgconfig'))
    .join(':')
  // -I 优先于 runner 的 CPATH，避免混入 Homebrew 的 OpenSSL 头文件。
  env.CPPFLAGS = [
    ...components.map(([name, version]) => `-I${join(prefix, 'deps', name, 'build', version, 'include')}`),
    env.CPPFLAGS ?? '',
  ]
    .join(' ')
    .trim()

  const archive = join(prefix, 'downloads', `curl-${source.libcurl}`)
  await mkdir(archive, { recursive: true })
  const response = await fetch(
    `https://github.com/curl/curl/releases/download/curl-${source.libcurl.replaceAll('.', '_')}/curl-${source.libcurl}.tar.xz`,
    { signal: AbortSignal.timeout(120_000) },
  )
  assert.ok(response.ok, `libcurl source: ${response.status}`)
  const tarball = join(archive, 'source.tar.xz')
  await writeFile(tarball, Buffer.from(await response.arrayBuffer()), { flag: 'wx' })
  const directory = join(prefix, 'deps/libcurl/source', source.libcurl)
  await mkdir(directory, { recursive: true })
  run('tar', ['-xf', tarball, '-C', directory, '--strip-components=1', '--no-same-owner'])
  const destination = join(prefix, 'deps/libcurl/build', source.libcurl)
  run(
    'bash',
    [
      join(directory, 'configure'),
      `--prefix=${destination}`,
      '--enable-static',
      '--disable-shared',
      '--disable-manual',
      '--disable-docs',
      '--disable-ldap',
      '--disable-ldaps',
      `--with-openssl=${env.OPENSSL_BUILD_FOLDER}`,
      `--with-nghttp3=${env.NGHTTP3_BUILD_FOLDER}`,
      `--with-ngtcp2=${env.NGTCP2_BUILD_FOLDER}`,
      '--without-nghttp2',
      '--without-libpsl',
      '--without-libidn2',
      '--without-zlib',
      '--without-brotli',
      '--without-zstd',
      '--without-libssh2',
      '--without-libssh',
      '--without-gssapi',
      '--without-libgsasl',
    ],
    directory,
  )
  // curl configure 会把 -I 转成 -isystem；macOS 编译和安装都保留原始头文件优先级。
  const makeFlags = process.platform === 'darwin' ? [`CPPFLAGS=${env.CPPFLAGS}`, 'V=1'] : []
  run('make', ['-j2', ...makeFlags], directory)
  run('make', ['install', ...makeFlags], directory)
  env.npm_config_curl_config_bin = join(destination, 'bin/curl-config')
}
