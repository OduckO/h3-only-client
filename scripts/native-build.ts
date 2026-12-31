import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { nativeTarget } from '../src/runtime.ts'
import { buildUnix } from './native-deps.ts'
import { checkWindowsImports } from './native-links.ts'
import type { SourceRelease } from './source.ts'

const root = process.cwd()
const upstream = resolve('.cache/upstream')
const prefix = resolve('.cache/native-deps')
const source: SourceRelease = JSON.parse(await readFile('.cache/source.json', 'utf8'))
const target = nativeTarget()
const windows = process.platform === 'win32'
const env: NodeJS.ProcessEnv = {
  ...process.env,
  COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
  FORCE_REBUILD: 'false',
  H3_LIBC: target.endsWith('musl') ? 'musl' : 'glibc',
  CFLAGS: process.platform === 'darwin' ? '-fPIC -mmacosx-version-min=13.0' : '-fPIC',
  ...(process.platform === 'darwin' ? { MACOSX_DEPLOYMENT_TARGET: '13.0' } : {}),
  VCPKG_ROOT: join(upstream, 'vcpkg'),
  VCPKG_DISABLE_METRICS: '1',
  NODE_LIBCURL_VCPKG_INSTALLED_ROOT: join(prefix, 'vcpkg'),
  NODE_LIBCURL_POSTINSTALL_SKIP_CLEANUP: 'true',
  npm_config_node_libcurl_cpp_std: 'c++20',
  npm_config_build_from_source: 'true',
  npm_config_curl_static_build: 'true',
  npm_config_macos_universal_build: 'false',
  npm_config_enable_thin_lto: 'false',
  npm_config_enable_lto: 'false',
}
const run = (command: string, args: string[], cwd = upstream): void => {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: windows && command === 'corepack',
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, `${command} ${args.join(' ')}: ${result.signal ?? result.status}`)
}

// 安装上游的开发依赖，但不执行 preinstall/install/postinstall 或二进制下载回退。
run('corepack', ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'])
if (windows) {
  const path = join(upstream, 'vcpkg.template.json')
  const template: Record<string, unknown> = JSON.parse(await readFile(path, 'utf8'))
  template.dependencies = [
    { name: 'curl', 'version>=': source.libcurl, 'default-features': false, features: ['http3', 'openssl'] },
  ]
  // 各平台使用同一组依赖版本，保留上游按 Node 选择 OpenSSL 的约束。
  assert.ok(Array.isArray(template.overrides), '上游 vcpkg overrides 配置已改变')
  template.overrides.push(
    { name: 'curl', version: source.libcurl },
    { name: 'nghttp3', version: source.nghttp3 },
    { name: 'ngtcp2', version: source.ngtcp2 },
  )
  await writeFile(path, JSON.stringify(template, null, 2))
  // vcpkg 与 addon 都用 /MT，避免安装者再补 MSVCP/VCRUNTIME DLL。
  for (const [file, before, after] of [
    ['scripts/vcpkg-common.js', '-windows-static-md', '-windows-static'],
    ['binding.gyp', "'RuntimeLibrary': 2", "'RuntimeLibrary': 0"],
  ] as const) {
    const path = join(upstream, file)
    const text = await readFile(path, 'utf8')
    assert.ok(text.includes(before), `${file}: 上游静态运行库配置已改变`)
    await writeFile(path, text.replaceAll(before, after))
  }
  run('cmd', ['/d', '/c', 'vcpkg\\bootstrap-vcpkg.bat', '-disableMetrics'])
  run(process.execPath, ['scripts/vcpkg-setup.js'])
} else {
  await buildUnix(prefix, source, env, run)
}
run(process.execPath, [
  'node_modules/@mapbox/node-pre-gyp/bin/node-pre-gyp',
  'rebuild',
  '--build-from-source',
])
const binary = join(upstream, 'lib/binding/node_libcurl.node')
assert.ok((await stat(binary)).size > 0, '源码构建没有生成原生扩展')
if (windows) {
  console.log('Windows imports:', checkWindowsImports(await readFile(binary), target).join(', '))
} else if (process.platform === 'darwin') {
  const result = spawnSync('otool', ['-L', binary], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  for (const line of result.stdout
    .split('\n')
    .slice(1)
    .filter(line => line.trim())) {
    assert.match(line.trim(), /^\/(?:usr\/lib|System\/Library)\//, '依赖了非系统动态库')
  }
} else {
  run('readelf', ['-d', '-V', binary])
}
await mkdir('prebuilds', { recursive: true })
await copyFile(binary, `prebuilds/${target}.node`, constants.COPYFILE_EXCL)

const notices = join(root, 'licenses', target)
await mkdir(join(notices, 'node-libcurl'), { recursive: true })
await copyFile(join(upstream, 'LICENSE'), join(notices, 'node-libcurl/LICENSE'))
await copyFile(join(root, '.cache/source.json'), join(notices, 'source.json'))
const modules = join(upstream, 'node_modules')
await copyFile(join(modules, 'node-addon-api/LICENSE.md'), join(notices, 'node-addon-api.LICENSE.md'))
if (windows) {
  await copyFile(join(modules, 'node-gyp/LICENSE'), join(notices, 'node-gyp.LICENSE'))
  // vcpkg 只安装 nghttp3 自身的 copyright，sfparse 的原文留在构建树中。
  const sources = join(upstream, 'vcpkg/buildtrees/nghttp3/src')
  const folder = (await readdir(sources)).find(name => name.startsWith(`v${source.nghttp3}-`))
  assert.ok(folder, '未找到本次构建的 nghttp3 源码')
  await copyFile(join(sources, folder, 'lib/sfparse/COPYING'), join(notices, 'sfparse.COPYING'))
}
const dependencies = windows
  ? join(prefix, 'vcpkg', `${process.arch}-windows-static/share`)
  : join(prefix, 'deps')
let copied = 0
for (const entry of await readdir(dependencies, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/^(?:COPYING|LICENSE|NOTICE|copyright)(?:[._-].*)?$/i.test(entry.name)) continue
  const path = join(entry.parentPath, entry.name)
  if (!windows && !relative(dependencies, path).split(sep).includes('source')) continue
  const destination = join(notices, 'dependencies', relative(dependencies, path))
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(path, destination)
  copied++
}
assert.ok(copied > 0, '依赖许可文件未收集')
console.log(`${target}: node-libcurl ${source.version}, ${source.commit}, ${copied} dependency notices`)
