import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { nativeTarget, targets } from '#internal/runtime'
import { checkPack } from '../../scripts/check-pack.ts'
import { startLoopback } from '../loopback.ts'
import { startRegistry } from './registry.ts'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../../', import.meta.url))

const cli = process.env.npm_execpath
assert.ok(cli, '请用 pnpm run test:pack 启动')
const pnpm = basename(cli).startsWith('pnpm')

test('从压缩包在空目录安装预构建，验证 ESM、声明和真实 HTTP/3', async t => {
  const temp = await mkdtemp(join(root, '.test-pack-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const supplied = process.env.H3_PACKAGE_TARBALL
  let tarball: string
  if (supplied) {
    tarball = resolve(root, supplied)
  } else {
    await run(process.execPath, [cli, 'pack', '--pack-destination', temp], { cwd: root })
    const [archive, extra] = (await readdir(temp)).filter(file => file.endsWith('.tgz'))
    assert.ok(archive && !extra, '应只生成一个 tgz')
    tarball = join(temp, archive)
  }
  t.diagnostic(
    `${supplied ? 'CI archive' : pnpm ? 'pnpm pack' : 'npm pack'} + ${pnpm ? 'pnpm add' : 'npm install'}`,
  )
  const { stdout } = await run('tar', ['-tzf', relative(root, tarball)], { cwd: root })
  const paths = stdout
    .trimEnd()
    .split(/\r?\n/)
    .map(path => {
      assert.ok(path.startsWith('package/'), path)
      return path.slice('package/'.length)
    })
  assert.equal(targets.length, 7)
  const binaries = targets.map(target => `prebuilds/${target}.node`)
  for (const path of paths) {
    if (!binaries.includes(path))
      assert.match(
        path,
        /^(?:dist\/(?!install\.)[\w-]+\.(?:js|d\.ts)|licenses\/(?:darwin-|linux-|win32-)[\w./-]+|docs\/protocol\.md|package\.json|LICENSE|README\.md|THIRD_PARTY_NOTICES\.md)$/,
      )
  }
  for (const path of [
    'dist/index.js',
    'dist/index.d.ts',
    'LICENSE',
    'README.md',
    'THIRD_PARTY_NOTICES.md',
    ...binaries,
  ]) {
    assert.ok(paths.includes(path), path)
  }
  t.diagnostic(`${tarball}: ${(await stat(tarball)).size} bytes, ${paths.length} files`)

  await consume(t, temp, tarball)
})

test('通过本机 registry 按名称安装，只下载主包和当前平台包', async t => {
  const temp = await mkdtemp(join(root, '.test-registry-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const supplied = process.env.H3_NPM_DIR
  const dir = supplied ? resolve(root, supplied) : join(temp, 'npm')
  if (!supplied)
    await run(process.execPath, ['--experimental-strip-types', 'scripts/pack-platforms.ts', dir], {
      cwd: root,
    })
  const registry = await startRegistry(dir)
  t.after(registry.close)
  await consume(t, temp, registry)
})

const consume = async (
  t: TestContext,
  temp: string,
  source: string | Awaited<ReturnType<typeof startRegistry>>,
) => {
  const registry = typeof source === 'string' ? undefined : source
  const spec = typeof source === 'string' ? source : source.spec
  const cwd = join(temp, 'consumer')
  await mkdir(cwd)
  assert.deepEqual(await readdir(cwd), [])
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const cache = join(temp, 'cache')
  const store = join(temp, 'store')
  const args = pnpm
    ? ['add', spec, '--store-dir', store, `--config.cache-dir=${cache}`, '--reporter=append-only']
    : ['install', spec, '--cache', cache, '--no-audit', '--no-fund']
  const mode = registry ? `--registry=${registry.url}/` : '--offline'
  await run(process.execPath, [cli, ...args, mode, '--ignore-scripts'], { cwd })
  const installed = await realpath(join(cwd, 'node_modules', 'h3-only-client'))
  if (registry) t.diagnostic(`${pnpm ? 'pnpm' : 'npm'} GET ${registry.check()}`)
  else await checkPack(installed)
  const entry = 'consumer.ts'
  await copyFile(new URL(entry, import.meta.url), join(cwd, entry))
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  const types = await run(
    process.execPath,
    [
      tsc,
      '--strict',
      '--noEmit',
      '--verbatimModuleSyntax',
      '--module',
      'NodeNext',
      '--target',
      'ES2024',
      '--types',
      'node',
      '--listFiles',
      entry,
    ],
    { cwd },
  )
  const declarations = types.stdout.split(/\r?\n/).map(path => resolve(cwd, path))
  assert.ok(declarations.includes(join(installed, 'dist', 'index.d.ts')))

  const server = await startLoopback()
  t.after(() => server.close())
  await writeFile(join(cwd, 'ca.pem'), server.ca)
  const result = await run(process.execPath, ['--experimental-strip-types', entry, String(server.port)], {
    cwd,
  })
  t.diagnostic(result.stdout.trim())
  if (!registry) return
  const modules = join(cwd, 'node_modules')
  const files = await readdir(modules, { recursive: true })
  const binaries = new Set<string>()
  for (const file of files) if (file.endsWith('.node')) binaries.add(await realpath(join(modules, file)))
  const [binary] = binaries
  assert.ok(binary && binaries.size === 1, [...binaries].join(', '))
  const platform = resolve(binary, '../..')
  await checkPack(platform, [nativeTarget()])
  await rename(platform, join(temp, 'omitted'))
  await copyFile(new URL('missing.ts', import.meta.url), join(cwd, 'missing.ts'))
  await run(process.execPath, ['--experimental-strip-types', 'missing.ts', nativeTarget()], { cwd })
}
