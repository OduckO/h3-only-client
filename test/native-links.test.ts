import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkWindowsImports } from '../scripts/native-links.ts'

const image = (library: string): Buffer => {
  const binary = Buffer.alloc(4096)
  binary.write('MZ')
  binary.writeUInt32LE(128, 0x3c)
  binary.write('PE\0\0', 128)
  binary.writeUInt16LE(1, 134)
  binary.writeUInt16LE(240, 148)
  binary.writeUInt16LE(0x20b, 152)
  binary.writeUInt32LE(0x1100, 152 + 112 + 8)
  binary.writeUInt32LE(0x1200, 152 + 112 + 13 * 8)
  binary.writeUInt32LE(0x1000, 392 + 8)
  binary.writeUInt32LE(0x1000, 392 + 12)
  binary.writeUInt32LE(0x1000, 392 + 16)
  binary.writeUInt32LE(1024, 392 + 20)
  binary.writeUInt32LE(0x1150, 1280 + 12)
  binary.write(library, 1360)
  binary.writeUInt32LE(1, 1536)
  binary.writeUInt32LE(0x1250, 1536 + 4)
  binary.write('node.exe', 1616)
  return binary
}

test('Windows 导入检查读取普通与延迟导入，不要求额外 VC 运行库', () => {
  assert.deepEqual(checkWindowsImports(image('KERNEL32.dll')), ['KERNEL32.dll', 'node.exe'])
  for (const library of ['MSVCP140.dll', 'VCRUNTIME140.dll', 'VCRUNTIME140_1.dll', 'CONCRT140.dll']) {
    assert.throws(() => checkWindowsImports(image(library)), /C\+\+ runtime/)
  }
  const delayed = image('KERNEL32.dll')
  delayed.write('VCRUNTIME140_1.dll', 1616)
  assert.throws(() => checkWindowsImports(delayed), /C\+\+ runtime/)
})

test('损坏或非 PE64 原生件不能通过打包依赖检查', () => {
  assert.throws(() => checkWindowsImports(Buffer.alloc(128)))
  const binary = image('KERNEL32.dll')
  binary.writeUInt16LE(0x10b, 152)
  assert.throws(() => checkWindowsImports(binary))
})
