import assert from 'node:assert/strict'
import test from 'node:test'
import { localPorts, validateLocal } from './local.mjs'

function fixture(mode) {
  const [api, db] = localPorts(mode)
  return {
    SUPABASE_URL: 'http://127.0.0.1:' + api,
    DATABASE_URL: 'postgresql://nota_app@127.0.0.1:' + db + '/postgres',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
  }
}

test('development and test stacks cannot be exchanged', () => {
  const dev = fixture('dev')
  const isolated = fixture('test')
  assert.throws(() => localPorts('prod'))
  assert.throws(() => validateLocal('dev', isolated))
  assert.throws(() => validateLocal('test', dev))
  assert.throws(() => validateLocal('test', { ...isolated, DATABASE_URL: dev.DATABASE_URL }))
  assert.equal(validateLocal('test', isolated).VITE_SUPABASE_URL, isolated.SUPABASE_URL)
})

test('reject remote targets, unexpected roles, URL overrides and secret API keys', () => {
  const vars = fixture('dev')
  for (const override of [
    { SUPABASE_URL: 'https://example.com' },
    { DATABASE_URL: vars.DATABASE_URL.replace('nota_app', 'postgres') },
    { DATABASE_URL: vars.DATABASE_URL.replace('127.0.0.1', 'example.com') },
    { DATABASE_URL: vars.DATABASE_URL + '?host=example.com' },
    { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' },
  ]) assert.throws(() => validateLocal('dev', { ...vars, ...override }))
})

test('only public client configuration is provided to Vite', () => {
  const vars = validateLocal('dev', { ...fixture('dev'), VITE_OTHER: 'untrusted' })
  assert.deepEqual(Object.keys(vars).filter(k => k.startsWith('VITE_')),
    ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'])
})
