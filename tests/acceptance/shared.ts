import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { localEnv } from '../../infra/local.mjs'
import {
  server,
  type RunAgent,
  type SubmitInput,
  type Feed,
  type Snapshot,
} from '../../apps/runtime/src/server.ts'

export const config = localEnv('test')
export async function user() {
  const credentials = {
    email: 'nota-' + randomUUID() + '@example.org',
    password: randomUUID(),
  }
  async function auth(path: string): Promise<string> {
    const response = await fetch(config.SUPABASE_URL + '/auth/v1/' + path, {
      method: 'POST',
      redirect: 'error',
      headers: {
        apikey: config.SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(credentials),
    })
    assert.equal(
      response.status,
      200,
      'Auth ' + path + ' returned ' + response.status,
    )
    const data = await response.json()
    assert.ok(data.access_token)
    return data.access_token
  }
  return {
    token: await auth('signup'),
    login: () => auth('token?grant_type=password'),
  }
}

export function input(
  text: string,
  mode: SubmitInput['mode'] = 'ai',
): SubmitInput {
  return { requestId: randomUUID(), text, mode, timeZone: 'Asia/Shanghai' }
}

export async function harness(agent: RunAgent) {
  const app = await server('test', agent)
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  async function send(token: string, path: string, body?: unknown) {
    const response = await fetch(url + '/api/' + path, {
      redirect: 'error',
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  async function ok<T>(
    token: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const r = await send(token, path, body)
    assert.equal(r.status, 200, path + ' ' + (r.data.code || ''))
    return r.data
  }
  return {
    send,
    close: () => app.close(),
    feed: (token: string) => ok<Feed>(token, 'notes'),
    submit: (token: string, body: SubmitInput) =>
      ok<Snapshot>(token, 'notes', body),
    get: (token: string, id: string) => ok<Snapshot>(token, 'runs/' + id),
    confirm: (token: string, id: string, dueAt: string) =>
      ok<Snapshot>(token, 'runs/' + id + '/reminder', { dueAt }),
  }
}
