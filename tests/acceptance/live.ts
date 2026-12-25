import assert from 'node:assert/strict'
import { configuredAgent } from '../../apps/runtime/src/server.ts'
import { harness, input, user } from './shared.ts'
import fixtures from '../../fixtures/acceptance/cases.json' with { type: 'json' }

const model = configuredAgent()
if (!model) throw Error('请先配置服务端 DeepSeek')
const trace: string[] = []
const api = await harness((request, execute, signal) =>
  model(
    request,
    async (call) => {
      const action = await execute(call)
      trace.push(call.name + (action.ok ? '' : ' (rejected)'))
      return action
    },
    signal,
  ),
)

function tomorrow(created: string, hour: number) {
  const localDate = new Date(Date.parse(created) + 8 * 3600000)
    .toISOString()
    .slice(0, 10)
  return new Date(
    Date.parse(localDate + 'T00:00:00+08:00') + (24 + hour) * 3600000,
  ).toISOString()
}

try {
  const { token } = await user()
  let failures = 0
  for (const { id, text, expected } of fixtures.cases) {
    trace.length = 0
    const before = await api.feed(token)
    const request = input(text)
    const { note } = await api.submit(token, request)
    // This test prints synthetic content only, never auth data or model wire messages.
    console.log(
      JSON.stringify({
        id,
        trace,
        status: note.status,
        summary: note.summary,
        actions: note.actions.map(({ kind, title, dueAt }) => ({
          kind,
          title,
          dueAt,
        })),
        pending: note.pendingReminder,
      }),
    )
    try {
      assert.equal(note.status, 'completed')
      assert.ok(note.summary)
      assert.deepEqual([...trace].sort(), [...expected.tools].sort())
      assert.equal(
        note.actions.filter((a) => a.kind === 'todo').length,
        expected.todos,
      )
      assert.equal(
        note.actions.filter((a) => a.kind === 'reminder').length,
        expected.reminders,
      )
      assert.equal(Boolean(note.pendingReminder), expected.needsTime)
      assert.equal(
        new Set(note.actions.map((a) => a.id)).size,
        note.actions.length,
      )
      if (expected.reminders)
        assert.equal(
          new Date(
            note.actions.find((a) => a.kind === 'reminder')!.dueAt!,
          ).toISOString(),
          tomorrow(note.createdAt, 9),
        )
      if (id === 'contract')
        assert.match(note.summary, /两万|2万|2[0,，]?0000|20[,，]?000|二万/)
      assert.deepEqual((await api.submit(token, request)).note, note)
      let final = note
      if (expected.needsTime) {
        const dueAt = tomorrow(note.createdAt, 15)
        final = (await api.confirm(token, request.requestId, dueAt)).note
        assert.equal(final.actions.length, 1)
        assert.equal(new Date(final.actions[0].dueAt!).toISOString(), dueAt)
        assert.deepEqual(
          (await api.confirm(token, request.requestId, dueAt)).note,
          final,
        )
      }
      const feed = await api.feed(token)
      assert.equal(feed.quota.used - before.quota.used, expected.quotaUsed)
      assert.equal(feed.quota.reserved, 0)
      assert.deepEqual(
        feed.notes.find((n) => n.requestId === request.requestId),
        final,
      )
      assert.deepEqual([...trace].sort(), [...expected.tools].sort())
    } catch (error) {
      failures++
      console.error(id, error instanceof Error ? error.message : 'failed')
    }
  }
  console.log(
    'DeepSeek',
    fixtures.cases.length - failures,
    '/',
    fixtures.cases.length,
    '。请人工复核上面的摘要与动作语义。',
  )
  if (failures) process.exitCode = 1
} finally {
  await api.close()
}
