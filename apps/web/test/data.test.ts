import assert from 'node:assert/strict'
import test from 'node:test'
import type { Note, Quota } from '@nota/contracts'
import { RequestError, api, describe, matches, mergeSnapshot, observeRun, pendingFor, requestFor, timestamp } from '../src/data'
import { speechError, transcript } from '../src/dictation'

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

test('历史问答仅在同一内容与模式重试时沿用原 ID 和时区', () => {
  const original = { mode: 'ask' as const, text: '上次张总的报价？', timeZone: 'Europe/Lisbon', requestId: 'one' }
  assert.equal(requestFor(original, 'ask', original.text + ' '), original)
  assert.notEqual(requestFor(original, 'ai', original.text).requestId, 'one')
  assert.notEqual(requestFor(original, 'ask', '上次会议的时间？').requestId, 'one')
})

test('轮询只显示实际返回的进度，收到终态即停止', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  let calls = 0
  const received: string[] = []
  const stop = observeRun(async () => {
    calls++
    const progress = [{ tool: 'search_history' as const, state: calls === 1 ? 'running' as const : 'succeeded' as const }]
    return { note: { ...note, status: calls === 1 ? 'processing' : 'completed', progress }, quota }
  }, s => received.push(s.note.progress![0].state), err => assert.fail(String(err)))
  assert.deepEqual(received, [])
  t.mock.timers.tick(700)
  await Promise.resolve()
  assert.deepEqual(received, ['running'])
  t.mock.timers.tick(700)
  await Promise.resolve()
  t.mock.timers.tick(5000)
  assert.deepEqual(received, ['running', 'succeeded'])
  assert.equal(calls, 2)
  stop()
})

test('轮询没有重叠请求，退出时中断未完成的请求并丢弃迟到结果', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  type Snapshot = { note: Note, quota: Quota }
  let resolve!: (value: Snapshot) => void
  const deferred = new Promise<Snapshot>(done => { resolve = done })
  const signals: AbortSignal[] = []
  const received: Note[] = []
  const stop = observeRun(signal => {
    signals.push(signal)
    return deferred
  }, s => received.push(s.note), err => assert.fail(String(err)))
  t.mock.timers.tick(3000)
  assert.equal(signals.length, 1)
  stop()
  assert.equal(signals[0].aborted, true)
  resolve({note, quota})
  await Promise.resolve()
  assert.deepEqual(received, [])
})

test('语音假设更新不重复追加，权限被拒时仍能打字', () => {
  const results = (t: string) => [[{ transcript: t }]] as unknown as SpeechRecognitionResultList
  const draft = '我想'
  assert.equal(transcript(draft, results('记')), '我想记')
  assert.equal(transcript(draft, results('记一下')), '我想记一下')
  assert.equal(transcript(draft, results('一'.repeat(8000))).length, 8000)
  assert.match(speechError('not-allowed'), /麦克风.*打字/)
})
