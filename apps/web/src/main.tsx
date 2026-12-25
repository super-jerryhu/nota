import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from 'lucide-react'
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { Workspace } from './workspace'
import './style.css'

const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

function Login({ client }: { client: SupabaseClient }) {
  const [register, setRegister] = useState(false)
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function auth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const credentials = { email: String(fields.get('email')).trim(), password: String(fields.get('password')) }
    setBusy(true)
    setMessage('')
    try {
      const { error, data } = register
        ? await client.auth.signUp(credentials)
        : await client.auth.signInWithPassword(credentials)
      if (error) {
        const problems: Record<string, string> = {
          invalid_credentials: '邮箱或密码不正确，请检查后重试。',
          email_not_confirmed: '请先点击邮箱中的验证链接，再回来登录。',
          user_already_exists: '邮箱已注册，请切换到登录。',
          weak_password: '密码强度不足，请使用更长的密码。',
          over_request_rate_limit: '操作太频繁，请稍后再试。',
        }
        setMessage(problems[error.code ?? ''] ?? (register ? '注册失败，请检查邮箱和密码，稍后重试。' : '暂时无法登录，请检查网络后重试。'))
      } else if (register && !data.session) {
        setMessage('请前往邮箱完成验证，然后回来登录。')
        setRegister(false)
      }
    } catch {
      setMessage('暂时无法连接登录服务，请稍后再试。')
    } finally {
      setBusy(false)
    }
  }

  return <main className="login">
    <div className="login-shell">
      <section className="intro">
        <Brand />
        <h1>写下想法，<br/>让它<span className="underline">发生</span><em>。</em></h1>
        <p>一句话，整理出摘要、待办和提醒。</p>
        <img className="art" src="/notebook.svg" alt="" />
      </section>
      <section className="access">
        <form onSubmit={auth}>
          <h2>{register ? '创建账号' : '欢迎回来'}</h2>
          <p>{register ? '用邮箱开始你的第一条便签。' : '登录 Nota，继续你的记录。'}</p>
          <label htmlFor="email">邮箱</label>
          <div className="field"><Mail/><input id="email" name="email" type="email" autoComplete="email" placeholder="你的邮箱地址" required /></div>
          <label htmlFor="password">密码</label>
          <div className="field">
            <LockKeyhole/>
            <input id="password" name="password" type={reveal ? 'text' : 'password'} minLength={register ? 6 : undefined} autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? '至少 6 位字符' : '输入密码'} required />
            <button className="icon" type="button" aria-label={reveal ? '隐藏密码' : '显示密码'} onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff/> : <Eye/>}</button>
          </div>
          {message && <p className="notice" role="alert">{message}</p>}
          <button className="primary" disabled={busy}>{register ? '注册' : '登录'} {busy ? <LoaderCircle className="spin"/> : <ArrowRight/>}</button>
          <div className="switch">{register ? '已有账号？' : '还没有账号？'}
            <button type="button" disabled={busy} className="link" onClick={() => { setRegister(!register); setReveal(false); setMessage('') }}>
              {register ? '去登录' : '创建账号'}
            </button>
          </div>
        </form>
      </section>
    </div>
  </main>
}

function Brand() {
  return <div className="brand"><img alt="" src="/nota.svg" width="38" height="38"/>Nota</div>
}

function App({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (event === 'SIGNED_OUT') {
        try { sessionStorage.removeItem('nota.pending') } catch { /* Storage disabled */ }
      }
      setSession(next)
    })
    return () => subscription.unsubscribe()
  }, [client])
  if (session === undefined) return <main className="loading"><LoaderCircle className="spin" aria-label="正在恢复登录"/></main>
  if (!session) return <Login client={client}/>
  return <Workspace key={session.user.id} session={session} brand={<Brand/>} logout={async () => {
    const { error } = await client.auth.signOut({ scope: 'local' })
    if (error) throw error
  }}/>
}

const root = createRoot(document.getElementById('root')!)
if (url && publishableKey) {
  root.render(<App client={createClient(url, publishableKey)} />)
} else {
  root.render(<main className="loading"><Brand/><p>登录服务尚未配置，请检查本地 Supabase 配置后重新构建网页。</p></main>)
}
