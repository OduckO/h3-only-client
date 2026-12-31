import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'
import manifestRoot from '../../package.json' with { type: 'json' }
import { nativeTarget, targets } from '#internal/runtime'

const run = promisify(execFile)

export const startRegistry = async (dir: string) => {
  const { name, version } = manifestRoot
  const packages = targets.map(target => `${name}-${target.replace(/-glibc$/, '-gnu')}`)
  const expected = Object.fromEntries(packages.map(pkg => [pkg, version]))
  const files = (await readdir(dir)).filter(file => file.endsWith('.tgz'))
  assert.deepEqual(files.sort(), [name, ...packages].map(pkg => `${pkg}-${version}.tgz`).sort())
  const routes = new Map<string, Buffer | string>()
  const downloads: string[] = []
  const server = createServer(({ url = '' }, res) => {
    const data = routes.get(url)
    if (!data) return res.writeHead(404).end('{}')
    if (Buffer.isBuffer(data)) downloads.push(url)
    res.setHeader('content-type', typeof data === 'string' ? 'application/json' : 'application/octet-stream')
    res.end(data)
  })
  const archives = await Promise.all(
    files.map(async file => {
      const { stdout } = await run('tar', ['-xOzf', file, 'package/package.json'], { cwd: dir })
      const manifest = JSON.parse(stdout)
      assert.equal(file, `${manifest.name}-${version}.tgz`)
      assert.equal(manifest.version, version)
      assert.equal(manifest.scripts, undefined)
      assert.equal(manifest.dependencies, undefined)
      const listing = await run('tar', ['-tzf', file], { cwd: dir })
      const paths = listing.stdout.trimEnd().split(/\r?\n/)
      for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) assert.ok(paths.includes(`package/${path}`))
      if (manifest.name === name) {
        assert.deepEqual(manifest.optionalDependencies, expected)
        assert.ok(paths.includes('package/README.md'))
        assert.ok(paths.every(path => !path.endsWith('.node') && !path.startsWith('package/licenses/')))
      } else {
        const target = targets[packages.indexOf(manifest.name)]
        assert.ok(target)
        const [os, cpu, libc] = target.split('-')
        assert.deepEqual(manifest.os, [os])
        assert.deepEqual(manifest.cpu, [cpu])
        assert.deepEqual(manifest.libc, libc ? [libc] : undefined)
        assert.deepEqual(
          paths.filter(path => path.endsWith('.node')),
          [`package/prebuilds/${target}.node`],
        )
        assert.ok(paths.includes(`package/licenses/${target}/source.json`))
        assert.ok(
          paths.every(
            path => !path.startsWith('package/licenses/') || path.startsWith(`package/licenses/${target}/`),
          ),
        )
      }
      const data = await readFile(join(dir, file))
      const integrity = `sha512-${createHash('sha512').update(data).digest('base64')}`
      return { manifest, data, integrity, path: `/${manifest.name}/-/${file}` }
    }),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}`
  for (const { manifest, data, integrity, path } of archives) {
    const dist = { tarball: url + path, integrity }
    routes.set(path, data)
    routes.set(
      `/${manifest.name}`,
      JSON.stringify({
        name: manifest.name,
        'dist-tags': { latest: version },
        time: { [version]: '2020-01-01T00:00:00.000Z' },
        versions: { [version]: { ...manifest, dist } },
      }),
    )
  }
  return {
    url,
    spec: `${name}@${version}`,
    close: () => {
      server.close()
    },
    check: () => {
      const pkg = packages[targets.indexOf(nativeTarget())]
      assert.deepEqual(downloads.sort(), [name, pkg].map(id => `/${id}/-/${id}-${version}.tgz`).sort())
      const bytes = downloads.reduce((sum, path) => sum + (routes.get(path)?.length ?? 0), 0)
      return `${downloads.join(', ')}: ${bytes} bytes`
    },
  }
}
