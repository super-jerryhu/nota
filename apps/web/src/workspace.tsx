import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Action, Feed, Note, Snapshot, SubmitInput } from '@nota/contracts'
import type { Session } from '@supabase/supabase-js'
import {
  ArrowUpRight, Bell, Check, ChevronDown, CircleCheck, FileText, Lightbulb, LoaderCircle,
  LogOut, NotebookPen, Paperclip, PencilLine, RefreshCw, Search, Sparkles, X
} from 'lucide-react'
import { api, describe, matches, mergeSnapshot, pendingFor, RequestError, timestamp, timeZone } from './data'

const samples = [
  ['整理会议', '会议决定周五再讨论，只总结'],
  ['新建待办', '帮我加个买牛奶的待办'],
  ['设置提醒', '明早九点提醒我取件'],
  ['合同跟进', '客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。'],
]

type Props = { session: Session; logout: () => Promise<void>; brand: ReactNode }

export function Workspace({ session, logout, brand }: Props) {
  const { user } = session
  const client = useMemo(() => api(session.access_token), [session.access_token])
  const [feed, setFeed] = useState<Feed | null>(null)
  const [busy, setBusy] = useState<'load' | 'ai' | 'save' | 'confirm' | 'open' | null>('load')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [now, setNow] = useState(Date.now)
  const [selected, setSelected] = useState<Note>()
  const [pending, setPending] = useState(() => pendingFor(user.id))
  const input = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(false)
  const [tab, setTab] = useState<'todo' | 'reminder'>('todo')

  function remember(value?: SubmitInput) {
    if (!alive.current) return
    setPending(value)
    try {
      if (value) sessionStorage.setItem('nota.pending', JSON.stringify({ user: user.id, input: value }))
      else sessionStorage.removeItem('nota.pending')
    } catch { /* In-memory retries still use the same request ID. */ }
  }

  function receive(result: Snapshot) {
    if (!alive.current) return
    setFeed(previous => mergeSnapshot(previous, result))
    if (result.note.status === 'processing') return
    remember()
    setText(result.note.status === 'failed' ? result.note.text : '')
    setQuery('')
    setTab(result.note.actions.some(a => a.kind === 'reminder') ? 'reminder' : 'todo')
  }

  async function reload() {
    if (busy && busy !== 'load') return
    setBusy('load')
    setError('')
    try {
      const fresh = await client.feed()
      setFeed(fresh)
      if (pending) {
        setText(pending.text)
        const found = fresh.notes.find(n => n.requestId === pending.requestId)
        if (found) receive({note: found, quota: fresh.quota})
        else receive(await client.get(pending.requestId))
      }
    } catch (e) {
      if (e instanceof RequestError && e.body.code === 'NOT_FOUND' && pending) {
        setError('尚未找到上次的记录。可以用原内容重试。')
      } else setError(describe(e))
    } finally { setBusy(null) }
  }

  useEffect(() => {
    alive.current = true
    void reload()
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => { alive.current = false; clearInterval(timer) }
  }, [])

  const running = pending && feed?.notes.some(n => n.requestId === pending.requestId && n.status === 'processing')
  const reset = feed?.quota.resetAt
  useEffect(() => {
    if (busy || error) return
    if (running) {
      const timer = setTimeout(reload, 2000)
      return () => clearTimeout(timer)
    }
    if (reset && Date.parse(reset) <= now) {
      const timer = setTimeout(reload, 5000)
      return () => clearTimeout(timer)
    }
  }, [running, reset, busy, now, error])

  async function submit(mode: SubmitInput['mode']) {
    const content = text.trim()
    if (busy || !content) return
    const same = pending && pending.mode === mode && pending.text === content
    const request = same ? pending : { text: content, mode, requestId: crypto.randomUUID(), timeZone }
    setBusy(mode)
    setError('')
    remember(request)
    try {
      receive(await client.submit(request))
    } catch (e) {
      if (e instanceof RequestError) {
        if (e.body.code === 'QUOTA_EXCEEDED' || e.body.code === 'INVALID_INPUT') remember()
        const quota = e.body.quota
        if (quota) setFeed(f => f && { ...f, quota })
      } else if (alive.current) {
        try {
          receive(await client.get(request.requestId))
          return
        } catch { /* Keep the original request ID for the next retry. */ }
      }
      setError(describe(e))
    } finally { setBusy(null) }
  }

  async function openSource(action: Action) {
    const local = feed?.notes.find(n => n.requestId === action.requestId)
    if (local) { setSelected(local); return }
    setBusy('open')
    try { setSelected((await client.get(action.requestId)).note) }
    catch (e) { setError(describe(e)) }
    finally { setBusy(null) }
  }

  async function confirm(id: string, dueAt: string) {
    setBusy('confirm')
    try {
      const result = await client.confirm(id, dueAt)
      setFeed(f => mergeSnapshot(f, result))
      setTab('reminder')
    } finally { setBusy(null) }
  }

  const notes = feed?.notes.filter(n => matches(n, query)) ?? []
  const todos = feed?.actions.filter(a => a.kind === 'todo') ?? []
  const reminders = feed?.actions.filter(a => a.kind === 'reminder')
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!)) ?? []
  const actions = tab === 'todo' ? todos : reminders
  const disabled = !!busy || !!running
  const quota = feed?.quota
  const exhausted = quota?.remaining === 0
  const initials = user.email?.[0]?.toUpperCase()
  return <>
    <header>
      <div className="page bar">
        {brand}
        <div className="account">
          <span className="avatar">{initials}</span>
          <span className="account-name">{user.email}</span>
          <button className="icon" aria-label="退出登录" title="退出登录" onClick={() => {
            logout().catch(() => setError('退出登录失败，请检查网络后重试。'))
          }}><LogOut/></button>
        </div>
      </div>
    </header>
    <main className="page workspace">
      <div className="workspace-title">
        <h1>我的<span className="underline">便签</span><em>。</em></h1>
        <time>{new Date(now).toLocaleDateString('zh-CN', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'})}</time>
      </div>
      <div className="layout">
        <section className="column">
          <div className="composer paper">
            <div className="compose-top">
              <h2><PencilLine/>随手记</h2>
              <span className="quota" data-testid="quota" title={quota && '重置时间 ' + timestamp(quota.resetAt)}>
                <Sparkles/>今日 AI 剩余 <strong>{quota ? quota.remaining + '/' + quota.limit : '—'}</strong>
              </span>
            </div>
            <textarea aria-label="便签内容" ref={input} placeholder="写下想法，或告诉 Nota 想办的事…" value={text}
              readOnly={disabled} maxLength={8000} onChange={event => {
                setText(event.target.value)
                if (error && feed) setError('')
              }}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing && !exhausted && !disabled)
                  void submit('ai')
              }}/>
            {!text && <div className="examples"><span>试一试</span>{samples.map(([label, sample]) =>
              <button key={label} disabled={disabled} onClick={() => { setText(sample); input.current?.focus() }}>{label}</button>)}</div>}
            {text && <div className="examples counter">{text.length} / 8000</div>}
            <div className="compose-bottom">
              <button className="secondary" onClick={() => submit('save')} disabled={!text.trim() || disabled}>
                {busy === 'save' && <LoaderCircle className="spin"/>}仅保存
              </button>
              <button className="primary" onClick={() => submit('ai')} disabled={!text.trim() || disabled || exhausted}>
                {busy === 'ai' || running ? <><LoaderCircle className="spin"/>整理中…</> : <><Sparkles/>AI 整理并执行</>}
              </button>
            </div>
            <p className="fine">{exhausted ? 'AI 次数已用完，将于 ' + timestamp(quota.resetAt) + ' 重置。仍可仅保存。' : 'AI 会整理文字，并按明确指令创建个人待办或站内提醒。'}</p>
            {error && <p className="notice" role="alert">{error}</p>}
          </div>

          <div className="list-top">
            <h2>最近记录</h2>
            <label className="search"><Search/><input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索最近记录" placeholder="搜索记录"/></label>
            <button className="icon" title="刷新记录" aria-label="刷新记录" disabled={!!busy} onClick={reload}><RefreshCw className={busy === 'load' ? 'spin' : ''}/></button>
          </div>
          <div aria-live="polite" className="entries">
            {notes.map(note => <Entry key={note.requestId} note={note} now={now} confirm={confirm} disabled={!!busy}/>)}
            {!notes.length && <div className="empty">
              <NotebookPen/>
              {busy === 'load' ? '正在读取…' : error && !feed ? '暂时无法读取，点击刷新重试' : query ? '没有匹配的便签' : '写下第一条便签，就会出现在这里'}
            </div>}
          </div>
        </section>
        <aside className="organizer paper">
          <div className="stationery">
            <Paperclip/>
            <h2>行动清单</h2>
            <p>来自你的便签</p>
            <img src="/notebook.svg" alt=""/>
          </div>
          <div className="tabs">
            <button aria-pressed={tab === 'todo'} onClick={() => setTab('todo')}><CircleCheck/>待办 <b>{todos.length}</b></button>
            <button aria-pressed={tab === 'reminder'} onClick={() => setTab('reminder')}><Bell/>提醒 <b>{reminders.length}</b></button>
          </div>
          {actions.length ? actions.map(action => <button className="action-link" disabled={!!busy} key={action.id} onClick={() => openSource(action)}>
            <ActionContent action={action} now={now}/><ArrowUpRight/>
          </button>) : <div className="empty small">
            {tab === 'todo' ? <><CircleCheck/>暂时没有待办</> : <><Bell/>暂时没有提醒</>}
          </div>}
          <div className="aside-footer">{tab === 'todo' ? '明确说“帮我建个待办”，自动加入清单。' : '仅在站内提醒，重新打开也能查看。'}</div>
        </aside>
      </div>
    </main>
    {selected && <Source note={selected} close={() => setSelected(undefined)}/>}
  </>
}

