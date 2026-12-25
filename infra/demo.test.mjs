import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chooseStack } from './demo.mjs'
import { prepareAuth } from './native/dist.mjs'
import { migrate } from './native/migrations.mjs'

test('demo selects only local dev and keeps the existing stack across runs', () => {
  assert.equal(chooseStack({}), 'docker')
  assert.equal(chooseStack({ applePG: true }), 'native')
  assert.equal(chooseStack({ applePG: true, dockerDir: true }), 'docker')
  assert.equal(chooseStack({ explicitNative: true }), 'native')
  assert.equal(chooseStack({ savedUrl: 'http://127.0.0.1:57431' }), 'native')
  const savedUrl = 'http://127.0.0.1:55421'
  assert.equal(chooseStack({ savedUrl, hasNative: true }), 'docker')
  assert.throws(() => chooseStack({ savedUrl, explicitNative: true }))
  for (const url of ['http://127.0.0.1:57531', 'http://127.0.0.1:56421', 'https://example.com']) {
    assert.throws(() => chooseStack({ savedUrl: url }))
  }
})

test('native migrations handle a clean database, existing records and repeat launches', () => {
  for (const [initial, expected] of [[0, ['20261225000100_nota.sql', '20261225000200_history.sql']],
    [1, ['20261225000200_history.sql']], [2, []]]) {
    let stage = initial
    const applied = []
    function sql(query) {
      if (query.startsWith('select to_regclass')) return stage >= 1 ? 'nota.runs' : ''
      if (query.startsWith('select 1 from information_schema.columns')) return stage >= 2 ? '1' : ''
      applied.push(query)
      stage++
    }
    migrate(sql, file => file)
    migrate(sql, file => file)
    assert.deepEqual(applied, expected)
  }
})

test('reuses installed Auth, refuses to extract a corrupt download', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'nota-test-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const dist = join(tmp, 'auth-dist')
  const custom = process.env.NOTA_AUTH_DIR
  delete process.env.NOTA_AUTH_DIR
  t.after(() => { if (custom !== undefined) process.env.NOTA_AUTH_DIR = custom })
  await assert.rejects(prepareAuth(dist, async () => new Response('corrupt')), /SHA-256/)
  assert.equal(existsSync(dist), false)
  mkdirSync(join(dist, 'migrations'), { recursive: true })
  writeFileSync(join(dist, 'gotrue'), '')
  await prepareAuth(dist, () => assert.fail('must not download again'))
})
