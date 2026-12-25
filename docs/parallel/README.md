# 多 Agent 开发 · MVP

[任务表](../../openspec/changes/nota-mvp/tasks.md)与[工作包](plan.json)一一对应。本轮已集成，结果见[验收记录](../verification.md)。产品运行时只有一个 Agent。

| 阶段 | 工作包 | 可以独立验证什么 |
|---|---|---|
| 同时准备 | BASE、SPEC、CASES | 环境、接口样本、用户预期，三者互不依赖 |
| 四条开发线 | DB、API、MODEL、WEB | BASE 与 SPEC 合入后即可各自启动。真库测试、接口替身、脚本化模型、前端模拟 HTTP |
| 本地联调 | CHECK | 四条线与 CASES 合入后统一装配，真实 Auth 与数据库，替身模型验证并发和隔离 |
| 真实验收 | ACCEPT | CHECK 通过并配置服务端模型后，复核两种写工具、历史查询和额度 |
| 交付 | SHIP | 干净目录启动、说明、录屏 |

若只有三个执行位，第二轮先做 DB、MODEL、WEB，空出一个执行位再做 API。额度和身份验证不能只靠模拟结果。详见[接口交接](contracts.md)。

## 只读调度

在项目根目录使用 Node.js。命令只根据本地清单和传入状态给建议，不创建任务、读密钥或修改仓库。

```sh
node docs/parallel/plan.mjs check
node docs/parallel/plan.mjs ready
node docs/parallel/plan.mjs brief SPEC
node docs/parallel/plan.mjs ready --done=BASE,SPEC,CASES --running=WEB
node docs/parallel/plan.mjs brief DB --done=BASE,SPEC
node docs/parallel/plan.mjs ready --done=BASE,SPEC,CASES,DB,API,MODEL,WEB,CHECK --gates=deepseek
```

`--done` 填已验收合入的工作包及其依赖，`--running` 排除执行中的包，`--gates=deepseek` 表示主控已确认模型配置可用，不填 Key。工作包未就绪时 brief 仅供预览。旧版加分包和 --with 参数已退出本期计划。

## 隔离与合并

1. 主控提供包含前置提交的基线、独立分支和 worktree。每个运行实例分配独立端口与本地项目名。可重置测试实例不得与开发库、其他包或远端项目共用。
2. 按清单的 write 路径分工。BASE 只写本地环境与根配置，DB 独占迁移。各模块自行维护目录内依赖和测试，BASE 初始化后由主控统一更新根锁文件。接口修改由 SPEC 处理。
3. CHECK 只负责入口装配和测试，缺陷退回原包。合入前检查文件范围、命令、实际结果、替身和缺口。主控复验后更新勾选。无需为本轮创建独立 Worker、评测服务或加分分支。
