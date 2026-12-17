# 独立资源并行与浏览器复用

## 配置和边界

在 Check 编辑器启用「保护写入资源」，从 Test Data 选择字面值资源标识。配置初始页面上的资源身份定位器、清洁状态定位器和写入路径。身份定位器的可见文本必须等于选定的数据集标识。写入路径把该变量用作完整路径段，例如 `/records/{{RECORD_ID}}`。项目需要为同一个后台写入资源使用同一个规范标识。锁按项目和规范标识判定，环境在结果中回读。不同环境若复用了相同标识也会互斥，避免环境别名指向同一后台资源。

受保护的 Check 使用单个目标页面。第一步是导航到 Check URL。执行器会拦截非同源请求、未经验证的页面跳转、重定向、WebSocket 和范围外的写入。对接应用的 GET、HEAD 和 OPTIONS 应为只读，写入端点应按请求路径中的标识修改对应资源，清洁标记应等到后端写入或清理完成后才显示。直接 SQL、HTTP Request、弹窗和多次导航使用普通 Check 路径，该路径按项目独占执行。录制、步骤预览校验及平台以外的客户端各走原有路径。

在套件编辑器选定数据集，每条 Check 填写预期资源标识，并选择并发上限与复用方式。完整的独立分组可按套件上限并行。同组按套件顺序执行，跨套件和独立启动也共享数据库许可。分组不完整时套件按顺序执行。共享认证或项目请求头默认按项目独占。下文的案件适配器是共享认证唯一的并行例外。Sequential 继续按顺序传递已声明变量。缺省配置使用冷浏览器和保守串行，现有 Check、数据集、断言和结果仍可读取。

- **关闭**。每条 Run 建立独立浏览器和上下文。
- **浏览器进程**。同一 worker 内复用该项目的 Chromium。每条 Run 建立新上下文。复用池和停放页面有容量限制，空闲 20 秒后释放。
- **同资源页面**。在上述基础上，显式允许跳过重复的初始只读导航，并提供同源只读就绪端点，例如 `/ready/{{RECORD_ID}}`。端点返回 `{"resourceId":"demo-a","clean":true,"accountId":"optional-account"}`。已认证的页面还需要配置预期账号变量。复用限于同一 Suite Run、环境、资源和浏览器配置，且必须是上次持有该资源的 Run。重用前重新验证页面和服务端状态，每条 Run 单独录制 Trace、截图和步骤。若无法复用，尝试以干净的上下文重新导航。单条 Run 始终冷启动。

套件详情与 `GET /suite-runs/:id` 提供配置、数据集映射、实际峰值并发和执行重叠时长。`GET /runs/:id` 提供每条实际复用方式、排队和导航就绪时长、浏览器与页面创建次数及清场结果。MCP 的 `create_check`、`update_check`、`get_check`、`create_suite`、`update_suite_optimization`、`get_suite_run` 和 `get_run_results` 支持相应配置或回读。

配置示例可用于 `POST /projects/:projectId/suites` 或 `PATCH /suites/:id` 的 `executionConfig` 字段。每条 Check 的守卫可在 Check API 的 `resourceGuard` 字段设置。

```json
{
  "orderedTestIds": ["check-a", "check-b"],
  "dataCaseIndexes": { "check-a": 0, "check-b": 1 },
  "optimization": {
    "maxConcurrency": 2,
    "reuse": "PAGE",
    "resourceGroups": { "check-a": "demo-a", "check-b": "demo-b" }
  }
}
```

```json
{
  "variable": "RECORD_ID",
  "identitySelector": "#record-id",
  "cleanSelector": "#record-clean",
  "writePath": "/records/{{RECORD_ID}}",
  "readinessPath": "/ready/{{RECORD_ID}}",
  "reuseInitialNavigation": true
}
```

## 中断、恢复和版本切换

