// Read-only planning helper. No network, credentials, writes or agent calls.
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const plan = JSON.parse(read('./plan.json'))
const base = 'openspec/changes/' + plan.change
const taskDoc = read('../../' + base + '/tasks.md')
const tasks = new Map([...taskDoc
  .matchAll(/^- \[[ xX]\] (\d+\.\d+) (.+)$/gm)].map(([, id, text]) => [id, text]))
const index = new Map(plan.packages.map(p => [p.id, p]))
const extras = plan.packages.filter(p => p.priority === 'P1').map(p => p.id)
const join = plan.optionalJoin

function graph(selected) {
  const jobs = new Map()
  for (const p of plan.packages) {
    if (p.priority === 'P1' && !selected.includes(p.id)) continue
    const after = [...p.after], requires = [...p.requires]
    if (p.id === join.id) {
      after.push(...selected)
      for (const id of selected) requires.push(...(join.requiresIfSelected[id] ?? []))
    }
    jobs.set(p.id, { ...p, after, requires })
  }
  const visited = new Set(), path = new Set()
  function visit(id) {
    if (visited.has(id)) return
    assert(jobs.has(id), '未启用或未知的依赖 ' + id)
    assert(!path.has(id), '循环依赖 ' + id)
    path.add(id)
    jobs.get(id).after.forEach(visit)
    path.delete(id)
    visited.add(id)
  }
  for (const id of jobs.keys()) visit(id)
  return jobs
}

function check() {
  assert.equal(index.size, plan.packages.length, '重复编号')
  assert(index.has(join.id) && index.get(join.id).priority === 'P0')
  const covered = new Set(), owners = []
  for (const p of graph(extras).values()) {
    assert(['P0','P1'].includes(p.priority) && p.goal && p.verify && p.write.length && p.tasks.length, p.id)
    for (const key of p.requires) assert(Object.hasOwn(plan.gates, key), key)
    for (const id of p.tasks) {
      assert(tasks.has(id), '找不到 SDD 任务 ' + id)
      covered.add(id)
    }
    for (const file of p.write) {
      assert(file && !file.startsWith('/') && !file.includes('..'), file)
      for (const [other, owner] of owners) {
        const overlap = file === other || (file.endsWith('/') && other.startsWith(file)) ||
          (other.endsWith('/') && file.startsWith(other))
        assert(!overlap, '写入范围重叠 ' + owner + ' / ' + p.id + ' ' + file)
      }
      owners.push([file,p.id])
    }
  }
  assert.deepEqual(covered, new Set(tasks.keys()), '存在未分配的 SDD 任务')
  for (const id of tasks.keys()) {
    const names = plan.packages.filter(p => p.tasks.includes(id)).map(p => p.id)
    assert(taskDoc.split('\n').includes('| ' + id + ' | ' + names.join('、') + ' |'), '任务分工表未同步 ' + id)
  }
  const required = new Set([...graph([]).values()].flatMap(p => p.tasks))
  for (const id of tasks.keys()) if (!id.startsWith('5.')) assert(required.has(id), 'P0 未覆盖 ' + id)
  for (const id of extras) graph([id])
}

function run() {
  check()
  const [cmd = 'check', ...args] = process.argv.slice(2)
  assert(['check','ready','brief'].includes(cmd), '可用命令为 check / ready / brief')
  if (cmd === 'check') {
    assert(!args.length)
    console.log(index.size + ' 个工作包，覆盖 ' + tasks.size + ' 项 SDD 任务。依赖无环，声明的写入路径无重叠。')
    return
  }
  const target = cmd === 'brief' ? args.shift() : null
  const opts = { done: [], running: [], with: [], gates: [] }
  for (const flag of args) {
    const match = /^--(done|running|with|gates)=([A-Za-z0-9,]+)$/.exec(flag)
    assert(match, '参数格式错误 ' + flag)
    opts[match[1]].push(...match[2].split(','))
  }
  for (const id of opts.with) assert(extras.includes(id), '未知加分项 ' + id)
  for (const key of opts.gates) assert(Object.hasOwn(plan.gates, key), '未知前提 ' + key)
  const jobs = graph([...new Set(opts.with)])
  const done = new Set(opts.done), running = new Set(opts.running)
  for (const id of [...done, ...running]) {
    assert(jobs.has(id), '工作包未启用 ' + id)
    assert(!(done.has(id) && running.has(id)), '状态冲突 ' + id)
    for (const dep of jobs.get(id).after) assert(done.has(dep), id + ' 缺少已合入的 ' + dep)
  }
  const missing = p => [...p.after.filter(id => !done.has(id)),
    ...p.requires.filter(key => !opts.gates.includes(key)).map(key => key + ' — ' + plan.gates[key])]
  if (cmd === 'ready') {
    const pending = [...jobs.values()].filter(p => !done.has(p.id) && !running.has(p.id))
    const ready = pending.filter(p => !missing(p).length)
    console.log('可派发', ready.map(p => p.id).join('、') || '无')
    for (const p of pending) {
      if (p.after.every(id => done.has(id)) && missing(p).length)
        console.log(p.id + ' 待满足', missing(p).join('、'))
    }
    return
  }
  const p = jobs.get(target)
  assert(p, '未找到或未启用工作包，P1 需 --with=工作包编号')
  const blockers = missing(p)
  if (done.has(target) || running.has(target)) blockers.push('已完成或执行中，不重复派发')
  if (blockers.length) {
    console.log('【仅预览，禁止派发】' + blockers.join('、'))
    process.exitCode = 2
  }
  console.log([
    '负责 Nota 工作包 ' + p.id + ' · ' + p.name + '。仅在主控分配的独立 worktree 和基线提交上工作。',
    '先读 AGENTS.md、docs/parallel/README.md、' + base + '/ 下的 proposal.md、design.md、对应规格及任务。',
    '可写路径仅限 ' + p.write.join('、') + '。目录内含本包测试。跨包修改请向主控提交最小契约变更请求。',
    ...p.tasks.filter(id => p.id !== join.id || !id.startsWith('5.') ||
      opts.with.some(key => index.get(key).tasks.includes(id))).map(id => id + ' ' + tasks.get(id)),
    '本包只负责以下部分，关联任务由主控综合验收后勾选。',
    p.goal, '独立验收要求：' + p.verify,
    ...(p.id === join.id ? ['仅验证已选 P1：' + (opts.with.join('、') || '无')] : []),
    '不要修改共享进度、合并主分支或发布。返回基线 SHA、提交、变更文件、测试命令与实测、替身范围、未验证项和阻塞。'
  ].join('\n'))
}
try { run() } catch (error) { console.error(error.message); process.exitCode = 1 }
