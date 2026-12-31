import assert from 'node:assert/strict'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { targets } from '#internal/runtime'
import { checkWindowsImports } from './native-links.ts'
import type { SourceRelease } from './source.ts'

export const checkPack = async (root: string, platforms = targets): Promise<void> => {
  const files = await readdir(join(root, 'prebuilds'))
  const expected = platforms.map(target => `${target}.node`)
  assert.deepEqual(
    files.filter(file => file.endsWith('.node')).sort(),
    expected.toSorted(),
    '预构建目标不匹配',
  )
  let commonSource: SourceRelease | undefined
  for (const target of platforms) {
    const folder = join(root, 'licenses', target)
    const source: SourceRelease = JSON.parse(await readFile(join(folder, 'source.json'), 'utf8'))
    commonSource ??= source
    assert.deepEqual(source, commonSource, `${target}: 原生源码配置不一致`)
    const required = ['node-libcurl/LICENSE', 'node-addon-api.LICENSE.md']
    const windows = target.startsWith('win32-')
    if (windows) {
      required.push('node-gyp.LICENSE', 'sfparse.COPYING')
      for (const name of ['curl', 'nghttp3', 'ngtcp2', 'openssl', 'zlib'])
        required.push(`dependencies/${name}/copyright`)
    } else {
      const [openssl] = await readdir(join(folder, 'dependencies/openssl/source'))
      required.push(
        `dependencies/openssl/source/${openssl}/LICENSE.txt`,
        `dependencies/libcurl/source/${source.libcurl}/COPYING`,
        `dependencies/ngtcp2/source/${source.ngtcp2}/COPYING`,
        `dependencies/nghttp3/source/${source.nghttp3}/COPYING`,
        `dependencies/nghttp3/source/${source.nghttp3}/lib/sfparse/COPYING`,
      )
    }
    const binary = join(root, 'prebuilds', `${target}.node`)
    for (const path of [binary, ...required.map(file => join(folder, file))]) {
      const info = await lstat(path)
      assert.ok(info.isFile() && info.size > 0, path)
    }
    if (windows) checkWindowsImports(await readFile(binary), target)
  }
}

if (import.meta.main) await checkPack(process.cwd())