许可存在 PostgreSQL 中，浏览器启动或 BullMQ 投递本身不代表拿到许可。Run 会续报存活，取消、超时或失去许可会阻止后续动作。worker 中断或无法确认清场时保留资源隔离记录，重投 Run 不会重放已执行的写入。项目所有者可用 `GET /projects/:projectId/resource-blocks` 查看隔离记录。待旧执行停止 **且** 后台资源恢复后，向 `POST /projects/:projectId/resource-blocks/:runId/recover` 提交 `{"stateRestored":true,"workerStopped":true}`。原始失败仍保留，可以启动新的 Run。

迁移 `20261215100000_run_resource_permits` 新增可空配置及结果列和许可表。切换版本时先停止入队并排空旧 worker，再运行 `npm.cmd exec -- dotenv -e .env -- npm.cmd run prisma:deploy -w backend` 并统一启动新 worker。回退时同样先排空，停用新套件配置并核对未恢复资源，再启动旧版本。可保留新增列和许可记录，旧 worker 不读取这些字段也不遵守新许可。软断言合并时需共同检查 `worker.ts` 的步骤错误处理和最终 Run 状态，清场失败必须独立于断言策略阻断同资源后续写入。

## 本地复验

本工作区保留了独立的 Docker 容器 `wrighttest-parallel-31-postgres` 和 `wrighttest-parallel-31-redis`。根 `.env` 保存工作区专用端口、队列前缀和合成管理员。前端为 [127.0.0.1:38173](http://127.0.0.1:38173)，后端为 [127.0.0.1:38300/health/db](http://127.0.0.1:38300/health/db)，合成页面夹具监听 `.env` 里的 `PARALLEL_FIXTURE_PORT`。复验时在独立终端运行所需进程，已运行的服务可直接使用。

```powershell
docker start wrighttest-parallel-31-postgres wrighttest-parallel-31-redis
npm.cmd run prisma:generate -w backend
npm.cmd exec -- dotenv -e .env -- npm.cmd run prisma:deploy -w backend
npm.cmd exec -- dotenv -e .env -- npm.cmd run prisma:seed -w backend
node node_modules/dotenv-cli/cli.js -e .env -- node node_modules/tsx/dist/cli.mjs backend/src/index.ts
npm.cmd run dev -w frontend
node node_modules/dotenv-cli/cli.js -e .env -- node scripts/parallel-execution-local.mjs --fixture
```

普通基准使用一个 worker，每种配置三轮。另开第二个 worker 运行 `--advanced`，覆盖跨套件和单条并发、显式变量传递、认证隔离和过期会话。Windows 的 `--crash` 探针需独占所保留的本地 backend worker，它只终止经过进程树验证的专用 Chromium。原始报告保存到 `node_modules/.cache/parallel-31/report-*.json`，数据库里可用对应 Run ID 查看 Trace 和截图。

```powershell
node node_modules/dotenv-cli/cli.js -e .env -- node scripts/parallel-execution-local.mjs
node node_modules/dotenv-cli/cli.js -e .env -- node node_modules/tsx/dist/cli.mjs backend/scripts/suite-worker-process.ts
node node_modules/dotenv-cli/cli.js -e .env -- node scripts/parallel-execution-local.mjs --advanced
$env:RUN_PARALLEL_BROWSER_REGRESSION='1'
node node_modules/dotenv-cli/cli.js -e .env -- node node_modules/tsx/dist/cli.mjs --test backend/tests/run-execution.test.ts
```

## 本地结果

每轮四条 Check 使用同一夹具和同一组断言。夹具通过写入和清理请求的开始、结束时间验证实际重叠。以下单位均为毫秒，数值按运行顺序排列。进程池可跨轮次保持温热，因此仅进程组首轮启动了 Chromium，后两轮命中已启动的进程。这个因素也反映在创建次数中。

| 配置 | 套件总耗时三轮 | 中位数 | 实际峰值 | 执行重叠三轮 | 异案写请求重叠三轮 | 浏览器 / 新页面数三轮 |
| --- | --- | ---: | ---: | --- | --- | --- |
| 全关 | 10839 / 10897 / 10755 | 10839 | 1 | 0 / 0 / 0 | 0 / 0 / 0 | 4/4、4/4、4/4 |
| 仅进程 | 10121 / 7891 / 8363 | 8363 | 1 | 0 / 0 / 0 | 0 / 0 / 0 | 1/4、0/4、0/4 |
| 同资源页面 | 7148 / 7002 / 7359 | 7148 | 1 | 0 / 0 / 0 | 0 / 0 / 0 | 0/2、0/2、0/2 |
| 两路并行 | 5191 / 5628 / 5534 | 5534 | 2 | 4901 / 4819 / 5153 | 1110 / 943 / 993 | 4/4、4/4、4/4 |
| 两路并行加页面复用 | 4139 / 4074 / 4198 | 4139 | 2 | 3763 / 3656 / 3834 | 1069 / 1101 / 1325 | 0/2、0/2、0/2 |
| 四路并行 | 4047 / 3764 / 3670 | 3764 | 4 | 3935 / 3670 / 3579 | 697 / 893 / 758 | 4/4、4/4、4/4 |

18 轮共 72 条 Run 通过。每个 Run 的排队和导航就绪原始值、截图、Trace 归属及 ID 可从 `report-0a369ff9.json` 与套件结果回查。同资源夹具写入重叠为零。页面复用组每轮两次命中，复用导航就绪为 7–9 毫秒。两路加复用的命中为 8–22 毫秒。以上来自本地夹具，历史北京批次用于说明需求背景。

| 独立验收 | 套件或 Run 证据 |
| --- | --- |
| 错误数据集与页面显示错误身份在写入前失败 | `cmxnyv618005qae4kl9fqy3ad`、`cmxnyva5q0060ae4ksrg0qxuv` |
| 清场失败隔离同资源，其余资源通过，恢复后重试通过 | `cmxnyveaw006cae4ko6glljh0`、`cmxnyvqub006mae4k5v0gimnx` |
| 取消时后续 Run 停止，保留取消和清场原因 | `cmxnyvua8006wae4k7zvka804` |
| 两个 worker 同时运行两个套件和一条独立 Run，资源和变量相符，八个 Trace 可下载 | `cmxnyqm41000iaej8ym6rayqp`、`cmxnyqm41000gaej82p9m5wai`、`cmxnyqm3v000eaej831fdjn82` |
| Sequential 的第二条 Check 消费第一条捕获值，峰值为 1 | `cmxnyr1800012aej8ayyk5ak2` |
| 两个合成账号断言通过，过期会话的写入次数为零 | `cmxnyreyr001oaej89jrppz8r`、`cmxnyreys001qaej8p8mqmcgt`、`cmxnyrjxz001saej89a4w59db` |
| 写入过程中终止 Chromium 后保留原始失败，阻断同资源，人工恢复后冷启动通过 | 原始 Run `cmxnyww85000caeqoci19y932`，详见 `report-dcbcdd54.json` |

最终代码再次通过跨 worker、变量传递和认证回归，原始报告为 `report-bdeaa24a.json`。进程断连重建与上下文 Cookie 隔离通过自动化回归。worker 整体断电、数据库网络分区和真实应用的契约接入未做本地故障注入。生产推进由用户执行。

## 全局正式 Run 上限

实例管理员在「平台设置」（原系统语言入口，/instance/language）查看当前占用和队列内各 Worker 上报的容量及有效上限，设置 1 至 16 的整数。旧实例迁移后默认 3。GET /instance/settings/runs 返回 runLimit、runRevision、active、workerLimits 和 effectiveLimit。PATCH 同一路径提交 runLimit 和读取到的 runRevision，过期版本返回 409，刷新后重新确认。占用是当前数据库内所有项目未结束的许可数，包含正在取消或心跳未知而尚未结算的许可。页面可手动刷新。下调只暂停后续放行，上调在队列下次重试时生效。套件上限、前序依赖、项目独占和案件锁仍生效。单条 Run 的 concurrencyLimit=1 不限制其他单条 Run。每个进程的 TEST_WORKER_CONCURRENCY 默认 16，显式低值、离线 Worker 或主机资源不足会限制吞吐。Worker 每 3 秒向队列上报一次。有效上限取全局配置与最近 12 秒各 Worker 容量之和的较小值，并非空闲名额。无心跳时显示 0，进程异常退出后最多有约 12 秒显示延迟。心跳仅供观测，准入仍以数据库许可为准。MCP 浏览器预跑会话、录制、预览均另计。

升级前停止所有提交入口和调度，排空任务并停止所有旧 Worker。备份数据库，执行 prisma migrate deploy，包括 20261217090000_global_run_limit，再统一启动新版服务。所有 Worker 必须共享数据库、队列、认证存储及密钥、相同的适配器配置。禁止新旧 Worker 混跑。回退前同样排空并处理隔离记录，先关闭 Check 的 caseIsolation，再恢复旧服务，保留新增默认列及索引。旧版不会执行全局限流。不可通过删除许可来清场。

## 已认证案件的启用条件

### 全局额度和案件授权分开配置

调高额度不能使无守卫 Check 并行。原有项目认证、无守卫的详情页 Check 即使 Hash 内的 processId 不同，或等待了包含 save 的响应且 HTTP 200，仍缺少服务器端账号、规范案件和清场证据。页面的数值、选框和量刑断言只证明界面状态。继续使用时保留项目独占。配置受信站点后，原有 URL 或 goto 指向该站点的普通 Check 及登录刷新也与该站点的案件执行互斥，跨项目生效。动态跳转、其他域名或在平台外直接写入不能依赖这把锁。

### 部署管理员审核

先用两条独立的合成案件做授权预跑，检查打开、保存、恢复和重新读取的脱敏网络记录。记录方法、相对路径、查询参数、完整 JSON 字段类型和各个案件引用，确认哪些 GET 无副作用。核对身份接口从真实会话读取账号，详情接口从真实记录返回规范案件 ID、稳定的页面标识和后端已完成恢复的状态。只回显传入参数不合格。确认同账号的并发会话不会切换服务端当前案件、刷新令牌、改偏好或产生其他共享副作用。服务端需鉴权并保证每个批准的写入只影响该案，不能把普通字符串再解析为另一个资源地址、命令或嵌套请求。

部署管理员在根 `.env` 设置相同的 `CASE_ISOLATION_ORIGIN` 和 `CASE_ISOLATION_POLICY` 后统一重启 API 和 Worker，变更策略前排空旧任务。默认关闭。origin 必须为完整 HTTPS origin，不带尾斜线，合成测试可使用 HTTP 127.0.0.1。策略值为单行 JSON，建议外层使用单引号。不能由项目编辑者通过 Check 传入。

| 字段 | 审核与运行约束 |
| --- | --- |
| session、cookie | immutable-cookie 和唯一的固定 Cookie 名。仅支持已保存的 host-only、Path=/、HttpOnly 且不轮换的 Cookie。拒绝其他持久化状态、会话存储、共享请求头和授权覆盖。 |
| page | 精确页面路径，可包含 Hash 路由和查询。用 {id} 代入规范 ID。 |
| reads | 允许读取的附加 GET 相对路径，逐项列出，包括静态资源。页面、身份和详情自动允许。禁止任意域名、脚本、正则和通配符。 |
| identity | path 指向已有同源身份 GET，account 为返回 JSON 内的账号字符串路径，例如 data.user.id。 |
| detail | 带 {id} 的同源 GET，允许出现在路径或查询。id 为返回的规范案件字段路径，marker 可指向稳定可见的案名，省略时页面标记须为 ID。clean 和 cleanValue 定义清场字段与预期值。 |
| writes | 每项指定精确 method、path、fields。只允许 POST、PUT、PATCH 的 JSON 对象。字段用点号表示嵌套，叶子类型为 case、string、number、boolean，所有键必填且不允许其他键。至少声明一个 case，所有案件引用均须声明为 case。每次转发重新构造正文，不依赖键序或空白。拒绝数组、额外字段、重复键、未知方法、未知路径和跨案正文。 |

不满足条件时保留原独占模式。显式案件模式的配置无效或实测证据不符时会拒绝执行，禁止自动切回普通模式重放。使用动态令牌、跨域 API、复杂数组、多页、第三方脚本或无法确认共享副作用的应用仍需单独评估，不能用放宽策略来绕过。

### 现有 Check 启用

1. 在项目认证中刷新已审核会话，环境变量 ACCOUNT 配置非秘密的预期账号标识。Test Data 每行 CASE 为小写规范案件 ID，只用字母、数字、下划线和短横线，首位为字母或数字。
2. 选取单页步骤。Check URL 和首步 goto 使用与策略匹配的地址，例如目标 origin 加 `/#/process/detail?processId={{CASE}}`。保留原有精确地址、操作、保存回读和恢复断言。
3. UI 选择项目认证和「保护写入资源」，勾选按部署策略隔离，填写变量与页面标记。MCP 的 update_check 或 API 的 resourceGuard 等价配置如下。不要另传写路径、就绪路径或请求页面复用。

```json
{
  "caseIsolation": true,
  "variable": "CASE",
  "accountVariable": "ACCOUNT",
  "identitySelector": "#id",
  "cleanSelector": "#clean"
}
```

4. 单条使用页面运行或 run_check 并选择 environmentId 和 dataCaseIndex。套件用独立模式，逐条选定数据行和对应的规范资源组，设置并发上限。所有入口共用许可。每次新建浏览器上下文，初始、写前和结束时重新读身份和详情，初始与结束还要求服务端清洁状态。相同规范案件跨环境别名、项目和 Worker 互斥。检查 executionMetrics 的 workerId、globalLimit、caseIsolation、resourceId、执行交集和 cleanup，结合服务端写入及清场回查验收。

### 排队时间的边界

TestRun.queuedAt 由 PostgreSQL 在插入每行时按 UTC 毫秒取 clock_timestamp()，Prisma 使用 dbgenerated 默认值。单条运行、重跑、全部数据行、项目认证刷新、Webhook、定时任务和套件子项均走这条路径。预创建的后续数据行从创建时计时，包含等待前项的时间。顺序套件在交接后才创建的子项从各自插入时计时。变量快照、投递和许可等待均计入，BullMQ 延迟与重试不重置起点。

准入事务沿用锁定实例配置后查询项目时的数据库时钟采样。只有批准状态转换时才写 startedAt。执行指标落库时 queuedMs 为两者毫秒差，下限 0。起点领先时另存正值 queueClockSkewMs，表示原始差值的绝对值。准入被拒绝但进入终态处理的记录计到该次决定。该指标不代表 Redis 队列长度、浏览器启动时间或许可持有时长。历史排序仍用 startedAt，套件按 suiteOrder，峰值与交集仍按执行事件。

升级时停止创建任务并停旧 Worker，备份后应用 20261217100000_queue_origin 并重新生成 Prisma Client，再统一启动新版。仅旧 PENDING 从原 startedAt 沿用起点，该值可能来自旧客户端时钟。已准入的历史起点无法复原，留空。历史 executionMetrics 原样留库，接口将负值或缺失的 queuedMs 返回 null，整组指标缺失仍为空。未准入即取消、快照失败或未上报指标不推算耗时。单条与套件页面显示本地化的不可用，合法零和正值保留。MCP 单条状态、结果、套件详情和汇总沿用此规则。回退时先排空并停新版进程，恢复上版代码和客户端，保留兼容的可空列、默认值和迁移记录。旧程序恢复旧计时行为。
