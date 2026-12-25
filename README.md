# Nota · AI 便签

写下或说出一段话，让 Nota 整理摘要、创建待办和站内提醒。切换到「问历史」，可以从自己的便签里查找答案，并点开引用核对原文。

[看 71 秒实机录屏](delivery/nota-demo.mp4) · [查验收结果](docs/verification.md) · [看 Web、App 与硬件的关系](docs/product-flow.md)

## 本地运行

**体验 AI 整理和历史问答需要自备可用的 DeepSeek API Key。** 克隆仓库不会获得维护者的密钥。没有 Key 也可以注册、登录、保存原文，或观看上方实机录屏。无需配置云端数据库。

准备 Node.js 22.14+、pnpm 12.21.0 和以下任一环境。首次安装需要联网。

- **Apple Silicon**　安装 Homebrew PostgreSQL 17（`brew install postgresql@17`）。启动时自动下载官方 Supabase Auth 2.200.0，校验 SHA-256 后解压至本项目。首次下载约 25 MB，下载受限时可[手动准备](infra/native/README.md)。
- **Docker**　启动 Docker 并安装 Supabase CLI 2.111.0。[Linux CI](https://github.com/super-jerryhu/nota/actions/runs/51808254387) 已验证容器测试库、API 和模型调用，未覆盖 Docker 下的浏览器操作。同一目录请固定使用一种环境。

[下载 ZIP 源码](https://codeload.github.com/super-jerryhu/nota/zip/refs/heads/main) 并解压，在 `nota-main` 目录打开终端。也可使用 Git 克隆，进入 `nota` 目录。

```sh
git clone https://github.com/super-jerryhu/nota.git
cd nota
```

进入项目根目录后安装依赖，创建本地配置。

```sh
pnpm install --frozen-lockfile
cp -n .env.example .env  # PowerShell 请改用下方说明中的命令
```

在项目根目录打开 `.env`，只需在 `DEEPSEEK_API_KEY=` 后填写自己的密钥并保存。示例已预填本次实测的模型名 `deepseek-flash`。请确认账户有可用余额、网络能访问 DeepSeek。只在本机配置，不要提交 `.env` 和 `.local/`。如果使用 PowerShell，可用 `Copy-Item .env.example .env` 创建新配置。

```sh
pnpm demo
```

启动脚本准备依赖、本地数据库、Auth 和网页。看到「Nota 已启动」后打开 [127.0.0.1:5173](http://127.0.0.1:5173)，点「创建账号」，用测试邮箱和至少 6 位的密码注册，无须收信。Ctrl+C 关闭应用并保留数据。Docker 用户另运行 `pnpm local:stop dev` 停止容器。修改前端或密钥后请重启。

如果启动时提示缺少模型配置，请检查仓库根目录的 `.env`（不要只改 `.env.example`）。终端里已有的同名非空环境变量会优先于文件配置。若缺少 Key，网页仍能启动，但不会运行真实 AI。

## 两分钟试用

1. 在「随手记」输入“张总确认了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。”点「AI 整理并执行」，观察两个工具的调用。核对摘要、待办、提醒和剩余 9/10 次，刷新后结果仍在。
2. 在「问历史」点「上次报价」和「查询历史」。点击引用核对“两万元”。只读查询消耗 1 次，不创建行动。换个新账号再问，应该找不到记录。
3. 再试“客户说周五发合同，只记一下”或“明天下午提醒我取快递”。前者只整理，后者需要补齐具体时间。

支持听写的浏览器可点麦克风，说完后核对文字再提交。浏览器可能联网识别语音。AI 整理会把输入发给 DeepSeek，历史问答还会发送命中的原文片段，均可能产生模型费用。请使用合成数据。

## 架构与关键取舍

React 用 Supabase Auth 登录，Fastify 校验身份。一个 LangGraph Agent 按模式限制工具。随手记由 DeepSeek 决定是否创建待办或提醒，服务端核对授权和参数。问历史只开放检索，答案引用本人原文。网页轮询执行进度。PostgreSQL 按账号和请求 ID 去重，短事务预占，事务外调用模型，首个有效结果落库时结算。单进程部署便于本机评审，重启后可回读终态。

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
pnpm verify:live  # 使用真实 DeepSeek 跑六例整理和两例历史问答，需要密钥并消耗模型额度
```

Free 按账号和上海自然日限制 10 次。仅保存原文免费。站内提醒按浏览器时区显示，网页打开时每 15 秒更新到期标记。每条便签最多各建一个待办和提醒。列表可筛选最近 50 条记录。未接入系统推送、外部日历、原生 App 或硬件。

### GitHub Actions

具备权限的维护者可以在 Actions → Nota verification → Run workflow 选择 main。默认仅检查类型和测试。勾选 live 后会启动临时测试数据库、执行并发验证，并在最后的模型测试步骤读取仓库 Secret `DEEPSEEK_API_KEY` 和变量 `DEEPSEEK_MODEL`。克隆仓库不会获得密钥。工作流不发布网站。

## 规格与开发

[范围](openspec/changes/nota-mvp/proposal.md) · [技术设计](openspec/changes/nota-mvp/design.md) · [任务](openspec/changes/nota-mvp/tasks.md) · [协作规则](AGENTS.md) · [工作包](docs/parallel/README.md) · [接口](docs/parallel/contracts.md)

```sh
node docs/parallel/plan.mjs check
npx --yes @fission-ai/openspec@1.2.0 validate nota-mvp --strict --no-interactive
```
