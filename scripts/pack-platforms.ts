import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { targets } from '#internal/runtime'
import manifest from '../package.json' with { type: 'json' }
import { checkPack } from './check-pack.ts'

const cli = process.env.npm_execpath
assert.ok(cli, '请用 npm run pack:platforms 启动')
const output = resolve(process.argv[2] ?? '.cache/npm')
await checkPack(process.cwd())
await mkdir(output, { recursive: true })
const staging = await mkdtemp(join(output, 'stage-'))
const { name, version, description, engines, license, type, exports, types } = manifest
const imports: Record<string, string> = { '#internal/*': manifest.imports['#internal/*'] }
const optionalDependencies: Record<string, string> = {}

const pack = async (pkg: { name: string } & Record<string, unknown>, files: string[]) => {
  const cwd = join(staging, pkg.name)
  await mkdir(cwd)
  for (const file of [...files, 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    await cp(file, join(cwd, file), { recursive: true })
  }
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ ...pkg, version, license, engines }, null, 2))
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [cli, 'pack', '--pack-destination', output],
    { cwd },
  )
  console.log(stdout.trim())
}

try {
  for (const target of targets) {
    const pkg = `${name}-${target.replace(/-glibc$/, '-gnu')}`
    const [os, cpu, libc] = target.split('-')
    const binary = `prebuilds/${target}.node`
    optionalDependencies[pkg] = version
    imports[`#prebuild/${target}`] = `${pkg}/${version}`
    await pack(
      {
        name: pkg,
        description: `${name} (${target})`,
        os: [os],
        cpu: [cpu],
        libc: libc ? [libc] : undefined,
        exports: { [`./${version}`]: `./${binary}` },
      },
      [binary, `licenses/${target}`],
    )
  }
  await pack({ name, description, type, exports, imports, types, optionalDependencies }, [
    'dist',
    'docs/protocol.md',
    'README.md',
  ])
} finally {
  await rm(staging, { recursive: true, force: true })
}
