// Foreground local-only fallback for machines that cannot run the Supabase Docker images.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { accessSync, constants, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { validateLocal } from '../local.mjs'
import { migrate } from './migrations.mjs'

process.umask(0o077)
const mode = process.argv[2]
if (!['dev', 'test'].includes(mode) || !process.env.NOTA_AUTH_DIR) {
  throw Error('Usage: NOTA_AUTH_DIR=/path/to/auth node infra/native/start.mjs dev|test')
}
const host = '127.0.0.1'
const port = mode === 'dev' ? 57431 : 57531
const pgPort = String(port + 1)
const url = 'http://' + host + ':' + port
const root = fileURLToPath(new URL('../../', import.meta.url))
const dir = join(root, '.local/native', mode)
const envFile = join(root, '.local', mode + '.env')
const dist = resolve(process.env.NOTA_AUTH_DIR)
const env = { LC_ALL: 'C', HOME: process.env.HOME, PATH: '/opt/homebrew/opt/postgresql@17/bin:' + process.env.PATH }
const read = name => readFileSync(join(dir, name), 'utf8').trim()

function run(bin, args, input) {
  const {status, stdout} = spawnSync(bin, args, {env, cwd: dir, input, encoding: 'utf8'})
  if (status !== 0) throw Error(bin + ' failed. Check PostgreSQL 17 and .local/native/' + mode + '/pg.log')
  return stdout.trim()
}

function sql(input) {
  return run('psql', ['-XqAt', '-h', dir, '-p', pgPort, '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', '-'], input)
}

function secret(name, prefix = '') {
  if (!existsSync(join(dir, name))) {
    writeFileSync(join(dir, name), prefix + randomBytes(32).toString('hex'), {flag: 'wx'})
  }
  const value = read(name)
  if (!/^[a-f0-9]{48,72}$/.test(value.slice(prefix.length)) || !value.startsWith(prefix)) {
    throw Error('Invalid local credential file ' + name)
  }
  return value
}

function initialize() {
  if (!run('pg_ctl', ['--version']).includes(' 17.')) throw Error('PostgreSQL 17 is required')
  if (!existsSync(join(dir, 'pg/PG_VERSION'))) {
    secret('pass')
    run('initdb', ['-D', join(dir,'pg'), '-U', 'postgres', '--encoding=UTF8', '--locale=C',
      '--auth-host=scram-sha-256', '--auth-local=trust', '--pwfile=pass'])
    writeFileSync(join(dir, 'pg/postgresql.conf'),
      "\nlisten_addresses='127.0.0.1'\nport=" + pgPort +
      "\nunix_socket_directories='" + dir.replaceAll("'", "''") + "'\n", {flag: 'a'})
  }
  if (read('pg/PG_VERSION') !== '17' || existsSync(join(dir, 'pg/postmaster.pid'))) {
    throw Error('Expected a stopped Nota PostgreSQL 17 cluster. No reset performed.')
  }
  run('pg_ctl', ['-D', join(dir,'pg'), '-l', join(dir,'pg.log'), '-w', 'start'])
}

