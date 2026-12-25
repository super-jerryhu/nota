import { Pool, type PoolClient } from 'pg'
import {
  NotaError, historyQuerySchema, instantSchema, resultSchema, submitSchema, toolSchema,
  type Store, type Action, type Note, type Quota, type Snapshot,
} from '@nota/contracts'

interface Tx {
  db: PoolClient
  user: string
  now: Date
  day: string
  resetAt: string
}

const limit = 10
const conflict = () => new NotaError('CONFLICT', '请求已处理或内容不一致，请刷新记录。')

async function quota({db, user, day, resetAt}: Tx): Promise<Quota> {
  const {rows: [usage]} = await db.query(
    'select used, reserved from nota.daily_usage where user_id=$1 and business_day=$2',
    [user, day])
  const {used, reserved} = usage ?? {used: 0, reserved: 0}
  return {limit, used, reserved, remaining: limit - used - reserved, resetAt}
}

async function actions({db, user}: Tx, requestId?: string): Promise<Action[]> {
  const result = await db.query(
    `select id, request_id as "requestId", kind, title, due_at
     from nota.actions where user_id=$1 and ($2::uuid is null or request_id=$2)
     order by due_at, id`, [user, requestId ?? null])
  return result.rows.map(({due_at, ...row}) => ({...row, dueAt: due_at?.toISOString() ?? null}))
}

async function notes({db, user}: Tx, items: Action[], requestId?: string): Promise<Note[]> {
  const result = await db.query(
    `select r.request_id as "requestId", case when n.is_question then 'ask' else r.mode end as mode,
            n.sources, n.progress, n.body as text, n.time_zone as "timeZone",
            r.created_at, r.status, n.summary, n.suggestions,
            n.pending_reminder as "pendingReminder", r.error_message as error
     from nota.runs r join nota.notes n using (user_id,request_id)
     where r.user_id=$1 and ($2::uuid is null or r.request_id=$2)
     order by r.created_at desc, r.request_id limit 50`, [user, requestId ?? null])
  return result.rows.map(({created_at, ...row}) => ({
    ...row, createdAt: created_at.toISOString(),
    actions: items.filter(action => action.requestId === row.requestId),
  }))
}

async function snapshot(tx: Tx, id: string): Promise<Snapshot> {
  const [note] = await notes(tx, await actions(tx, id), id)
  if (!note) throw new NotaError('NOT_FOUND', '找不到这条便签。')
  return {note, quota: await quota(tx)}
}

/** Settle exactly once, always against the day on which the request was accepted. */
async function settle({db, user}: Tx, id: string, charge: 'used' | 'released') {
  await db.query(
    `with changed as (
       update nota.runs set charge=$3,
         status=case when $3='released' then 'failed' else status end
       where user_id=$1 and request_id=$2 and charge='reserved' returning business_day
     )
     update nota.daily_usage u set reserved=reserved-1, used=used+$4
     from changed where u.user_id=$1 and u.business_day=changed.business_day`,
    [user, id, charge, charge === 'used' ? 1 : 0])
}

async function expire({db, user, now}: Tx) {
  // A timeout after an action was committed keeps its charge and partial result.
  await db.query(
    `with expired as (
       update nota.runs set
         status=case when charge='used' then 'partial' else 'failed' end,
         charge=case when charge='reserved' then 'released' else charge end,
         error_message='处理超时，请查看已保存的结果。'
       where user_id=$1 and status='processing' and deadline <= $2
       returning business_day, charge
     ), released as (
       select business_day, count(*)::int as n from expired
       where charge='released' group by business_day
     )
     update nota.daily_usage u set reserved=reserved-released.n
     from released where u.user_id=$1 and u.business_day=released.business_day`,
    [user, now])
}

function future(value: string, now: Date): Date {
  if (!instantSchema.safeParse(value).success || !(Date.parse(value) > now.getTime())) {
    throw new NotaError('INVALID_INPUT', '请选择未来的具体提醒时间。')
  }
  return new Date(value)
}

