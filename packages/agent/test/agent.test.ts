import { strict as assert } from 'node:assert'
import { test, type TestContext } from 'node:test'
import { createAgent } from '../src/index.ts'
import type { AgentInput, ToolCall, ToolResult } from '@nota/contracts'

const input: AgentInput = {
  text: '客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。',
  now: '2027-01-06T10:00:00+08:00',
  timeZone: 'Asia/Shanghai',
}
const summary = '客户接受了两万元报价，明早九点需跟进发合同。'
const todo = { name: 'create_todo', title: '发合同' } as const
const reminder = { name: 'create_reminder', title: '发合同', dueAt: '2027-01-07T09:00:00' } as const

function calls(...spec: Array<Record<string, unknown>>) {
  return {
    finish_reason: 'tool_calls',
    message: {
      role: 'assistant',
      content: null,
      tool_calls: spec.map(({ name, ...params }, i) => ({
        type: 'function',
        id: 'call-' + i,
        function: { name, arguments: JSON.stringify(params) },
      })),
    },
  }
}

function finish(text: string, pendingReminder: string | null = null) {
  return {
    finish_reason: 'stop',
    message: {
      role: 'assistant',
      content: JSON.stringify({ summary: text, suggestions: [], pendingReminder }),
    },
  }
}

function script(t: TestContext, ...responses: unknown[]) {
  const requests: Array<{
    tools?: { function: { name: string } }[]
    messages: { role: string; content: string; tool_call_id?: string }[]
    thinking: { type: string }
  }> = []
  const writes: ToolCall[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ choices: [responses.shift()] })
  })
  const run = createAgent({ apiKey: 'local-test', model: 'scripted' })
  async function execute(call: ToolCall): Promise<ToolResult> {
    writes.push(call)
    return {
      ok: true,
      action: {
        id: 'receipt-' + writes.length,
        title: call.title,
        requestId: 'original-request',
        kind: call.name === 'create_todo' ? 'todo' : 'reminder',
        dueAt: call.name === 'create_reminder' ? call.dueAt : null,
      },
    }
  }
  return { run, execute, requests, writes }
}

test('two requested actions execute once each and receipts go back before summarization', async (t) => {
  const { run, execute, requests, writes } = script(t, calls(todo, reminder), finish(summary, '发合同'))
  const result = await run(input, execute)
  assert.deepEqual(result, { summary, suggestions: [], pendingReminder: null })
  assert.deepEqual(writes, [todo, { ...reminder, dueAt: '2027-01-07T01:00:00Z' }])
  assert.equal(requests[0].thinking.type, 'disabled')
  assert.equal(requests[0].tools?.length, 2)
  assert.match(requests[0].messages[0].content, /明天 2027-01-07/)
  assert.equal(requests[1].tools, undefined)
  const receipts = requests[1].messages.filter((m) => m.role === 'tool')
  assert.deepEqual(
    receipts.map((r) => r.tool_call_id),
    ['call-0', 'call-1'],
  )
  assert.deepEqual(
    receipts.map((r) => JSON.parse(r.content).id),
    ['receipt-1', 'receipt-2'],
  )
  assert.ok(!JSON.stringify(receipts).includes('original-request'))
})

test('sequential calls are constrained to the remaining tool', async (t) => {
  const { run, execute, requests, writes } = script(t, calls(todo), calls(reminder), finish(summary))
  assert.equal((await run(input, execute)).summary, summary)
  assert.equal(writes.length, 2)
  assert.deepEqual(
    requests[1].tools?.map((t) => t.function.name),
    ['create_reminder'],
  )
  assert.equal(requests.length, 3)
})

test('quoted instruction and vague time remain read only', async (t) => {
  const text = '客户说周五发合同，只记一下'
  const { run, execute, writes } = script(t, finish(text), finish('明天下午取快递', '取快递'))
  assert.equal((await run({ ...input, text }, execute)).summary, text)
  const missing = await run({ ...input, text: '明天下午提醒我取快递' }, execute)
  assert.equal(missing.pendingReminder, '取快递')
  assert.deepEqual(writes, [])
})

test('a refusal is fed back, without an invented success in the summary', async (t) => {
  const { run, requests } = script(t, calls(todo), finish('已成功创建待办'))
  const result = await run(input, async () => ({ ok: false, reason: '未授权' }))
  assert.ok(!result.summary.includes('成功'))
  assert.deepEqual(JSON.parse(requests[1].messages.at(-1)!.content), { ok: false, reason: '未授权' })
})

test('invalid arguments stop an entire model batch before any action', async (t) => {
  const { run, execute, writes } = script(t, calls(todo, { ...reminder, accountId: 'other' }))
  await assert.rejects(run(input, execute), { code: 'UNAVAILABLE' })
  assert.deepEqual(writes, [])
})

test('repeated tool never writes twice, even with a different call ID', async (t) => {
  const again = calls(todo)
  again.message.tool_calls[0].id = 'another-request'
  const { run, execute, writes } = script(t, calls(todo), again)
  await assert.rejects(run(input, execute), { code: 'UNAVAILABLE' })
  assert.deepEqual(writes, [todo])
})

test('daylight-saving transition resolves local 9am with the new offset', async (t) => {
  const dueAt = '2027-03-14T09:00:00'
  const { run, execute, writes } = script(t, calls({ ...reminder, dueAt }), finish('发合同'))
  await run({ ...input, timeZone: 'America/New_York', now: '2027-03-13T23:00:00-05:00' }, execute)
  assert.deepEqual(writes, [{ ...reminder, dueAt: '2027-03-14T13:00:00Z' }])
})

test('a cancelled request performs no model or tool calls', async (t) => {
  const { run, execute, requests, writes } = script(t, calls(todo))
  await assert.rejects(run(input, execute, AbortSignal.abort()), { code: 'UNAVAILABLE' })
  assert.equal(requests.length + writes.length, 0)
})

test('unsupported success claims do not replace note content', async (t) => {
  const { run, execute, writes } = script(t, finish('已帮你设置提醒'))
  const text = '客户说要明天回复'
  assert.equal((await run({ ...input, text }, execute)).summary, text)
  assert.equal(writes.length, 0)
})
