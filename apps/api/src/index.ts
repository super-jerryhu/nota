import Fastify, { type FastifyRequest } from 'fastify'
import { createClient } from '@supabase/supabase-js'
import {
  routes,
  requestIdSchema,
  submitSchema,
  reminderSchema,
  toolSchema,
  resultSchema,
  historyQuerySchema,
  type HistoryQuery,
  type Source,
  type Progress,
  errorStatus,
  NotaError,
  type Store,
  type VerifyUser,
  type RunAgent,
  type ExecuteTool,
} from '@nota/contracts'
import { allowed, intents } from './policy.ts'

export function supabaseVerifier(url: string, key: string): VerifyUser {
  const auth = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth
  return async (token) => {
    const { data, error } = await auth.getUser(token)
    if (
      error &&
      (!error.status || error.status >= 500 || error.status === 429)
    ) {
      throw new NotaError('UNAVAILABLE', '暂时无法验证账号，请稍后再试。')
    }
    return data.user?.id ?? null
  }
}

type Dependencies = {
  store: Store
  verify: VerifyUser
  agent?: RunAgent
  timeoutMs?: number
}
function parse<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: T } | { success: false }
  },
  value: unknown,
): T {
  const result = schema.safeParse(value)
  if (!result.success)
    throw new NotaError('INVALID_INPUT', '请检查输入内容、时间和时区。')
  return result.data
}
export function buildApi({
  store,
  verify,
  agent,
  timeoutMs = 85_000,
}: Dependencies) {
  const app = Fastify({ logger: false, bodyLimit: 65536 })
  // This process exposes only in-flight states. Completed receipts live with the note.
  const active = new Map<string, Progress[]>()
  const progressKey = (user: string, id: string) => user + ':' + id
  app.setErrorHandler((error, _, reply) => {
    const err =
      error instanceof NotaError
        ? error
        : error instanceof Error &&
            'statusCode' in error &&
            Number(error.statusCode) < 500
          ? new NotaError('INVALID_INPUT', '请求格式错误。')
          : new NotaError('INTERNAL', '服务暂时不可用，请稍后再试。')
    reply
      .code(errorStatus[err.code])
      .send({ code: err.code, message: err.message, quota: err.quota })
  })
  async function account(req: FastifyRequest) {
    const token = /^Bearer ([^\s]+)$/i.exec(
      req.headers.authorization ?? '',
    )?.[1]
    const id = token && (await verify(token))
    if (!id || !requestIdSchema.safeParse(id).success)
      throw new NotaError('UNAUTHORIZED', '请重新登录。')
    return id
  }
  app.addHook('onSend', async (req, res, body) => {
    if (req.url.startsWith('/api/')) res.header('Cache-Control', 'no-store')
    return body
  })
  app.get(routes.notes, async (req) => store.list(await account(req)))
  app.get<{ Params: { requestId: string } }>(routes.run, async (req) => {
    const user = await account(req)
    const id = parse(requestIdSchema, req.params.requestId)
    const snapshot = await store.get(user, id)
    const events = active.get(progressKey(user, id))
    if (events && snapshot.note.status === 'processing')
      snapshot.note.progress = events.slice()
    return snapshot
  })
  app.post<{ Params: { requestId: string } }>(routes.reminder, async (req) =>
    store.confirmReminder(
      await account(req),
      parse(requestIdSchema, req.params.requestId),
      parse(reminderSchema, req.body).dueAt,
    ),
  )
  app.post(routes.notes, async (req) => {
    const user = await account(req)
    const input = parse(submitSchema, req.body)
    if (input.mode !== 'save' && !agent)
      throw new NotaError('UNAVAILABLE', 'AI 尚未配置，可仅保存原文。')
    const { shouldRun, ...initial } = await store.submit(user, input)
    if (!shouldRun || !agent) return initial
    const { text, timeZone, requestId: id } = input
    const now = initial.note.createdAt
    const signal = AbortSignal.timeout(timeoutMs)
    const asking = input.mode === 'ask'
    const events: Progress[] = []
    const key = progressKey(user, id)
    active.set(key, events)
    let sources: Source[] = []
    async function searchHistory(raw: HistoryQuery) {
      signal.throwIfAborted()
      if (!asking || events.some((e) => e.tool === 'search_history'))
        throw Error('Search not available')
      const event: Progress = { tool: 'search_history', state: 'running' }
      events.push(event)
      try {
        const query = historyQuerySchema.parse(raw)
        sources = await store.search(user, id, query)
        event.count = sources.length
        event.state = 'succeeded'
        return sources
      } catch (err) {
        event.state = 'failed'
        throw err
      }
    }
    let reminderSaved = false
    const execute: ExecuteTool = async (raw) => {
      signal.throwIfAborted()
      const checked = toolSchema.safeParse(raw)
      if (!checked.success || asking)
        return { ok: false, reason: '当前请求不允许此操作。' }
      const call = checked.data
      const event: Progress = { tool: call.name, state: 'rejected' }
      events.push(event)
      if (!allowed(text, call))
        return { ok: false, reason: '未得到明确指令或缺少具体时间，不得执行。' }
      if (
        call.name === 'create_reminder' &&
        !(Date.parse(call.dueAt) > Date.parse(now))
      )
        return { ok: false, reason: '请用户补充未来的提醒时间。' }
      event.state = 'running'
      try {
        const action = await store.execute(user, id, call)
        event.state = 'succeeded'
        if (action.kind === 'reminder') reminderSaved = true
        return { ok: true, action }
      } catch (err) {
        event.state = 'failed'
        throw err
      }
    }
    try {
      const result = resultSchema.parse(
        await agent(
          {
            text,
            timeZone,
            now,
            ...(asking ? { mode: 'ask' as const, searchHistory } : {}),
          },
          execute,
          signal,
        ),
      )
      signal.throwIfAborted()
      if (asking) {
        if (
          !events.some(
            (e) => e.tool === 'search_history' && e.state === 'succeeded',
          )
        )
          throw Error('Missing search')
        // Only server-provided matches may be cited. Discard model-supplied excerpts.
        const ids = new Set(result.sources?.map((s) => s.requestId))
        const cited = sources.filter((s) => ids.has(s.requestId))
        return await store.complete(
          user,
          id,
          {
            summary: cited.length
              ? result.summary
              : '没有找到足以回答这个问题的便签，请补充人名、时间或关键词。',
            sources: cited,
            suggestions: [],
            pendingReminder: null,
          },
          events,
        )
      }
      delete result.sources
      const intent = intents(text)
      if (!intent.reminder || reminderSaved) result.pendingReminder = null
      else if (!result.pendingReminder)
        result.pendingReminder = text.slice(0, 300)
      return await store.complete(user, id, result, events)
    } catch {
      // The store checks committed actions atomically before releasing any reservation.
      return store.fail(
        user,
        id,
        signal.aborted
          ? '处理超时，请查看已保存的内容。'
          : 'AI 整理未完成，请查看已保存的内容。',
        events,
      )
    } finally {
      active.delete(key)
    }
  })
  return app
}
