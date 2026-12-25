# Nota · AI 便签

在网页里写一句话，得到摘要。明确要求办理的事会直接写入你的待办或站内提醒。

[看 58 秒实机录屏](delivery/nota-demo.mp4) · [查验收结果](docs/verification.md) · [看 Web、App 与硬件的关系](docs/product-flow.md)

> 客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。

登录后点「合同跟进」→「AI 整理并执行」。检查摘要中的两万元、右侧的待办和明早九点的提醒，再刷新。新账号应剩 9/10 次，客户不会收到消息。试试“客户说周五发合同，只记一下”，清单应保持不变。

## 在本地运行

准备 Node.js 22.14+ 和 pnpm 12.21.0。首次安装需联网。私有仓库需要读取权限，已克隆可直接进入项目根目录。

```sh
git clone https://github.com/super-jerryhu/nota.git
cd nota
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
```

在根目录 `.env` 填写自己的 `DEEPSEEK_API_KEY` 和支持工具调用的 `DEEPSEEK_MODEL`（本次实测 `deepseek-flash`）。AI 整理会向 DeepSeek 发送输入并产生模型费用。无密钥时可注册、登录、仅保存和运行并发测试。不要提交 `.env` 或 `.local/`。

**选择一种本地数据库启动方式**，启动后再开终端运行网页。两种方式均自动创建隔离的 Auth、业务表和受限应用角色，不需要配置云端数据库或 service role。

1. **Apple Silicon，已实测**。先按[本机启动指南](infra/native/README.md)准备 Homebrew PostgreSQL 17 与官方 Supabase Auth 发行包。执行以下命令并保持终端打开，Ctrl+C 停止并保留数据。

   ```sh
   NOTA_AUTH_DIR="$PWD/.local/auth-dist" node infra/native/start.mjs dev
   ```

2. **Docker 与 Supabase CLI**。准备 Docker 和 Supabase CLI 2.111.0，执行 `pnpm local:start dev`，停止时执行 `pnpm local:stop dev`。此路径在本次机器上未完成端到端测试。请勿在同一工作目录混用两种方式。

等终端显示 ready 后，从项目根目录运行以下命令。

```sh
pnpm dev
```

打开 [本地网页](http://127.0.0.1:5173)，点「创建账号」，使用新的测试邮箱和至少 6 位的密码。本地注册自动确认，无须收信。网页由 Node.js 构建并同源提供，修改前端后重启。仅供本机评审，不要使用真实敏感数据。

## 架构与关键取舍

React 用 Supabase Auth 登录，Fastify 校验身份。单个 LangGraph Agent 让 DeepSeek 决定调用零到两个工具，服务端校验参数和用户意图，写入 PostgreSQL，再把执行结果交还模型。按账号和请求 ID 去重，短事务预占额度，事务外调用模型，首个有效结果落库时结算。首版只做文字和站内提醒，以一次请求和按需回读替代常驻任务服务。

## 验证

```sh
pnpm typecheck
pnpm test
```

另开终端启动独立的 **test** 环境。使用原生方式时执行下方命令，Docker 方式则执行 `pnpm local:start test`。

```sh
NOTA_AUTH_DIR="$PWD/.local/auth-dist" node infra/native/start.mjs test
```

待 test 就绪后在项目根目录执行。每轮会向本地测试库写入新合成账号和样例。

```sh
pnpm verify       # 真实 Auth、数据库与 HTTP，模型替身，无需模型费用
pnpm verify:live  # 使用真实 DeepSeek 跑六例，需要密钥并消耗模型额度
```

Free 按账号和上海自然日限制 10 次。仅保存原文免费。站内提醒按浏览器时区显示，网页打开时每 15 秒更新到期标记。每条便签最多各建一个待办和提醒。可搜索最近 50 条记录。未接入系统推送、外部日历、历史问答、语音、原生 App 或硬件。

## 规格与开发

[范围](openspec/changes/nota-mvp/proposal.md) · [技术设计](openspec/changes/nota-mvp/design.md) · [任务](openspec/changes/nota-mvp/tasks.md) · [协作规则](AGENTS.md) · [工作包](docs/parallel/README.md) · [接口](docs/parallel/contracts.md)

```sh
node docs/parallel/plan.mjs check
npx --yes @fission-ai/openspec@1.2.0 validate nota-mvp --strict --no-interactive
```
