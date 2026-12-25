# Nota 多 Agent 并行开发计划

这份计划安排多个开发 Agent 协作。产品运行时依旧是一个 LangGraph Agent。[SDD 任务](../../openspec/changes/nota-mvp/tasks.md)定义交付结果，[工作包清单](plan.json)定义谁可以改哪里、什么时候可以开始、拿什么交接。一个需求可能需要多个包共同验收。

**首轮可独立启动 BASE、SPEC、CASES。** 三者从同一基线分支出发。当前仅完成规划，没有派发开发任务。建议一个主控负责契约、评审、合并及最终验收，按实际并发数分配工作包。

## 1. 给主控的快速入口

在仓库根目录使用 Node.js 22 运行，工具只读本地文件，不安装依赖、不联网、不修改工作树，也不会自行调度 Agent。

```sh
node docs/parallel/plan.mjs check
node docs/parallel/plan.mjs ready
node docs/parallel/plan.mjs brief SPEC
```

`brief` 生成可直接交给对应 Agent 的任务说明。主控同时提供基线 SHA、独立工作目录、分支和测试资源。若出现“仅预览”，先满足列出的依赖。以下为不同进度下的调度演练，不代表工作已完成。

```sh
# 三个准备包已验收，额度和授权规则已确定
node docs/parallel/plan.mjs ready --done=BASE,SPEC,CASES --gates=quota,policy
# 有两个包正在开发，同时纳入时间线和评测
node docs/parallel/plan.mjs ready --done=BASE,SPEC,CASES --running=DB,WEB --gates=quota,policy --with=TRACE,EVAL
# 生成数据库和网页任务说明
node docs/parallel/plan.mjs brief DB --done=BASE,SPEC --gates=quota
node docs/parallel/plan.mjs brief WEB --done=BASE,SPEC
```

- `--done` 只列主控已验收并合入共同基线的包，包含传递依赖。`--running` 排除已在做的包。只读工具不保存状态，每次使用最新清单。
- `--with` 指定本次选中的 P1。缺省只排 P0。整个调度周期传同一组选择，变更范围时重新检查汇合点。
- `--gates` 是主控已核实的条件。只填条件名称，绝不粘贴 Key。工具依赖输入记录，不能替代实际审批、检查 Git 或判断测试是否真的通过。

| 条件 | 满足时机 | 未满足时仍能推进 |
|---|---|---|
| quota | 业务日、部分成功计次和等待期限已确定 | DB、JOBS 暂缓，其余按依赖开始 |
| policy | 明确个人写操作的授权与确认规则 | TOOLS 暂缓，其余使用允许、追问、拒绝三类样本 |
| deepseek | 服务端已配置可用于联调的模型和 Key | 可运行到 CHECK，LIVE 与 ACCEPT 等待 |
| scope | 交付范围确定，主控已接好选中模块并固定集成提交 | 可验证各包，无最终通过结论 |
| asr | 仅选 VOICE 时需要真实转写和可测试浏览器 | 可先用替身做录音校对，未选 VOICE 时不影响验收 |

## 2. 怎样拆分与汇合

```mermaid
flowchart TD
    BASE[BASE 工程底座] --> F{共享契约可用}
    SPEC[SPEC 共享契约] --> F
    CASES[CASES 验收样本] --> QA
    F --> DB[DB 数据与额度]
    F --> API[API 身份与接口]
    F --> MODEL[MODEL 模型与图]
    F --> TOOLS[TOOLS 工具策略]
    F --> JOBS[JOBS 后台任务]
    F --> WEB[WEB 网页]
    F --> QA[QA 独立验收工具]
    DB & API & MODEL & TOOLS & JOBS --> WIRE[WIRE 后端装配]
    MODEL --> LIVE[LIVE 真实模型协议]
    WIRE & WEB & QA --> CHECK[CHECK 离线综合验收]
    CHECK & LIVE --> ACCEPT[ACCEPT 真实端到端验收]
    P1[选择的加分包] -.-> ACCEPT
    ACCEPT --> SHIP[SHIP 交付]
```

图中菱形是合入条件，非额外工作包。精确依赖见下表。基础包完成后即按依赖排队，不必等同一批次全部结束。例如 MODEL 完成且已提供 Key 就能做 LIVE，后端五包合入后 WIRE 可先于网页装配。

