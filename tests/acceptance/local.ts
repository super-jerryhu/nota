import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { config, harness, input, user } from './shared.ts'
import fixtures from '../../fixtures/acceptance/cases.json' with { type: 'json' }

const db = spawnSync('pnpm', ['--filter', '@nota/persistence', 'test'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NOTA_DB_TEST: '1',
    TEST_DATABASE_URL: config.DATABASE_URL,
    TEST_SUPABASE_URL: config.SUPABASE_URL,
    TEST_SUPABASE_PUBLISHABLE_KEY: config.SUPABASE_PUBLISHABLE_KEY,
  },
})
assert.equal(db.status, 0)

let runs = 0
const api = await harness(async ({ text }, execute) => {
  runs++
  if (text === '失败') throw Error('before tool')
  if (text.includes('待办')) {
    const tool = await execute({ name: 'create_todo', title: '发合同' })
    if (!tool.ok || text.includes('部分失败')) throw Error('after tool')
  }
  return { summary: '合同', suggestions: [], pendingReminder: null }
})
const todo = '帮我建一条发合同的待办'
try {
  assert.equal((await api.send('invalid', 'notes')).status, 401)
  for (const scenario of fixtures.quota) {
    const { id, usedBefore, requests, distinctIds, expected } = scenario
    const { token, login } = await user()
    const other = await login()
    for (let i = 0; i < usedBefore; i++)
      await api.submit(token, input('只总结'))
    const batch = Array.from({ length: distinctIds }, () => input(todo))
    runs = 0
    const results = await Promise.all(
      Array.from({ length: requests }, (_, i) =>
        api.send(i % 2 ? token : other, 'notes', batch[i % distinctIds]),
      ),
    )
    const feed = await api.feed(token)
    const ok = results.filter((r) => r.status === 200)
    const actual = {
      accepted: runs,
      replayed: ok.length - runs,
      limited: results.filter(
        (r) => r.status === 429 && r.data.code === 'QUOTA_EXCEEDED',
      ).length,
      used: feed.quota.used,
      reserved: feed.quota.reserved,
      todos: feed.actions.length,
    }
    console.log(id, JSON.stringify(actual))
    assert.deepEqual(actual, expected)
    assert.equal(feed.quota.remaining, 10 - expected.used)
    assert.equal(
      new Set(ok.map((r) => r.data.note.requestId)).size,
      expected.accepted,
    )
    assert.equal(new Set(feed.actions.map((a) => a.id)).size, expected.todos)
    if (id === 'replay') {
      assert.equal(
        (await api.send(token, 'notes', { ...batch[0], text: '变更内容' }))
          .status,
        409,
      )
      const second = await user()
      assert.equal(
        (await api.send(second.token, 'runs/' + batch[0].requestId)).status,
        404,
      )
      assert.equal((await api.feed(second.token)).notes.length, 0)
      assert.equal(
        (
          await api.send(second.token, 'notes', {
            ...batch[0],
            userId: 'ignored',
          })
        ).status,
        400,
      )
    }
  }
  const { token } = await user()
  for (const [text, status, used] of [
    ['失败', 'failed', 0],
    ['部分失败。' + todo, 'partial', 1],
  ] as const) {
    const request = input(text)
    const outcome = await api.submit(token, request)
    assert.equal(outcome.note.status, status)
    assert.deepEqual(await api.submit(token, request), outcome)
    const { quota, actions } = await api.feed(token)
    assert.deepEqual(
      [quota.used, quota.reserved, actions.length],
      [used, 0, used],
    )
    console.log(
      status,
      JSON.stringify({
        used: quota.used,
        reserved: quota.reserved,
        todos: actions.length,
      }),
    )
  }
  const saved = await api.submit(token, input(todo, 'save'))
  assert.equal(saved.quota.used, 1)
  assert.equal(saved.note.actions.length, 0)
  assert.equal((await api.get(token, saved.note.requestId)).note.text, todo)
  console.log('Auth + API + PostgreSQL passed (scripted agent)')
} finally {
  await api.close()
}
