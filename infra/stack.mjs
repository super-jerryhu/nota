// Keep CLI output (including local credentials) out of logs and the Git checkout.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { localPorts, validateLocal } from './local.mjs'

const [command, mode] = process.argv.slice(2)
const [apiPort, dbPort] = localPorts(mode)
if (!['start', 'stop'].includes(command)) throw Error('Choose start or stop')
const root = fileURLToPath(new URL('../', import.meta.url))
const project = 'nota-' + mode
const dir = join(root, '.local', project)
const config = join(dir, 'supabase')
mkdirSync(join(config, 'migrations'), { recursive: true, mode: 0o700 })
const toml = readFileSync(join(root, 'supabase/config.toml'), 'utf8')
  .replace('"nota-dev"', '"' + project + '"')
  .replace('55421', String(apiPort))
  .replace('55422', String(dbPort))
  .replace('55420', String(dbPort - 2))
writeFileSync(join(config, 'config.toml'), toml)

function run(bin, args, input) {
  const result = spawnSync(bin, args, { cwd: dir, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    const hint = result.error?.code === 'ENOENT' ? 'Install ' + bin :
      'Check Docker Desktop, local ports, image availability and CLI versions'
    throw Error(bin + ' ' + args[0] + ' failed for ' + project + '. ' + hint +
      '. CLI output suppressed because it can include keys.')
  }
  return result.stdout
}

function cli(...args) {
  return run('supabase', [...args, '--agent', 'no'])
}

if (command === 'stop') {
  cli('stop')
  console.log(project + ' stopped, local volumes retained.')
} else {
  const source = join(root, 'supabase/migrations')
  const migrations = existsSync(source) ? readdirSync(source).filter(f => f.endsWith('.sql')) : []
  for (const file of migrations) copyFileSync(join(source, file), join(config, 'migrations', file))

  console.log('Starting ' + project + ' (first run may download Docker images)…')
  cli('start', '-x', 'realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor')
  const status = JSON.parse(cli('status', '-o', 'json'))
  const api = 'http://127.0.0.1:' + apiPort
  if (status.API_URL !== api || new URL(status.DB_URL).host !== '127.0.0.1:' + dbPort) {
    throw Error('Unexpected local Supabase ports for ' + project)
  }
  if (migrations.length) {
    cli('migration', 'up', '--local')
    const password = randomBytes(32).toString('hex')
    const vars = {
      SUPABASE_URL: api,
      SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
      DATABASE_URL: 'postgresql://nota_app:' + password + '@127.0.0.1:' + dbPort + '/postgres',
    }
    validateLocal(mode, vars)
    // Only the CLI-created local cluster can receive this password. No credentials in argv.
    run('docker', ['exec', '-i', 'supabase_db_' + project, 'psql', '-U', 'supabase_admin',
      '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], "ALTER ROLE nota_app PASSWORD '" + password + "';\n")
    const file = join(root, '.local', mode + '.env')
    writeFileSync(file, Object.entries(vars).map(([k, v]) => k + '=' + v).join('\n') + '\n', { mode: 0o600 })
    console.log(project + ' ready. Restart any Nota server to load the new local credentials.')
  } else {
    console.log(project + ' ready. No migrations yet. Run start again after adding the nota_app role.')
  }
}
