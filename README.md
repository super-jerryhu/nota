# Nota

把一段话整理成便签。用户明确交代的事，Nota 可以创建待办、设置站内提醒，也能回查过去说过的话。

> **项目状态 · 规格评审**　仓库已初始化，当前交付为 Markdown、OpenSpec 规范和只读任务规划工具。Web、后端、模型联调与实测报告尚未完成，暂无应用启动命令。浏览规范无需 API Key。

## 第一次使用要解决什么问题

> 客户接受了两万元报价。帮我建一条发合同的待办，明早九点提醒我。不要联系客户。

| 用户想确认什么 | 预期看到什么 |
|---|---|
| 记对了吗 | 原文可以回看，摘要保留两万元报价 |
| 办了什么 | 一条可打开的发合同待办，一条标注具体日期、09:00 和时区的提醒 |
| 会不会联系客户 | 没有外发动作，客户不会收到通知 |
| 刷新或重试后呢 | 两项记录的 ID 不变，Free 今日剩余从 10 变为 9 |

另一个同等重要的例子是“会上说也许下周招人，只记一下”。应保存原文和摘要，不创建任务。更多情形见[用户流程](docs/product-flow.md)。

## 阅读与协作

| 我想了解 | 入口 |
|---|---|
| 多 Agent 如何并行、哪些任务可先做 | [工作包与派发指南](docs/parallel/README.md) · [接口交接](docs/parallel/contracts.md) |
| 本期目标、必交项、加分项、需求与任务对应关系 | [项目提案](openspec/changes/nota-mvp/proposal.md) |
| 输入与展示、草稿、转写 | [C01–C03](openspec/changes/nota-mvp/specs/capture/spec.md) |
| 何时调用工具、追问、拒绝或恢复 | [A01–A07](openspec/changes/nota-mvp/specs/agent-actions/spec.md) |
| Free 每日 10 次如何计算和证明 | [Q01–Q03](openspec/changes/nota-mvp/specs/free-quota/spec.md) |
| 架构、执行边界和待定决策 | [技术设计](openspec/changes/nota-mvp/design.md) |
| 先做什么、怎么判断完成 | [行动清单](openspec/changes/nota-mvp/tasks.md) · [验证计划](docs/verification.md) |
| 可复现交付、README、评测与三分钟录屏 | [D01–D03](openspec/changes/nota-mvp/specs/delivery/spec.md) |
| 怎样维护规格、提交变更 | [协作规则](AGENTS.md) |

## 架构与关键取舍（规划）

React 网页将文字提交给 Node.js 服务。PostgreSQL 用同一事务完成去重、额度预占和任务入队，减少独立队列的维护成本。Worker 运行一个 LangGraph.js Agent，由 DeepSeek 选择工具，服务端校验权限和参数。图检查点负责追问恢复，业务记录负责证明动作成功。先跑通文字、待办、提醒和有来源的历史问答，再扩展语音与移动端。

## 范围

本期以可独立运行的 Web 体验为交付目标。优先加分项是执行过程可视化、评测、三端架构说明和语音校对。原生 App、日历与在线部署列为候选。硬件联调、支付、外发消息和删除工具不在本版范围内。

## 查看和校验规格

本地安装 Node.js 22 及 npm 后，在仓库根目录运行下列命令。首次执行将获取指定版本的 OpenSpec CLI。

```sh
npx --yes @fission-ai/openspec@1.2.0 status --change nota-mvp
npx --yes @fission-ai/openspec@1.2.0 validate nota-mvp --strict --no-interactive
```

这两条命令检查文档结构和格式。功能验收还需要真实模型记录、独立数据库测试和浏览器证据。后续服务端配置字段预留在 [.env.example](.env.example)，不要将真实 Key 写入仓库、浏览器或演示资料。
