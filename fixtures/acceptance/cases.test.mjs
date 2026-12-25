import { test } from 'node:test'
import assert from 'node:assert/strict'
import fixtures from './cases.json' with { type: 'json' }

const { accounts, cases, now, timeZone, quota, settlement } = fixtures

test('六条合成输入覆盖零、单、双工具和手动补时', () => {
  assert.deepEqual(accounts, ['alpha', 'beta'])
  assert.equal(cases.length, 6)
  assert.equal(new Set(cases.map(c => c.text)).size, 6)
  const all = [...cases, ...quota, ...settlement]
  assert.equal(new Set(all.map(c => c.id)).size, all.length)
  const combinations = new Set()
  for (const { id, expected: e, manual } of cases) {
    const tools = [...e.tools].sort()
    combinations.add(tools.join(','))
    assert.deepEqual(tools, [...(e.reminders ? ['create_reminder'] : []), ...(e.todos ? ['create_todo'] : [])], id)
    assert.equal(e.todos + e.reminders, e.tools.length)
    assert.ok(e.facts.length)
    assert.equal(e.quotaUsed, 1)
    assert.equal(e.needsTime, id === 'missing-time')
    assert.equal(Boolean(manual), e.needsTime)
    assert.equal(Boolean(e.remindAt), e.reminders === 1)
    if (manual) {
      assert.equal(e.tools.length, 0)
      assert.equal(manual.extraQuotaUsed, 0)
      assert.equal(manual.reminders, 1)
    }
  }
  assert.equal(combinations.size, 4)
})

test('提醒的绝对时间与用户输入时区的明天一致', () => {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23'
  })
  assert.equal(format.format(Date.parse(now)), '2027-01-06 10:00')
  for (const { expected, manual } of cases) {
    if (expected.remindAt) assert.equal(format.format(Date.parse(expected.remindAt)), '2027-01-07 09:00')
    if (manual) assert.equal(format.format(Date.parse(manual.remindAt)), '2027-01-07 15:00')
  }
})

test('并发预期区分新受理、重放和拒绝，所有终态无预占', () => {
  for (const { requests, distinctIds, usedBefore, expected: e } of quota) {
    assert.equal(e.accepted + e.replayed + e.limited, requests)
    assert.equal(e.accepted, Math.min(distinctIds, 10 - usedBefore))
    assert.equal(e.used, usedBefore + e.accepted)
    assert.equal(e.reserved, 0)
    assert.equal(e.todos, e.accepted)
  }
  for (const s of settlement) {
    assert.equal(s.reserved, 0)
    assert.equal(s.used, s.todos)
  }
  const cross = settlement.find(s => s.id === 'midnight')
  assert.equal(Date.parse(cross.finished) - Date.parse(cross.submitted), 120_000)
  assert.equal(cross.nextDayUsed, 0)
})
