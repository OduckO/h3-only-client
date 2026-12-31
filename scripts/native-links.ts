import assert from 'node:assert/strict'

const machines: Record<string, number> = { 'win32-x64': 0x8664, 'win32-arm64': 0xaa64 }

export const checkWindowsImports = (binary: Buffer, target: string): string[] => {
  assert.equal(binary.toString('ascii', 0, 2), 'MZ', '需要 PE64 原生件')
  const nt = binary.readUInt32LE(0x3c)
  assert.equal(binary.readUInt32LE(nt), 0x4550, '无效 PE 签名')
  assert.equal(binary.readUInt16LE(nt + 4), machines[target], `${target}: PE 架构不匹配`)
  const optional = nt + 24
  assert.equal(binary.readUInt16LE(optional), 0x20b, '需要 PE64 可选头')
  const start = optional + binary.readUInt16LE(nt + 20)
  const sections = Array.from({ length: binary.readUInt16LE(nt + 6) }, (_, index) => {
    const offset = start + index * 40
    return {
      rva: binary.readUInt32LE(offset + 12),
      size: Math.max(binary.readUInt32LE(offset + 8), binary.readUInt32LE(offset + 16)),
      offset: binary.readUInt32LE(offset + 20),
    }
  })
  const position = (rva: number): number => {
    const section = sections.find(section => rva >= section.rva && rva < section.rva + section.size)
    assert.ok(section, `无法定位导入表 RVA ${rva}`)
    return section.offset + rva - section.rva
  }
  const imports: string[] = []
  for (const [index, stride, nameOffset] of [
    [1, 20, 12],
    [13, 32, 4],
  ] as const) {
    const rva = binary.readUInt32LE(optional + 112 + index * 8)
    if (!rva) continue
    for (
      let cursor = position(rva);
      !binary.subarray(cursor, cursor + stride).every(byte => byte === 0);
      cursor += stride
    ) {
      if (index === 13) assert.equal(binary.readUInt32LE(cursor), 1, '需要 RVA 格式的延迟导入')
      const offset = position(binary.readUInt32LE(cursor + nameOffset))
      const end = binary.indexOf(0, offset)
      assert.ok(end >= offset, 'DLL 名称缺少结束符')
      const name = binary.toString('ascii', offset, end)
      assert.ok(!/^(?:msvcp|vcruntime|concrt)\d/i.test(name), `Extra C++ runtime DLL required: ${name}`)
      imports.push(name)
    }
  }
  return imports
}