async function insertAction(tx: Tx, id: string, title: string, dueAt: Date | null): Promise<Action> {
  const {rows: [row]} = await tx.db.query(
    `insert into nota.actions (user_id,request_id,kind,title,due_at)
     values ($1,$2,$3,$4,$5) returning id, request_id as "requestId", kind, title`,
    [tx.user, id, dueAt ? 'reminder' : 'todo', title, dueAt])
  return {...row, dueAt: dueAt?.toISOString() ?? null}
}

export function createStore(databaseUrl: string, options: {
  now?: () => Date
  timeoutMs?: number
} = {}): Store & { close(): Promise<void> } {
  const pool = new Pool({ connectionString: databaseUrl })
  const clock = options.now ?? (() => new Date())
  const timeout = options.timeoutMs ?? 120_000

  // Serialize only the short DB operations of one account, including first use
  // before a quota row exists. No model or external calls run inside this lock.
  async function transaction<T>(user: string, run: (tx: Tx) => Promise<T>): Promise<T> {
    const db = await pool.connect()
    try {
      await db.query('begin')
      await db.query(
        `select set_config('nota.user_id', $1::uuid::text, true),
                pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))`, [user])
      const now = clock()
      const {rows: [{day, reset}]} = await db.query(
        `select today::text as day, (today + 1)::timestamp at time zone 'Asia/Shanghai' as reset
         from (select ($1::timestamptz at time zone 'Asia/Shanghai')::date as today) t`, [now])
      const tx = {db, user, now, day, resetAt: reset.toISOString()}
      await expire(tx)
      const result = await run(tx)
      await db.query('commit')
      return result
    } catch (err) {
      await db.query('rollback')
      throw err
    } finally {
      db.release()
    }
  }

  return {
    close: () => pool.end(),

    get: (user, id) => transaction(user, tx => snapshot(tx, id)),

    list: user => transaction(user, async tx => {
      const items = await actions(tx)
      return {actions: items, notes: await notes(tx, items), quota: await quota(tx)}
    }),

    submit: (user, raw) => transaction(user, async tx => {
      const input = submitSchema.parse(raw)
      const {requestId: id, mode, text, timeZone} = input
      const {db, day, now} = tx
      const prior = await db.query(
        'select 1 from nota.runs where user_id=$1 and request_id=$2', [user, id])
      if (prior.rowCount) {
        const existing = await snapshot(tx, id)
        const note = existing.note
        if (mode !== note.mode || text !== note.text || timeZone !== note.timeZone) throw conflict()
        return {...existing, shouldRun: false}
      }
      const ai = mode !== 'save'
      if (ai) {
        const reservation = await db.query(
          `insert into nota.daily_usage (user_id,business_day,reserved) values ($1,$2,1)
           on conflict (user_id,business_day) do update set reserved=daily_usage.reserved+1
           where daily_usage.used + daily_usage.reserved < $3`, [user, day, limit])
        if (!reservation.rowCount) {
          throw new NotaError('QUOTA_EXCEEDED', '今日 AI 整理次数已用完，可仅保存原文。', await quota(tx))
        }
      }
      await db.query(
        `insert into nota.runs (user_id,request_id,mode,created_at,deadline,business_day,status,charge)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [user, id, ai ? 'ai' : 'save', now, new Date(now.getTime() + timeout), day,
          ai ? 'processing' : 'completed', ai ? 'reserved' : 'free'])
      await db.query(
        'insert into nota.notes (user_id,request_id,body,time_zone,is_question) values ($1,$2,$3,$4,$5)',
        [user, id, text, timeZone, mode === 'ask'])
      return {...await snapshot(tx, id), shouldRun: ai}
    }),

    search: (user, id, raw) => transaction(user, async tx => {
      const {note} = await snapshot(tx, id)
      if (note.mode !== 'ask' || note.status !== 'processing') throw conflict()
      const {keywords, period} = historyQuerySchema.parse(raw)
      // Calendar dates are evaluated in the asker's zone, independently of quota days.
      // Literal substring matches avoid interpreting user text as SQL patterns.
      const hits = await tx.db.query(
        `with dates as (
           select ($2::timestamptz at time zone $3)::date as today
         )
         select r.request_id as "requestId", r.created_at,
                substr(n.body, greatest(1, m.first_hit - 130), 460) as excerpt
         from nota.runs r join nota.notes n using (user_id,request_id)
         cross join dates
         cross join lateral (
           select count(*) as score, min(strpos(lower(n.body), lower(k))) as first_hit
           from unnest($4::text[]) as k where strpos(lower(n.body), lower(k)) > 0
         ) m
         where r.user_id=$1 and r.created_at < $2::timestamptz and not n.is_question
           and m.score > 0 and case $5::text
             when 'all' then true
             when 'today' then (r.created_at at time zone $3)::date = today
             when 'yesterday' then (r.created_at at time zone $3)::date = today - 1
             when 'last_7_days' then (r.created_at at time zone $3)::date >= today - 6
             when 'this_month' then date_trunc('month',r.created_at at time zone $3) = date_trunc('month',today::timestamp)
             when 'last_month' then date_trunc('month',r.created_at at time zone $3) = date_trunc('month',today::timestamp) - interval '1 month'
             else false end
         order by m.score desc, r.created_at desc, r.request_id limit 5`,
        [user, note.createdAt, note.timeZone, [...new Set(keywords)], period])
      return hits.rows.map(({requestId, created_at, excerpt}) => ({
        requestId, createdAt: created_at.toISOString(), excerpt: excerpt.slice(0,500).replace(/[\uD800-\uDBFF]$/, ''),
      }))
    }),

    execute: (user, id, raw) => transaction(user, async tx => {
      const call = toolSchema.parse(raw)
      const {note} = await snapshot(tx, id)
      if (note.mode === 'ask') throw conflict()
      const kind = call.name === 'create_todo' ? 'todo' : 'reminder'
      const existing = note.actions.find(a => a.kind === kind)
      if (existing) return existing
      if (note.status !== 'processing') throw conflict()
      const due = call.name === 'create_reminder' ? future(call.dueAt, tx.now) : null
      const action = await insertAction(tx, id, call.title, due)
      await settle(tx, id, 'used')
      return action
    }),

    complete: (user, id, raw, progress = []) => transaction(user, async tx => {
      const current = await snapshot(tx, id)
      if (current.note.status !== 'processing') return current
      const result = resultSchema.parse(raw)
      const pending = current.note.mode === 'ask' || current.note.actions.some(a => a.kind === 'reminder') ? null : result.pendingReminder
      await settle(tx, id, 'used')
      await tx.db.query(
        `update nota.notes set summary=$3,suggestions=$4,pending_reminder=$5, sources=$6,progress=$7
         where user_id=$1 and request_id=$2`, [user, id, result.summary, result.suggestions, pending, JSON.stringify(result.sources ?? []), JSON.stringify(progress)])
      await tx.db.query(
        "update nota.runs set status='completed' where user_id=$1 and request_id=$2", [user, id])
      return snapshot(tx, id)
    }),

    fail: (user, id, message, progress = []) => transaction(user, async tx => {
      const current = await snapshot(tx, id)
      if (current.note.status !== 'processing') return current
      await settle(tx, id, 'released')
      await tx.db.query('update nota.notes set progress=$3 where user_id=$1 and request_id=$2',
        [user, id, JSON.stringify(progress)])
      await tx.db.query(
        `update nota.runs set status=case when charge='used' then 'partial' else 'failed' end,
         error_message=$3 where user_id=$1 and request_id=$2`, [user, id, message])
      return snapshot(tx, id)
    }),

    confirmReminder: (user, id, dueAt) => transaction(user, async tx => {
      const current = await snapshot(tx, id)
      const existing = current.note.actions.find(a => a.kind === 'reminder')
      if (existing?.dueAt && Date.parse(existing.dueAt) === Date.parse(dueAt)) return current
      const title = current.note.pendingReminder
      if (existing || !title || current.note.status !== 'completed') throw conflict()
      await insertAction(tx, id, title, future(dueAt, tx.now))
      await tx.db.query(
        'update nota.notes set pending_reminder=null where user_id=$1 and request_id=$2', [user, id])
      return snapshot(tx, id)
    }),
  }
}
