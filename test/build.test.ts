import assert from 'node:assert/strict'
import { test } from 'node:test'
import { targets } from '#internal/runtime'
import { nativeVersions, releaseCommit, releaseVersion } from '../scripts/source.ts'

test('Windows 预构建目标覆盖 x64 和 ARM64', () => {
  assert.ok(targets.includes('win32-x64'))
  assert.ok(targets.includes('win32-arm64'))
})

test('维护端只接受正式版本，不让版本文本进入 shell 或输出文件', () => {
  assert.equal(releaseVersion('5.2.0'), '5.2.0')
  for (const value of ['5.3.0-rc.1', 'v5.2.0', '5.2', '5.2.0\ncommit=bad', '5.2.0;exit', 5, null]) {
    assert.throws(() => releaseVersion(value))
  }
})

test('源码使用正式标签对应的提交，注解标签使用 peeled commit', () => {
  const tag = 'a'.repeat(40)
  const commit = 'b'.repeat(40)
  const refs = `${tag}\trefs/tags/v5.2.0\n${commit}\trefs/tags/v5.2.0^{}\n`
  assert.equal(releaseCommit(refs, '5.2.0'), commit)
  assert.equal(releaseCommit(`${commit}\trefs/tags/v5.2.0\n`, '5.2.0'), commit)
  for (const refs of ['', `${commit}\tHEAD`, `${commit}\trefs/tags/v5.1.0`, 'invalid\trefs/tags/v5.2.0']) {
    assert.throws(() => releaseCommit(refs, '5.2.0'))
  }
})

test('libcurl 至少包含 HTTP/3 上传 EOF 修复，保留上游更高版本', () => {
  const workflow = 'env:\n  LATEST_LIBCURL_RELEASE: 8.17.0\n'
  const script = 'NGHTTP3_RELEASE=${NGHTTP3_RELEASE:-1.12.0}\nNGTCP2_RELEASE=${NGTCP2_RELEASE:-1.17.0}\n'
  assert.deepEqual(nativeVersions(workflow, script), {
    libcurl: '8.24.0',
    nghttp3: '1.14.0',
    ngtcp2: '1.19.0',
  })
  assert.equal(nativeVersions(workflow.replace('8.17.0', '8.9.0'), script).libcurl, '8.24.0')
  const newer = script.replace('1.12.0', '1.15.0').replace('1.17.0', '1.20.0')
  assert.deepEqual(nativeVersions(workflow.replace('8.17.0', '8.25.0'), newer), {
    libcurl: '8.25.0',
    nghttp3: '1.15.0',
    ngtcp2: '1.20.0',
  })
  assert.throws(() => nativeVersions('', script))
  assert.throws(() => nativeVersions(workflow, ''))
  assert.throws(() => nativeVersions(workflow.replace('8.17.0', '8.18.0-rc1'), script))
})
