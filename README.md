# Nota

把一句话整理成便签，按用户的意思创建个人待办和站内提醒。

**MVP 方案已确定，应用尚未实现。** 本仓库目前提供 OpenSpec 规格、多 Agent 分工和只读规划工具。没有可运行的应用或线上实例。阅读和检查规范无需任何密钥。

## 一分钟看懂首版

用邮箱和密码登录，在一个页面输入：

> 客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。

预期看到保留金额的摘要、一条发合同待办、一条有明确日期和时区的提醒，今日剩余从 10 变为 9。刷新后仍能打开原文和这两条记录。到点后在页面查看提醒，客户不会收到消息。

如果只说“会上提到下周可能招人，只记一下”，系统只生成摘要。用户也可以选择“仅保存”，不调用模型、不消耗次数。

## 架构与关键取舍

React 使用 Supabase Auth 完成邮箱登录。Node.js 校验用户身份，运行一个 LangGraph Agent，由 DeepSeek 选择创建待办或设置提醒。Supabase PostgreSQL 保存便签、动作和额度。服务端通过短事务去重、预占与结算，前端只展示已保存的结果。首版采用一次文本请求和按需查询，页面根据到期时间显示提醒，省去独立队列和推送服务。

## 范围与入口

| 关注点 | 文档 |
|---|---|
| 必交范围和明确推迟的功能 | [提案与追踪表](openspec/changes/nota-mvp/proposal.md) |
| 用户体验与三端关系 | [用户流程](docs/product-flow.md) |
| 登录、记录和工具 | [记录规格](openspec/changes/nota-mvp/specs/capture/spec.md) · [动作规格](openspec/changes/nota-mvp/specs/agent-actions/spec.md) |
| 数据归属和 Free 每天 10 次 | [技术设计](openspec/changes/nota-mvp/design.md) · [额度规格](openspec/changes/nota-mvp/specs/free-quota/spec.md) |
| 多 Agent 分工 | [派发指南](docs/parallel/README.md) · [接口交接](docs/parallel/contracts.md) · [任务](openspec/changes/nota-mvp/tasks.md) |
| 如何证明交付 | [验证计划](docs/verification.md) · [交付规格](openspec/changes/nota-mvp/specs/delivery/spec.md) · [协作规则](AGENTS.md) |

开发优先用 Supabase CLI 和 Docker 在本地运行 Auth 与 PostgreSQL。云端演示如有需要再建 Nota 独立项目。配置名见 [.env.example](.env.example)。仅公开项目 URL 和 publishable key，数据库连接和模型密钥只交给服务端。

## 检查规格

在仓库根目录使用 Node.js 22 和 npm 运行。首次使用 npx 时需要下载指定版本的 OpenSpec。

```sh
node docs/parallel/plan.mjs check
node docs/parallel/plan.mjs ready
npx --yes @fission-ai/openspec@1.2.0 validate nota-mvp --strict --no-interactive
```

以上仅校验计划和规格。交付前需补齐可复现的启动、账号准备、测试、真实联调与录屏说明。
