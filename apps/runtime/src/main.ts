import { configuredAgent, server } from './server.ts'

const agent = configuredAgent()
if (!agent)
  console.warn('缺少 DEEPSEEK_API_KEY 或 DEEPSEEK_MODEL，可登录并仅保存原文。')
const app = await server('dev', agent, true)
const address = await app.listen({
  host: '127.0.0.1',
  port: Number(process.env.PORT || 5173),
})
console.log('Nota 已启动  ' + address)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => void app.close())
