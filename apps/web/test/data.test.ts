import assert from 'node:assert/strict'
import test from 'node:test'
import type { Note, Quota } from '@nota/contracts'
import { RequestError, api, describe, matches, mergeSnapshot, pendingFor, timestamp } from '../src/data'

const note: Note = {
  requestId: 'pending-1', mode: 'ai', text: '明天下午提醒我取快递', timeZone: 'Asia/Shanghai',
  createdAt: '2027-01-06T02:00:00Z', status: 'completed', summary: '安排取件', suggestions: [],
  pendingReminder: '取快递', actions: [], error: null,
}
const quota: Quota = { remaining: 9, used: 1, reserved: 0, limit: 10, resetAt: '2027-01-07T00:00:00+08:00' }

test('补齐提醒时间后重放结果仍只有一条便签、一条提醒', () => {
  const dueAt = '2027-01-07T07:00:00Z'
  const action = { id: 'a', requestId: note.requestId, kind: 'reminder' as const, title: '取快递', dueAt }
  const confirmed = { note: { ...note, pendingReminder: null, actions: [action] }, quota }
  const feed = mergeSnapshot(null, { note, quota })
  const result = mergeSnapshot(mergeSnapshot(feed, confirmed), confirmed)
  assert.deepEqual(result.actions, [action])
  assert.deepEqual(result.notes, [confirmed.note])
  assert.equal(result.quota.remaining, 9)
  assert.match(timestamp(dueAt, 'Asia/Shanghai'), /15:00/)
  assert.equal(matches(note, ' 取件 '), true)
  assert.equal(matches(note, '合同'), false)
})

test('刷新后仅原账号可恢复未完成请求，切换账号会移除旧缓存', () => {
  let raw: string | null = JSON.stringify({ user: 'alpha', input: note })
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: () => raw, removeItem: () => { raw = null }
  } })
  try {
    assert.equal(pendingFor('alpha')?.requestId, note.requestId)
    assert.equal(pendingFor('beta'), undefined)
    assert.equal(raw, null)
  } finally {
    Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
})

test('额度用完保留服务器返回的重置时间，提示可以仅保存', async t => {
  const limit = { ...quota, used: 10, remaining: 0 }
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 'QUOTA_EXCEEDED', message: '已达上限', quota: limit
  }, { status: 429 }))
  await assert.rejects(api('test').submit(note), error => {
    assert.ok(error instanceof RequestError)
    assert.match(describe(error), /仅保存/)
    assert.deepEqual(error.body.quota, limit)
    return true
  })
})
