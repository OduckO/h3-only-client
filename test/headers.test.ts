import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ResponseHeaders } from '#internal/response'

test('只保留最终响应头，合并重复字段，分开 Set-Cookie，不混入尾部字段', () => {
  const response = new ResponseHeaders()
  for (const line of [
    'HTTP/3 103',
    'link: </early>',
    '',
    'HTTP/3 200',
    'x-repeat: one',
    'x-repeat: two',
    'set-cookie: a=1',
    'set-cookie: b=2',
    '',
    'x-trailer: end',
    '',
  ])
    response.append(`${line}\r\n`)
  assert.equal(response.headers.has('link'), false)
  assert.equal(response.headers.has('x-trailer'), false)
  assert.equal(response.headers.get('x-repeat'), 'one, two')
  assert.deepEqual(response.headers.getSetCookie(), ['a=1', 'b=2'])
})