function ActionContent({action, now}: {action: Action; now: number}) {
  const reminder = action.kind === 'reminder'
  const due = action.dueAt && Date.parse(action.dueAt) <= now
  return <span className={'action ' + action.kind}>
    {reminder ? <Bell/> : <CircleCheck/>}
    <span>{action.title}
      {action.dueAt && <small>{due && <b>已到期</b>}{timestamp(action.dueAt)} · {timeZone}</small>}
    </span>
  </span>
}

type EntryProps = { note: Note; now: number; disabled: boolean; confirm: (id: string, dueAt: string) => Promise<void> }

function Entry({note, now, disabled, confirm}: EntryProps) {
  const [problem, setProblem] = useState('')
  async function addTime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const date = new Date(String(new FormData(event.currentTarget).get('dueAt')))
    if (!(date.getTime() > Date.now())) return setProblem('请选择未来时间。')
    setProblem('')
    try { await confirm(note.requestId, date.toISOString()) }
    catch (e) { setProblem(describe(e)) }
  }
  return <article className="entry paper" data-testid="note">
    <div className="meta">
      {note.mode === 'ai' ? <><Sparkles/>AI 整理</> : <><FileText/>仅保存</>}
      <time dateTime={note.createdAt}>{timestamp(note.createdAt)}</time>
    </div>
    {note.summary && <p className="summary">{note.summary}</p>}
    {note.status === 'processing' && <p className="fine">正在处理…</p>}
    {(note.status === 'partial' || note.status === 'failed') &&
      <p className="notice">{note.status === 'partial' ? '部分完成，已创建的动作仍然保留。' : '本次整理失败。'}{note.error}</p>}
    {note.actions.map(action => <div key={action.id} data-testid="action" data-action-id={action.id} className="outcome">
      <span><Check/>{action.kind === 'todo' ? '已创建待办' : '已设置提醒'}</span>
      <ActionContent action={action} now={now}/>
    </div>)}
    {note.pendingReminder && <form className="ask" onSubmit={addTime}>
      <label>什么时候提醒你{note.pendingReminder}？<small>{timeZone}</small>
        <input name="dueAt" type="datetime-local" aria-label="提醒时间" required/>
      </label>
      <button className="secondary" disabled={disabled}>确认提醒</button>
      {problem && <p role="alert" className="notice">{problem}</p>}
    </form>}
    {note.suggestions.length > 0 && <div className="suggestions">
      <span><Lightbulb/>待办建议</span>
      {note.suggestions.map((s, i) => <p key={i}>{s}</p>)}
    </div>}
    {note.summary ? <details><summary>查看原文<ChevronDown/></summary><p>{note.text}</p></details> : <p>{note.text}</p>}
  </article>
}

function Source({note, close}: { note: Note; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} onClose={close} aria-label="便签原文">
    <div className="compose-top"><h2>便签原文</h2><button className="icon" onClick={close} aria-label="关闭"><X/></button></div>
    <p>{note.text}</p><time>{timestamp(note.createdAt)}</time>
  </dialog>
}
