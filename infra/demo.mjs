// One foreground command. Only child processes owned by this invocation are stopped.
import { fork, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localEnv } from './local.mjs'
import { prepareAuth } from './native/dist.mjs'

export function chooseStack({ savedUrl, explicitNative, hasNative, dockerDir, applePG }) {
  if (savedUrl === 'http://127.0.0.1:57431') return 'native'
  if (savedUrl === 'http://127.0.0.1:55421') {
    if (explicitNative) throw Error('当前目录使用 Docker，请取消 NOTA_AUTH_DIR。')
    return 'docker'
  }
  if (savedUrl) throw Error('只支持本地开发库。')
  if (explicitNative || hasNative) return 'native'
  return applePG && !dockerDir ? 'native' : 'docker'
}

function listening(port) {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port })
    function finish(value) { socket.destroy(); resolve(value) }
    socket.on('connect', () => finish(true)).on('error', () => finish(false))
    socket.setTimeout(1000, () => finish(false))
  })
}

async function checkExisting(cfg) {
  // These credentials come only from a validated local dev file, never a shell DB URL.
  const { Client } = createRequire(new URL('../packages/persistence/package.json', import.meta.url))('pg')
  const client = new Client({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 3000 })
  try {
    await client.connect()
    await client.query('select is_question from nota.notes limit 0')
  } catch {
    throw Error('当前本地开发库不可用或缺少迁移，请先停止旧版 dev 环境，再运行 pnpm demo。')
  } finally {
    await client.end()
  }
}

async function main() {
  const port = Number(process.env.PORT || 5173)
  if (await listening(port)) throw Error('网页端口 ' + port + ' 已占用，请先停止旧应用或另设 PORT。')

  const dist = resolve(process.env.NOTA_AUTH_DIR || '.local/auth-dist')
  const cfg = existsSync('.local/dev.env') ? localEnv('dev') : null
  const stack = chooseStack({
    savedUrl: cfg?.SUPABASE_URL, explicitNative: Boolean(process.env.NOTA_AUTH_DIR),
    hasNative: existsSync('.local/native/dev/pg/PG_VERSION') || existsSync(resolve(dist, 'gotrue')),
    dockerDir: existsSync('.local/nota-dev/supabase/config.toml'),
    applePG: process.platform === 'darwin' && process.arch === 'arm64' &&
      existsSync('/opt/homebrew/opt/postgresql@17/bin/pg_ctl'),
  })
  const base = stack === 'native' ? 57431 : 55421
  const ports = await Promise.all([listening(base), listening(base + 1)])
  if (ports.some(Boolean) && (!cfg || !ports.every(Boolean))) {
    throw Error('本地端口被占用或服务未就绪。请检查同一台机器上运行的 Nota 实例。')
  }

  const env = { ...process.env }
  delete env.DEEPSEEK_API_KEY
  if (!existsSync('node_modules/tsx/package.json')) {
    const install = spawnSync('pnpm', ['install', '--frozen-lockfile'], {
      env, stdio: 'inherit', shell: process.platform === 'win32',
    })
    if (install.status !== 0) {
      throw Error('请先运行 pnpm install --frozen-lockfile。')
    }
  }
  let native, web, stopping = false
  function stop(code) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    web?.kill()
    native?.kill()
  }
  function startWeb() {
    if (stopping) return
    web = spawn(process.execPath, ['--import', 'tsx', 'apps/runtime/src/main.ts'], { stdio: 'inherit' })
    web.once('exit', code => stop(code ?? 1))
    web.once('error', () => stop(1))
  }
  if (ports.every(Boolean)) {
    await checkExisting(cfg)
    console.log('复用正在运行的本机 Nota dev 环境。')
  } else if (stack === 'native') {
    await prepareAuth(dist)
    native = fork('infra/native/start.mjs', ['dev'], { env: { ...env, NOTA_AUTH_DIR: dist } })
    native.once('message', msg => { if (msg === 'ready') startWeb() })
    native.once('exit', () => stop(1))
    native.once('error', () => stop(1))
  } else {
    if (spawnSync(process.execPath, ['infra/stack.mjs', 'start', 'dev'], { env, stdio: 'inherit' }).status !== 0) {
      throw Error('请检查 Docker 和 Supabase CLI，或按 infra/native/README.md 准备本机环境。')
    }
    console.log('Docker 开发库会保留运行，结束后可执行 pnpm local:stop dev。')
  }
  process.once('SIGTERM', () => stop(0))
  process.once('SIGINT', () => stop(0))
  if (!native) startWeb()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
