import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import staticFiles from '@fastify/static'
import { createAgent } from '@nota/agent'
import { buildApi, supabaseVerifier } from '@nota/api'
import { createStore } from '@nota/persistence'
import type { RunAgent } from '@nota/contracts'
import { localEnv, type LocalMode } from '../../../infra/local.mjs'
export type { RunAgent, Snapshot, Feed, SubmitInput } from '@nota/contracts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
export function configuredAgent(): RunAgent | undefined {
  const env = join(root, '.env')
  const config = existsSync(env) ? parseEnv(readFileSync(env, 'utf8')) : {}
  const apiKey = process.env.DEEPSEEK_API_KEY || config.DEEPSEEK_API_KEY
  const model = process.env.DEEPSEEK_MODEL || config.DEEPSEEK_MODEL
  if (apiKey && model) return createAgent({ apiKey, model })
}

export async function server(mode: LocalMode, agent?: RunAgent, web = false) {
  const cfg = localEnv(mode)
  const store = createStore(cfg.DATABASE_URL)
  const verify = supabaseVerifier(
    cfg.SUPABASE_URL,
    cfg.SUPABASE_PUBLISHABLE_KEY,
  )
  const app = buildApi({ store, verify, agent })
  app.addHook('onClose', async () => store.close())
  if (web) {
    // Build into a dedicated folder for this local instance, never interpolate secrets.
    const dir = join(root, 'apps/web', 'dist', mode)
    const {
      DEEPSEEK_API_KEY: _key,
      DATABASE_URL: _database,
      ...publicBuildEnv
    } = process.env
    const env = {
      ...publicBuildEnv,
      VITE_SUPABASE_URL: cfg.SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: cfg.SUPABASE_PUBLISHABLE_KEY,
    }
    const build = spawnSync(
      'pnpm',
      ['--filter', '@nota/web', 'build', '--outDir', 'dist/' + mode],
      { cwd: root, env, stdio: 'inherit' },
    )
    if (build.status !== 0) throw Error('Web 构建失败')
    await app.register(staticFiles, { root: dir })
  }
  return app
}
