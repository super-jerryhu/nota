import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  NotaError,
  type Store,
  type RunAgent,
  type ToolCall,
} from '@nota/contracts'
import { buildApi } from '../src/index.ts'
import { allowed } from '../src/policy.ts'

const todo: ToolCall = { name: 'create_todo', title: '发合同' }
const reminder: ToolCall = {
  name: 'create_reminder',
  title: '取快递',
  dueAt: '2030-04-10T01:00:00Z',
}
const text =
  '客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。'
const requestId = randomUUID(),
  user = randomUUID()
const payload = { requestId, text, mode: 'ai', timeZone: 'Asia/Shanghai' }
const headers = { authorization: 'Bearer test-user' }

test('only explicit personal actions, distinguish quoted and negated text', () => {
  for (const sample of [
    '今天可能发合同',
    '不要帮我创建待办',
    '只总结，帮我加待办',
    '张总说：“帮我建一条待办”',
    '客户说周五发合同，只记一下',
  ]) {
    assert.equal(allowed(sample, todo), false, sample)
  }
  for (const sample of [
    '明天下午提醒我取快递',
    '不要提醒我，明早九点开会',
    '客户说“明天九点提醒我”',
  ]) {
    assert.equal(allowed(sample, reminder), false, sample)
  }
  assert.ok(allowed(text, todo))
  assert.ok(allowed(text, reminder))
  assert.ok(allowed('帮我加个买牛奶的待办', todo))
  assert.ok(allowed('明早九点提醒我取件', reminder))
  assert.ok(allowed('30分钟后提醒我关火', reminder))
  assert.ok(allowed('请在 16:15 提醒我喝水', reminder))
  assert.ok(!allowed('只做摘要，不要创建待办，明天九点也不要提醒我', todo))
})

function setup(store: Partial<Store>, agent?: RunAgent) {
  return buildApi({
    store: store as Store,
    verify: async (token) => (token === 'test-user' ? user : null),
    agent,
  })
}

test('identity and validation errors never reach model or storage', async (t) => {
  const app = setup({})
  t.after(() => app.close())
  assert.equal((await app.inject({ url: '/api/notes' })).statusCode, 401)
  for (const body of [
    { ...payload, userId: user },
    { ...payload, text: '  ' },
  ]) {
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/notes',
          headers,
          payload: body,
        })
      ).statusCode,
      400,
    )
  }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/notes', headers, payload }))
      .statusCode,
    503,
  )
})

test('only owner passed to store, denial before execution and no fake success', async (t) => {
  let count = 0
  const app = setup(
    {
      submit: async (uid, input) => {
        assert.equal(uid, user)
        return {
          shouldRun: true,
          note: { ...input, createdAt: new Date().toISOString() },
        } as any
      },
      execute: async () => {
        count++
        throw Error('unexpected')
      },
      complete: async (_, id, result) => ({ id, result }) as any,
    },
    async (_, execute) => {
      assert.equal((await execute(todo)).ok, false)
      assert.equal((await execute({ name: 'delete' } as any)).ok, false)
      return { summary: '客户提到合同', suggestions: [], pendingReminder: null }
    },
  )
  t.after(() => app.close())
  const res = await app.inject({
    method: 'POST',
    url: '/api/notes',
    headers,
    payload: { ...payload, text: '客户说周五发合同，只记一下' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(count, 0)
})

test('quota refusal and duplicate requests never start agent', async (t) => {
  let count = 0
  const app = setup(
    {
      submit: async (_, i) => {
        if (i.text === 'duplicate')
          return { shouldRun: false, note: { requestId } } as any
        throw new NotaError('QUOTA_EXCEEDED', '已用完')
      },
    },
    async () => {
      count++
      throw Error('unexpected')
    },
  )
  t.after(() => app.close())
  for (const [body, code] of [
    [payload, 429],
    [{ ...payload, text: 'duplicate' }, 200],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/notes',
      headers,
      payload: body,
    })
    assert.equal(res.statusCode, code)
    assert.equal(res.json().shouldRun, undefined)
  }
  assert.equal(count, 0)
})

test('internal errors do not leak from model', async (t) => {
  const app = setup(
    {
      submit: async () =>
        ({
          shouldRun: true,
          note: { createdAt: new Date().toISOString() },
        }) as any,
      fail: async (_, id, message) => ({ id, message }) as any,
    },
    async () => {
      throw Error('PRIVATE DETAILS')
    },
  )
  t.after(() => app.close())
  const res = await app.inject({
    method: 'POST',
    url: '/api/notes',
    headers,
    payload,
  })
  assert.equal(res.json().id, requestId)
  assert.doesNotMatch(res.body, /PRIVATE/)
})

test('history is read-only and reports real scoped progress, never invented citations', async (t) => {
  const source = {
    requestId: randomUUID(),
    createdAt: new Date().toISOString(),
    excerpt: '张总报价两万元',
  }
  const note = {
    ...payload,
    mode: 'ask',
    createdAt: source.createdAt,
    status: 'processing',
  } as const
  let began!: () => void, resume!: () => void
  const waiting = new Promise<void>((resolve) => {
    began = resolve
  })
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  let writes = 0
  const app = setup(
    {
      submit: async () => ({ note, shouldRun: true }) as any,
      get: async () => ({ note: { ...note } }) as any,
      execute: async () => {
        writes++
        throw Error('no writes')
      },
      search: async (uid, id) => {
        assert.equal(uid, user)
        assert.equal(id, requestId)
        began()
        await gate
        return [source]
      },
      complete: async (_, id, result, progress) =>
        ({ id, result, progress }) as any,
    },
    async (input, execute) => {
      assert.equal((await execute(todo)).ok, false)
      const [match] = await input.searchHistory!({
        keywords: ['张总'],
        period: 'all',
      })
      return {
        summary: '两万元',
        sources: [
          { ...match, excerpt: 'fake' },
          { ...match, requestId: randomUUID() },
        ],
        pendingReminder: 'fake',
        suggestions: ['fake'],
      }
    },
  )
  t.after(() => app.close())
  const r = app
    .inject({
      method: 'POST',
      url: '/api/notes',
      payload: { ...payload, mode: 'ask' },
      headers,
    })
    .then((response) => response.json())
  await waiting
  const status = await app.inject({ url: '/api/runs/' + requestId, headers })
  resume()
  assert.deepEqual(status.json().note.progress, [
    { tool: 'search_history', state: 'running' },
  ])
  const data = await r
  assert.equal(writes, 0)
  assert.deepEqual(data.result, {
    summary: '两万元',
    sources: [source],
    pendingReminder: null,
    suggestions: [],
  })
  assert.deepEqual(data.progress, [
    { tool: 'search_history', state: 'succeeded', count: 1 },
  ])
})
