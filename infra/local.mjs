import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const pairs = {
  dev: [[55421, 55422], [57431, 57432]],
  test: [[56421, 56422], [57531, 57532]],
}

export function localPorts(mode) {
  if (!Object.hasOwn(pairs, mode)) throw Error('Choose dev or test')
  return pairs[mode][0]
}

// Never inherit a hosted URL from the developer's shell or another project's .env.
export function validateLocal(mode, values) {
  localPorts(mode)
  const { SUPABASE_URL: auth, SUPABASE_PUBLISHABLE_KEY: key, DATABASE_URL: db } = values
  let url
  try { url = new URL(db) } catch { throw Error('Invalid local DATABASE_URL') }
  const matched = pairs[mode].some(([apiPort, dbPort]) =>
    auth === 'http://127.0.0.1:' + apiPort && url.host === '127.0.0.1:' + dbPort)
  if (!matched || !['postgresql:', 'postgres:'].includes(url.protocol) ||
      url.username !== 'nota_app' || url.search || url.hash) {
    throw Error('Refusing unexpected local Nota project or database role')
  }
  if (!key || key.startsWith('sb_secret_')) throw Error('Expected a local publishable key')
  return {
    DATABASE_URL: db,
    SUPABASE_URL: auth,
    SUPABASE_PUBLISHABLE_KEY: key,
    VITE_SUPABASE_URL: auth,
    VITE_SUPABASE_PUBLISHABLE_KEY: key,
  }
}

export function localEnv(mode) {
  localPorts(mode)
  const path = new URL('../.local/' + mode + '.env', import.meta.url)
  let raw
  try { raw = readFileSync(path, 'utf8') }
  catch { throw Error('Run pnpm local:start ' + mode + ' first') }
  return validateLocal(mode, parseEnv(raw))
}
