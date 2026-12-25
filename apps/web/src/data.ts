import type { ErrorBody, Feed, Note, Snapshot, SubmitInput } from '@nota/contracts'

export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

export function api(token: string) {
  async function call<T>(path: string, body?: object): Promise<T> {
    const response = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(90_000),
    })
    if (!response.ok) {
      const error = await response.json() as ErrorBody
      if (error && error.code) throw new RequestError(error)
      throw new Error()
    }
    return response.json()
  }
  return {
    feed: () => call<Feed>('notes'),
    submit: (input: SubmitInput) => call<Snapshot>('notes', input),
    get: (id: string) => call<Snapshot>('runs/' + encodeURIComponent(id)),
    confirm: (id: string, dueAt: string) => call<Snapshot>('runs/' + encodeURIComponent(id) + '/reminder', { dueAt })
  }
}

export class RequestError extends Error {
  constructor(public body: ErrorBody) {
    super(body.message)
  }
}

export function describe(error: unknown) {
  if (!(error instanceof RequestError)) return '连接中断，请稍后重试。'
  if (error.body.code === 'UNAUTHORIZED') return '登录已失效，请退出后重新登录。'
  if (error.body.code === 'QUOTA_EXCEEDED') return '今日 AI 次数已用完，仍可以仅保存原文。'
  return error.message || '操作失败，请稍后重试。'
}

export function mergeSnapshot(feed: Feed | null, {note, quota}: Snapshot): Feed {
  const otherNotes = feed?.notes.filter(entry => entry.requestId !== note.requestId) ?? []
  const otherActions = feed?.actions.filter(entry => entry.requestId !== note.requestId) ?? []
  return { quota, notes: [note, ...otherNotes], actions: [...note.actions, ...otherActions] }
}

export function matches(note: Note, query: string) {
  const needle = query.trim().toLowerCase()
  return !needle || [note.text, note.summary, ...note.actions.map(a => a.title)]
    .some(text => text?.toLowerCase().includes(needle))
}

export function timestamp(value: string, zone = timeZone) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone
  })
}

export function pendingFor(user: string) {
  try {
    const raw = sessionStorage.getItem('nota.pending')
    if (!raw) return
    const saved = JSON.parse(raw)
    if (saved.user === user && typeof saved.input?.requestId === 'string') return saved.input as SubmitInput
    sessionStorage.removeItem('nota.pending')
  } catch { /* Storage may be disabled. The current tab can still submit. */ }
}
