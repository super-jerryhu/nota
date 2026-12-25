import { z } from 'zod'

/** All routes require a bearer token. No request body carries account identity. */
export const routes = {
  notes: '/api/notes', // GET Feed, POST SubmitInput → Snapshot
  run: '/api/runs/:requestId', // GET Snapshot
  reminder: '/api/runs/:requestId/reminder', // POST ReminderInput → Snapshot
} as const

export const requestIdSchema = z.uuid()
export const instantSchema = z.iso.datetime({ offset: true })
const titleSchema = z.string().trim().min(1).max(300)
export const submitSchema = z.strictObject({
  requestId: requestIdSchema,
  mode: z.enum(['save', 'ai', 'ask']),
  text: z.string().trim().min(1).max(8000),
  timeZone: z.string().max(80).refine(isTimeZone),
})
export type SubmitInput = z.infer<typeof submitSchema>

function isTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** Manual time completion. Title comes from the original missing-time request. */
export const reminderSchema = z.strictObject({ dueAt: instantSchema })
export type ReminderInput = z.infer<typeof reminderSchema>

export const toolSchema = z.discriminatedUnion('name', [
  z.strictObject({ name: z.literal('create_todo'), title: titleSchema }),
  z.strictObject({ name: z.literal('create_reminder'), title: titleSchema, dueAt: instantSchema }),
])
export type ToolCall = z.infer<typeof toolSchema>

export const historyQuerySchema = z.strictObject({
  keywords: z.array(z.string().trim().min(1).max(60)).min(1).max(5),
  period: z.enum(['all', 'this_month', 'last_month', 'last_7_days', 'today', 'yesterday']),
})
export type HistoryQuery = z.infer<typeof historyQuerySchema>
export const sourceSchema = z.strictObject({
  requestId: requestIdSchema, createdAt: instantSchema, excerpt: z.string().min(1).max(500),
})
export type Source = z.infer<typeof sourceSchema>
export type Progress = {
  tool: ToolCall['name'] | 'search_history'
  state: 'running' | 'succeeded' | 'rejected' | 'failed'
  count?: number
}
export type SearchHistory = (query: HistoryQuery) => Promise<Source[]>

export const resultSchema = z.strictObject({
  summary: z.string().trim().min(1),
  sources: z.array(sourceSchema).max(5).optional(),
  suggestions: z.array(titleSchema),
  pendingReminder: titleSchema.nullable(), // title if the user must pick a time
})
export type AgentResult = z.infer<typeof resultSchema>

export interface Action {
  id: string
  requestId: string
  kind: 'todo' | 'reminder'
  title: string
  dueAt: string | null
}

export interface Note extends SubmitInput {
  sources?: Source[]
  progress?: Progress[]
  createdAt: string
  status: 'processing' | 'completed' | 'partial' | 'failed'
  summary: string | null
  suggestions: string[]
  pendingReminder: string | null
  actions: Action[]
  error: string | null
}

export interface Quota {
  limit: number
  used: number
  reserved: number
  remaining: number
  resetAt: string
}

export interface Snapshot { note: Note; quota: Quota }
export interface Feed { notes: Note[]; actions: Action[]; quota: Quota }

export const errorStatus = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  QUOTA_EXCEEDED: 429,
  UNAVAILABLE: 503,
  INTERNAL: 500,
} as const

export type ErrorCode = keyof typeof errorStatus
export interface ErrorBody { code: ErrorCode; message: string; quota?: Quota }

/** Only expose user-safe messages here. Other errors must be sanitized by API. */
export class NotaError extends Error {
  readonly code: ErrorCode
  readonly quota?: Quota
  constructor(code: ErrorCode, message: string, quota?: Quota) {
    super(message)
    this.code = code
    this.quota = quota
  }
}

export type VerifyUser = (accessToken: string) => Promise<string | null> // UUID or null
export interface AgentInput { mode?: 'ai' | 'ask'; searchHistory?: SearchHistory; text: string; timeZone: string; now: string }
export type ToolResult = { ok: true; action: Action } | { ok: false; reason: string }
export type ExecuteTool = (call: ToolCall) => Promise<ToolResult>
export type RunAgent = (input: AgentInput, execute: ExecuteTool, signal?: AbortSignal) => Promise<AgentResult>

/** Each operation uses a fresh short transaction. Use a store-injected server clock. */
export interface Store {
  /** Atomically save or reserve. Only a new AI request returns shouldRun=true. */
  submit(userId: string, input: SubmitInput): Promise<Snapshot & { shouldRun: boolean }>
  search(userId: string, requestId: string, query: HistoryQuery): Promise<Source[]>
  get(userId: string, requestId: string): Promise<Snapshot>
  list(userId: string): Promise<Feed>
  /** Per run at most one action of each kind. Replays reuse the original row. */
  execute(userId: string, requestId: string, call: ToolCall): Promise<Action>
  complete(userId: string, requestId: string, result: AgentResult, progress?: Progress[]): Promise<Snapshot>
  fail(userId: string, requestId: string, message: string, progress?: Progress[]): Promise<Snapshot>
  confirmReminder(userId: string, requestId: string, dueAt: string): Promise<Snapshot>
}
