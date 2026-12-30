import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import * as api from 'h3-only-client'

test('只公开 ESM 入口和类型，安装不执行脚本', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.engines.node, '^22.20.0 || ^24.5.0 || ^26.0.0')
  assert.deepEqual(manifest.exports, { '.': { types: './dist/index.d.ts', import: './dist/index.js' } })
  assert.deepEqual(Object.keys(api), ['Http3Error', 'createHttp3Client', 'isHttp3Supported'])
  for (const hook of ['preinstall', 'install', 'postinstall']) assert.ok(!(hook in manifest.scripts), hook)
  const bridges = ['__libcurlCurlEasyError', '__libcurlTls']
  const before = bridges.map(key => Object.getOwnPropertyDescriptor(globalThis, key))
  assert.equal(api.isHttp3Supported(), true)
  assert.deepEqual(
    bridges.map(key => Object.getOwnPropertyDescriptor(globalThis, key)),
    before,
  )
})

test('源码、声明和 ESM 产物不使用 CommonJS 或 .js 导入说明符', async () => {
  for (const folder of ['src', 'dist', 'test', 'examples', 'scripts']) {
    const base = new URL(`../${folder}/`, import.meta.url)
    for (const file of await readdir(base, { recursive: true })) {
      if (!/\.[cm]?[jt]s$/.test(file)) continue
      const path = `${folder}/${file}`
      if (folder !== 'dist') assert.match(file, /\.ts$/, path)
      const source = await readFile(new URL(file, base), 'utf8')
      assert.doesNotMatch(source, /\bcreateRequire\b|\brequire\s*\(/, path)
      assert.doesNotMatch(source, /\b(?:from|import)\s*\(?\s*['"][^'"]+\.js['"]/, path)
    }
  }
})