function startAuth() {
  const password = secret('authpass')
  if (!existsSync(join(dir, 'ready'))) {
    sql(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create role supabase_auth_admin login password '${password}';
      create schema auth authorization supabase_auth_admin;
      create schema extensions;
      create extension pgcrypto schema extensions;
      create extension "uuid-ossp" schema extensions;
      alter role supabase_auth_admin set search_path=auth,public,extensions;
      grant usage on schema extensions to supabase_auth_admin;
    `)
    writeFileSync(join(dir, 'ready'), '')
  }
  const db = 'postgres://supabase_auth_admin:' + password + '@127.0.0.1:' + pgPort + '/postgres?sslmode=disable'
  const log = openSync(join(dir, 'auth.log'), 'a')
  return spawn(join(dist, 'gotrue'), [], {
    cwd: dist, stdio: ['ignore', log, log], env: {
      ...env, PORT: String(port + 2), GOTRUE_API_PORT: String(port + 2), GOTRUE_API_HOST: host,
      GOTRUE_JWT_SECRET: secret('signing'), GOTRUE_JWT_EXP: '3600', GOTRUE_JWT_AUD: 'authenticated',
      GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated', GOTRUE_JWT_ADMIN_ROLES: 'service_role',
      GOTRUE_DB_DRIVER: 'postgres', DB_NAMESPACE: 'auth', GOTRUE_DB_NAMESPACE: 'auth',
      DATABASE_URL: db, GOTRUE_DB_DATABASE_URL: db, API_EXTERNAL_URL: url + '/auth/v1',
      GOTRUE_SITE_URL: 'http://localhost:5173', GOTRUE_MAILER_AUTOCONFIRM: 'true',
      GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true', GOTRUE_DISABLE_SIGNUP: 'false',
      GOTRUE_RATE_LIMIT_TOKEN_VERIFICATIONS: '1500', GOTRUE_RATE_LIMIT_SIGN_IN_SIGN_UP: '180',
    },
  })
}

// Adapt the SDK's /auth/v1 path to a standalone GoTrue. No data or storage endpoints.
function gateway(key) {
  return http.createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'access-control-allow-headers': req.headers['access-control-request-headers'] || 'apikey,authorization,content-type',
    }
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
    if (!req.url.startsWith('/auth/v1/') || req.headers.apikey !== key) return res.writeHead(403, cors).end()
    const target = http.request({
      hostname: host, port: port + 2, path: req.url.slice(8), method: req.method,
      headers: {...req.headers, host: host + ':' + port},
    }, upstream => {
      res.writeHead(upstream.statusCode, {...upstream.headers, ...cors})
      upstream.pipe(res)
    })
    target.on('error', () => res.writeHead(502, cors).end())
    req.pipe(target)
  })
}

for (const n of [port, port + 1, port + 2]) {
  const probe = net.createServer().listen(n, host)
  await once(probe, 'listening')
  probe.close()
}
accessSync(join(dist, 'gotrue'), constants.X_OK)
accessSync(join(dist, 'migrations'), constants.R_OK)
if (existsSync(envFile) && parseEnv(readFileSync(envFile, 'utf8')).SUPABASE_URL !== url) {
  throw Error('A different local configuration exists. Keep the two setups separate.')
}

mkdirSync(dir, {recursive: true})
initialize()
let child, server
function stop(code) {
  server?.close()
  child?.kill()
  run('pg_ctl', ['-D', join(dir,'pg'), '-m', 'fast', '-w', 'stop'])
  process.exit(code)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
if (process.send) process.on('disconnect', () => stop(0))

try {
  child = startAuth()
  child.on('error', () => stop(1))
  child.on('exit', () => { console.error('Auth stopped. Check .local/native/' + mode + '/auth.log'); stop(1) })
  for (let i = 0; ; i++) {
    const response = await fetch('http://127.0.0.1:' + (port + 2) + '/health').catch(() => null)
    if (response?.ok) break
    if (i >= 150) throw Error('Auth failed to become ready.')
    await sleep(200)
  }
  migrate(sql, file => readFileSync(join(root, 'supabase/migrations', file), 'utf8'))
  const app = secret('app')
  const key = secret('public', 'sb_publishable_')
  sql("alter role nota_app password '" + app + "';")
  const config = {
    SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key,
    DATABASE_URL: 'postgresql://nota_app:' + app + '@127.0.0.1:' + pgPort + '/postgres',
  }
  validateLocal(mode, config)
  server = gateway(key).listen(port, host)
  await once(server, 'listening')
  writeFileSync(envFile, Object.entries(config).map(([k,v]) => k + '=' + v).join('\n') + '\n')
  process.send?.('ready')
  console.log('Nota ' + mode + ' ready on ' + url + '. Ctrl+C stops this stack and retains data.')
} catch (err) {
  console.error(err.message)
  stop(1)
}
