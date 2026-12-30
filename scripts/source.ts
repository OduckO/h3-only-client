import assert from 'node:assert/strict'

export const releaseVersion = (value: unknown): string => {
  assert.ok(
    typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value),
    '需要正式版本',
  )
  return value
}

export const releaseCommit = (refs: string, version: string): string => {
  const values = new Map(
    refs
      .trim()
      .split(/\r?\n/)
      .map(line => {
        const [commit, ref] = line.split('\t')
        return [ref, commit]
      }),
  )
  const commit = values.get(`refs/tags/v${version}^{}`) ?? values.get(`refs/tags/v${version}`)
  assert.ok(commit && /^[0-9a-f]{40}$/.test(commit), '正式版本标签缺少有效的源码提交')
  return commit
}

export const nativeVersions = (workflow: string, script: string) => {
  const libcurl = releaseVersion(workflow.match(/^\s*LATEST_LIBCURL_RELEASE:\s*([^\s#]+)\s*$/m)?.[1])
  // curl/curl#24061：旧版可能在未知长度上传结束时漏发 FIN。
  const minimum = '8.24.0'
  return {
    libcurl: libcurl.localeCompare(minimum, 'en', { numeric: true }) < 0 ? minimum : libcurl,
    nghttp3: releaseVersion(script.match(/^\s*NGHTTP3_RELEASE=\$\{NGHTTP3_RELEASE:-([^}]+)\}/m)?.[1]),
    ngtcp2: releaseVersion(script.match(/^\s*NGTCP2_RELEASE=\$\{NGTCP2_RELEASE:-([^}]+)\}/m)?.[1]),
  }
}

export interface SourceRelease {
  readonly version: string
  readonly commit: string
  readonly libcurl: string
  readonly nghttp3: string
  readonly ngtcp2: string
}
