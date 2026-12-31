import { arch, platform, report } from 'node:process'

export const targets = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64-glibc',
  'linux-x64-glibc',
  'linux-x64-musl',
  'win32-arm64',
  'win32-x64',
]

export const nativeTarget = (): string => {
  let target = `${platform}-${arch}`
  if (platform === 'linux') {
    const previous = report.excludeEnv
    report.excludeEnv = true
    try {
      const { header } = report.getReport() as { header: { glibcVersionRuntime?: string } }
      target += header.glibcVersionRuntime ? '-glibc' : '-musl'
    } finally {
      report.excludeEnv = previous
    }
  }
  if (!targets.includes(target))
    throw new Error(`No HTTP/3 prebuilt for ${target}. Supported: ${targets.join(', ')}`)
  return target
}

// 同一 Node ABI 也可能导出不同的 OpenSSL 符号。旧版 Windows 在 dlopen 时会直接退出。
export const assertRuntime = ({ node, openssl }: Pick<NodeJS.ProcessVersions, 'node' | 'openssl'>): void => {
  const [major, minor] = node.split('.')
  const supported =
    (major === '22' && Number(minor) >= 20) || (major === '24' && Number(minor) >= 5) || major === '26'
  const [sslMajor, sslMinor] = openssl.split('.')
  if (!supported || sslMajor !== '3' || Number(sslMinor) < 5) {
    throw new Error(
      `No compatible HTTP/3 prebuilt for Node ${node} (OpenSSL ${openssl}). Use Node ^22.20.0, ^24.5.0 or ^26.0.0 with OpenSSL 3.5 or newer 3.x.`,
    )
  }
}
