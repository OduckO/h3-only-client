import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { nativeVersions, releaseCommit, releaseVersion } from './source.ts'

const response = await fetch('https://registry.npmjs.org/node-libcurl/latest', {
  signal: AbortSignal.timeout(30_000),
})
assert.ok(response.ok, `npm registry: ${response.status}`)
const manifest: unknown = await response.json()
assert.ok(typeof manifest === 'object' && manifest !== null && 'version' in manifest)
const version = releaseVersion(manifest.version)
const { stdout } = await promisify(execFile)(
  'git',
  [
    '-c',
    'credential.helper=',
    '-c',
    'core.askPass=',
    'ls-remote',
    '--tags',
    'https://github.com/JCMais/node-libcurl.git',
    `refs/tags/v${version}`,
    `refs/tags/v${version}^{}`,
  ],
  { timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
)
const commit = releaseCommit(stdout, version)
const [workflow, script] = await Promise.all(
  ['.github/workflows/reusable-config.yaml', 'scripts/ci/build.sh'].map(async file => {
    const response = await fetch(`https://raw.githubusercontent.com/JCMais/node-libcurl/${commit}/${file}`, {
      signal: AbortSignal.timeout(30_000),
    })
    assert.ok(response.ok, `${file}: ${response.status}`)
    return response.text()
  }),
)
assert.ok(workflow !== undefined && script !== undefined)
const source = { version, commit, ...nativeVersions(workflow, script) }
await mkdir('.cache', { recursive: true })
await writeFile('.cache/source.json', JSON.stringify(source, null, 2) + '\n')
if (process.env.GITHUB_OUTPUT) {
  await appendFile(
    process.env.GITHUB_OUTPUT,
    Object.entries(source)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  )
}
console.log(JSON.stringify(source))
