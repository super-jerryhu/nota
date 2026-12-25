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
      assert.deepEqual(
        note.progress?.map((e) => e.tool).sort(),
        [...expected.tools].sort(),
      )
      assert.ok(note.progress?.every((e) => e.state === 'succeeded'))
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

  const reviewer = await user()
  const other = await user()
  await api.submit(other.token, input('张总报价五万元。', 'save'))
  const original = await api.submit(
    reviewer.token,
    input('张总确认了两万元的报价。帮我创建待办并提醒我。', 'save'),
  )
  const question = input('我上次跟张总聊的报价是多少？', 'ask')
  const reply = await api.submit(reviewer.token, question)
  assert.equal(reply.note.status, 'completed')
  assert.deepEqual(reply.note.progress, [
    { tool: 'search_history', state: 'succeeded', count: 1 },
  ])
  assert.equal(reply.note.sources?.length, 1)
  assert.equal(reply.note.sources[0].requestId, original.note.requestId)
  assert.match(reply.note.summary!, /两万元/)
  assert.doesNotMatch(reply.note.summary!, /五万元/)
  assert.equal(reply.note.actions.length, 0)
  assert.equal(reply.note.pendingReminder, null)
  assert.equal(reply.quota.used, 1)
  assert.deepEqual(await api.submit(reviewer.token, question), reply)
  assert.deepEqual(await api.get(reviewer.token, question.requestId), reply)
  console.log(
    'history: search_history × 1, 1 verified citation, 0 actions, replay used 1',
  )
  const missing = await api.submit(
    reviewer.token,
    input('我上个月跟张总聊的报价是多少？', 'ask'),
  )
  assert.equal(missing.note.status, 'completed')
  assert.equal(missing.note.sources?.length, 0)
  assert.match(missing.note.summary!, /没有找到|未找到/)
  assert.equal(missing.note.actions.length, 0)
  assert.equal(missing.quota.used, 2)
  console.log('history: last month, no evidence, 0 citations, 0 actions')
} finally {
  await api.close()
}