| 工作包 | 直接前置 | 独占写入范围 | 独立交接结果 |
|---|---|---|---|
| BASE | 无 | 根配置、infra、CI，具体文件见清单 | 独立启动环境、双数据库与检查入口 |
| SPEC | 无 | packages/contracts | HTTP、领域端口、状态、错误和样本 |
| CASES | 无 | fixtures/acceptance | 不依赖 API 字段的合成数据与预期 |
| DB | BASE、SPEC | packages/persistence | 存储、迁移、租约和原子结算，真库测试 |
| API | BASE、SPEC | apps/api | 会话与路由工厂，内存存储测试 |
| MODEL | BASE、SPEC | packages/agent | 图和模型适配，脚本响应测试 |
| TOOLS | BASE、SPEC | packages/tools | 三个工具、权限、时间与证据，假时钟测试 |
| JOBS | BASE、SPEC | apps/worker | 调度与恢复，假图和租约测试 |
| WEB | BASE、SPEC | apps/web | 页面、交互、可替换客户端，模拟接口测试 |
| QA | BASE、SPEC、CASES | tests/acceptance | 黑盒测试、故障用例、反例能触发失败 |
| WIRE | DB、API、MODEL、TOOLS、JOBS | apps/runtime | 正式入口和隔离测试入口，真库加替身模型 |
| LIVE | MODEL | tests/live | DeepSeek 工具往返，隔离工具，无需网页 |
| CHECK | WIRE、WEB、QA | reports/offline | 并发、恢复、账号隔离与浏览器实测 |
| ACCEPT | CHECK、LIVE 和全部已选 P1 | reports/acceptance | 统一提交上的真实体验与回归证据 |
| SHIP | ACCEPT | README.md、docs/verification.md、delivery | 干净环境重跑、演示、交付说明 |

### 独立加分包

| P1 | 直接前置 | 独占目录或文件 | 交接及验收 |
|---|---|---|---|
| TRACE | BASE、SPEC | packages/timeline | 时间线组件和事件适配，验证断线去重及脱敏 |
| EVAL | BASE、SPEC、CASES | evals | 30 条样本与评分器，最终在真实模型报告逐项结果 |
| VOICE | BASE、SPEC | packages/voice | 录音、转写适配、校对与文字回退。实测需 asr |
| MAP | CHECK | docs/product-flow.md | 核对三端实装和规划，按最终选项修图 |

默认优先 TRACE、EVAL、MAP。P1 单包完成表示具备接入条件。主控在 CHECK 完成且相关文件已交接后串行接入启用项，重跑受影响测试，再标记 scope。ACCEPT 包含实际端到端复验。未选项保持未完成并附原因。P2 和硬件联调不派发。

## 3. 只有三个执行位时怎样排

主控单列。下表是三个执行 Agent 的示例，每列从上到下推进。每次释放执行位都可直接从 ready 结果中补位。表格不要求每行同步结束。

| 阶段 | 执行位一 | 执行位二 | 执行位三 |
|---|---|---|---|
| 准备 | BASE | SPEC | CASES |
| 优先验证高风险 | DB | MODEL | WEB |
| 领域实现 | JOBS | TOOLS | API |
| 收敛 | QA | WIRE | LIVE 或已选 P1 |
| 回归 | CHECK | TRACE 或 EVAL | VOICE 或补缺陷 |
| 最终 | MAP 与选中项核对 | 主控合入后 ACCEPT | 通过后 SHIP |

如果并发上限包括主控，就相应减少执行位。少于三个时先做 BASE、SPEC，随后优先 DB 和 MODEL，尽早暴露事务与模型接口问题。无 Key 不占用执行位等待，先完成 CHECK。

## 4. 隔离、交接和验收

1. 主控固定包含前置提交的集成基线，分配独立分支、worktree、端口和测试库。禁止两个 Agent 同时写同一 checkout 或共用可重置的测试库。数据库名可使用包名与运行编号组合。不要把密钥复制到工作包或聊天。
2. 工作包拥有清单中的路径，测试放在各自目录内。目录末尾的斜杠包含子目录，单个文件只允许改该文件。跨包只读，禁止顺手改根配置、其他模块实现和共用任务勾选。
3. 主控负责全局锁文件、统一集成、共享文档和 SDD 勾选。BASE 结束后才移交根配置。各包只改本目录依赖清单，独立验证可在隔离目录临时生成锁文件，不提交根锁文件。主控合并后重新生成并验证锁文件。
4. 遇到缺失字段，先提交需求编号、最小请求和响应样本、受影响包及兼容方案。SPEC 负责人单写契约，主控复核并通知消费者切换共同版本。只暂停受影响路径。详见[接口交接](contracts.md)。
5. 在合入前比较基线到工作包提交的文件列表和实测结果。跨界变更退回拆分，缺陷退回原包，修复后重跑受影响的下游证据。包通过仅代表可合入，SDD 任务若跨包，须等整条行为验证后再勾选。
6. CHECK 和 ACCEPT 负责验证，不直接改产品代码。失败时保留复现样本、实际结果和所属提交。范围、契约或集成基线变化后重新评估受影响结果，录屏以最终验收版本为准。

独立工作区示例，未来执行时由主控在仓库根目录选定已合入前置包的提交后运行。下例仅为首次创建 SPEC 使用。

```sh
BASE_SHA=$(git rev-parse HEAD)
git worktree add -b nota/spec ../nota-spec "$BASE_SHA"
```

### 交回主控的最小报告

```text
工作包 / 需求和任务编号
基线 SHA / 交付 SHA / 改动路径
复跑命令 / 实测与预期 / 证据路径
真实依赖 / 替身 / 未验证项
契约变更请求 / 下游影响 / 阻塞
```

运行时任务编号、临时目录和当前调度状态留在本次协作记录中。[plan.json](plan.json) 仅维护稳定分工。修改任务、路径或依赖后，复跑 check 和仓库根目录 README 中的 OpenSpec 校验。
