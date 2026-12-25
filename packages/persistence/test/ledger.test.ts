import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { createStore } from '@nota/persistence'
import type { SubmitInput } from '@nota/contracts'

function input(): SubmitInput {
  return {requestId: randomUUID(), text: '明早提醒发合同', timeZone: 'Europe/Paris', mode: 'ai'}
}

const result = {summary: '发合同', suggestions: [], pendingReminder: null}
const todo = {name: 'create_todo', title: '发合同'} as const

async function testUser(auth: URL, key: string) {
  const res = await fetch(new URL('/auth/v1/signup', auth), {
    method: 'POST',
    redirect: 'error',
    headers: {'Content-Type':'application/json', apikey: key},
    body: JSON.stringify({email:'nota-'+randomUUID()+'@example.org', password:randomUUID()}),
  })
  assert.equal(res.status, 200)
  const id = (await res.json()).user?.id
  assert.equal(typeof id, 'string')
  return id as string
}

// Opt in on the isolated local test stack only. No global cleanup or admin privileges.
test('Postgres: independent accounts, stable actions and quota accounting', {
  skip: process.env.NOTA_DB_TEST !== '1' && 'Set NOTA_DB_TEST=1 and TEST_* for the isolated local stack',
}, async t => {
  const db = new URL(process.env.TEST_DATABASE_URL!)
  const auth = new URL(process.env.TEST_SUPABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost'].includes(db.hostname) && db.hostname === auth.hostname)
  assert.equal(db.username, 'nota_app')
  assert.equal(auth.protocol, 'http:')
  const key = process.env.TEST_SUPABASE_PUBLISHABLE_KEY!
  assert.ok(key)
  const first = await testUser(auth, key)
  const second = await testUser(auth, key)
  let now = new Date('2026-12-01T15:59:59Z')
  const store = createStore(db.href, {now: () => now, timeoutMs: 10_000})
  const pool = new Pool({connectionString:db.href, max:1})
  t.after(async () => { await Promise.all([store.close(),pool.end()]) })

  await t.test('100 distinct requests can reserve only 10 slots', async () => {
    const runs = await Promise.allSettled(Array.from({length:100}, () => store.submit(first,input())))
    const admitted = runs.filter(run => run.status === 'fulfilled').map(run => run.value)
    assert.equal(admitted.length,10)
    assert.equal(runs.filter(run => run.status === 'rejected' && run.reason.code === 'QUOTA_EXCEEDED').length,90)
    assert.equal((await store.list(first)).quota.reserved,10)
    await Promise.all(admitted.map(({note}) => store.complete(first,note.requestId,result)))
    assert.deepEqual((await store.list(first)).quota, {
      reserved:0, used:10, remaining:0, limit:10, resetAt:'2026-12-01T16:00:00.000Z',
    })
    assert.equal((await store.submit(first,{...input(),mode:'save'})).shouldRun,false)
    assert.equal((await store.list(second)).quota.remaining,10)
  })

  const shared = input()
  const id = shared.requestId
  await t.test('100 replays and concurrent tool retries yield one stable action', async () => {
    const responses = await Promise.all(Array.from({length:100}, () => store.submit(second, shared)))
    assert.equal(responses.filter(r => r.shouldRun).length,1)
    await assert.rejects(store.submit(second,{...shared,text:'changed'}),{code:'CONFLICT'})
    const actions = await Promise.all(Array.from({length:10}, () => store.execute(second,id,todo)))
    assert.equal(new Set(actions.map(a=>a.id)).size,1)
    await store.execute(second,id,{name:'create_reminder',title:'发合同',dueAt:'2026-12-02T09:00:00+08:00'})
    const failed = await store.fail(second,id,'摘要失败')
    assert.equal(failed.note.status,'partial')
    assert.equal(failed.note.actions.length,2)
    assert.equal(failed.quota.used,1)
    assert.equal(failed.quota.reserved,0)
    assert.equal((await store.complete(second,id,result)).note.status,'partial')
  })

  await t.test('RLS binds to one transaction, even when SQL omits the ownership filter', async () => {
    await assert.rejects(store.get(first,id),{code:'NOT_FOUND'})
    const c = await pool.connect()
    try {
      const {rows:[priv]} = await c.query(
        `select rolbypassrls, rolsuper,
          has_schema_privilege('anon','nota','usage') as anon,
          has_schema_privilege('authenticated','nota','usage') as authenticated
         from pg_roles where rolname=current_user`)
      assert.deepEqual(priv,{rolbypassrls:false,rolsuper:false,anon:false,authenticated:false})
      await c.query('begin')
      await c.query("select set_config('nota.user_id',$1,true)", [first])
      const rows = await c.query('select distinct user_id from nota.notes')
      assert.deepEqual(rows.rows,[{user_id:first}])
      await c.query('commit')
      assert.equal((await c.query('select 1 from nota.notes')).rowCount,0)
      await c.query('begin')
      await c.query("select set_config('nota.user_id',$1,true)", [second])
      await assert.rejects(c.query('insert into nota.daily_usage (user_id,business_day) values ($1,current_date+365)',[first]), {code:'42501'})
    } finally {
      await c.query('rollback')
      c.release()
    }
  })

  await t.test('failure releases once and manual time completion does not recharge', async () => {
    const run = await store.submit(second,input())
    const failed = await store.fail(second,run.note.requestId,'无结果')
    assert.equal(failed.note.status,'failed')
    assert.deepEqual((await store.fail(second,run.note.requestId,'重复失败')).quota,failed.quota)
    assert.equal(failed.quota.remaining,9)
    const {note} = await store.submit(second,input())
    await store.complete(second,note.requestId,{...result,pendingReminder:'发合同'})
    await assert.rejects(store.confirmReminder(second,note.requestId,'2026-11-01T09:00:00Z'),{code:'INVALID_INPUT'})
    const confirm = () => store.confirmReminder(second,note.requestId,'2026-12-02T09:00:00+08:00')
    const [a,b] = await Promise.all([confirm(),confirm()])
    assert.deepEqual(a,b)
    assert.equal(a.note.actions.length,1)
    assert.equal(a.note.pendingReminder,null)
    assert.equal(a.quota.used,2)
    await assert.rejects(store.confirmReminder(second,note.requestId,'2026-12-02T10:00:00+08:00'),{code:'CONFLICT'})
  })

  await t.test('last-slot race and crossing midnight preserve original accounting day', async () => {
    const pending = await store.submit(second,input())
    const dropped = await store.submit(second,input())
    const partial = await store.submit(second,input())
    await store.execute(second,partial.note.requestId,todo)
    for (let i = 0; i < 4; i++) {
      const {note} = await store.submit(second,input())
      await store.complete(second,note.requestId,result)
    }
    const race = await Promise.allSettled([store.submit(second,input()),store.submit(second,input())])
    assert.equal(race.filter(r=>r.status === 'fulfilled').length,1)
    now = new Date('2026-12-01T16:00:01Z')
    assert.equal((await store.complete(second,pending.note.requestId,result)).quota.remaining,10)
    assert.equal((await store.submit(second,shared)).shouldRun,false)
    now = new Date('2026-12-01T16:00:20Z')
    assert.equal((await store.get(second,dropped.note.requestId)).note.status,'failed')
    assert.equal((await store.get(second,partial.note.requestId)).note.status,'partial')
    await assert.rejects(store.execute(second,dropped.note.requestId,todo),{code:'CONFLICT'})
    assert.equal((await store.complete(second,dropped.note.requestId,result)).note.status,'failed')
    now = new Date('2026-12-01T15:59:59Z') // inspect the original day's counters
    assert.deepEqual((await store.list(second)).quota, {
      used:8, reserved:0, remaining:2, limit:10, resetAt:'2026-12-01T16:00:00.000Z',
    })
  })
  await t.test('ask searches only earlier originals by local month, with no write capability', async () => {
    const me = await testUser(auth, key)
    const zone = 'Asia/Shanghai'
    const add = (uid:string, text:string) => store.submit(uid,{...input(),timeZone:zone,mode:'save',text})
    now = new Date('2026-11-30T15:59:59Z')
    const saved = await add(me, '张总报价两万元')
    await add(first,'张总报价五万元')
    now = new Date('2026-11-30T16:00:00Z')
    await add(me,'张总改了报价')
    now = new Date('2026-11-30T16:01:00Z')
    const ask = {...input(),mode:'ask',timeZone:zone,text:'上个月张总报价多少？'} as const
    const {note} = await store.submit(me,ask)
    const hits = await store.search(me, note.requestId,{keywords:['张总'],period:'last_month'})
    assert.deepEqual(hits.map(x=>x.requestId),[saved.note.requestId])
    assert.equal((await store.search(me,note.requestId,{keywords:['%'],period:'all'})).length,0)
    await assert.rejects(store.execute(me,note.requestId,todo),{code:'CONFLICT'})
    const answer = await store.complete(me,note.requestId,{...result,summary:'两万元',sources:hits})
    assert.equal(answer.quota.used,1)
    assert.deepEqual(answer.note.sources,hits)
    assert.equal((await store.submit(me,ask)).shouldRun,false)
    await assert.rejects(store.submit(me,{...ask,mode:'ai'}),{code:'CONFLICT'})
    now = new Date('2026-11-30T16:02:00Z')
    const next = await store.submit(me,{...ask,requestId:randomUUID()})
    assert.equal((await store.search(me,next.note.requestId,{keywords:['张总'],period:'all'})).length,2)
    await assert.rejects(store.search(first,next.note.requestId,{keywords:['张总'],period:'all'}),{code:'NOT_FOUND'})
  })
})
