import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  NotaError, errorStatus, reminderSchema, requestIdSchema, resultSchema, submitSchema, toolSchema,
  type ErrorBody, type Snapshot,
} from '@nota/contracts'

const { submission, result, confirmation, quotaError } =
  JSON.parse(readFileSync(new URL('examples.json', import.meta.url), 'utf8'))

test('round trip a pending reminder, preserving the original request ID', () => {
  const input = submitSchema.parse(submission)
  const output = resultSchema.parse(result)
  const snapshot: Snapshot = {
    note: {
      ...input, ...output, actions: [], status: 'completed', error: null,
      createdAt: '2026-12-25T01:00:00Z',
    },
    quota: { ...quotaError.quota, reserved: 0, remaining: 1 },
  }
  assert.equal(requestIdSchema.parse(snapshot.note.requestId), submission.requestId)
  assert.ok(snapshot.note.pendingReminder)
  const { dueAt } = reminderSchema.parse(confirmation)
  const reminder = { name: 'create_reminder', title: snapshot.note.pendingReminder, dueAt }
  assert.deepEqual(toolSchema.parse(reminder), reminder)
  assert.equal(submitSchema.parse({ ...submission, mode: 'save' }).mode, 'save')
})

test('reject unknown identity, invalid UUID, empty input and unknown time zone', () => {
  for (const change of [{ userId: 'other' }, { requestId: 'bad' }, { text: '  ' }, { timeZone: 'wrong' }]) {
    assert.equal(submitSchema.safeParse({ ...submission, ...change }).success, false)
  }
})

test('only known tools and absolute reminder instants are accepted', () => {
  const todo = { name: 'create_todo', title: '发合同' }
  assert.deepEqual(toolSchema.parse(todo), todo)
  for (const call of [
    { ...todo, ownerId: 'other' },
    { ...todo, name: 'delete_note' },
    { ...todo, name: 'create_reminder' },
    { ...todo, name: 'create_reminder', dueAt: '2026-12-26T15:00:00' },
  ]) assert.equal(toolSchema.safeParse(call).success, false)
  assert.equal(reminderSchema.safeParse({ ...confirmation, title: '换标题' }).success, false)
  assert.equal(resultSchema.safeParse({ ...result, actions: [todo] }).success, false)
})

test('quota refusal has status 429 and includes the reset time', () => {
  const error: ErrorBody = new NotaError(quotaError.code, quotaError.message, quotaError.quota)
  assert.equal(errorStatus[error.code], 429)
  assert.equal(error.quota?.remaining, 0)
  assert.equal(error.quota?.resetAt, quotaError.quota.resetAt)
})
