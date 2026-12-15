# 独立资源并行与浏览器复用

## 配置和边界

在 Check 编辑器启用「保护写入资源」，从 Test Data 选择字面值资源标识。配置初始页面上的资源身份定位器、清洁状态定位器和写入路径。身份定位器的可见文本必须等于选定的数据集标识。写入路径把该变量用作完整路径段，例如 `/records/{{RECORD_ID}}`。项目需要为同一个后台写入资源使用同一个规范标识。锁按项目和规范标识判定，环境在结果中回读。不同环境若复用了相同标识也会互斥，避免环境别名指向同一后台资源。

受保护的 Check 使用单个目标页面。第一步是导航到 Check URL。执行器会拦截非同源请求、未经验证的页面跳转、重定向、WebSocket 和范围外的写入。对接应用的 GET、HEAD 和 OPTIONS 应为只读，写入端点应按请求路径中的标识修改对应资源，清洁标记应等到后端写入或清理完成后才显示。直接 SQL、HTTP Request、弹窗和多次导航使用普通 Check 路径，该路径按项目独占执行。录制、步骤预览校验及平台以外的客户端各走原有路径。

在套件编辑器选定数据集，每条 Check 填写预期资源标识，并选择并发上限与复用方式。完整的独立分组可按套件上限并行。同组按套件顺序执行，跨套件和独立启动也共享数据库许可。分组不完整时套件按顺序执行。共享认证或项目请求头使该执行按项目独占。Sequential 继续按顺序传递已声明变量。缺省配置使用冷浏览器和保守串行，现有 Check、数据集、断言和结果仍可读取。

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
