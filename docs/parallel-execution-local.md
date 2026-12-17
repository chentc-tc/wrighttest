# 并行执行与浏览器复用

同一项目的独立 Run 可同时执行。平台不根据 URL、账号、项目、案件或测试数据自动加锁。共用数据的写入需由调用方串行安排，清理后再开始下一条。法小正量刑模拟继续按 processId 分案，同案串行。

独立套件按 maxConcurrency 执行，默认 1，最大 16。顺序套件依次执行并传递已声明变量。批量运行数据行仍按原顺序排队。

## 浏览器复用

- **关闭**。每条 Run 建立独立浏览器和上下文。
- **浏览器进程**。同一 worker 内复用该项目的 Chromium。每条 Run 建立新上下文。进程池空闲 20 秒后释放。
- **复用页面**。每个罪名建一个套件，选择「顺序执行」和「复用页面」。第一条打开页面，下一条沿用本次套件的页面，只有首步 goto 与当前完整地址一致时才跳过导航。切换地址或后续 goto 仍正常执行。每条 Run 单独记录步骤、截图和 Trace。检查结果页中 actualReuse 为 PAGE、pagesCreated 为 0 表示沿用了页面。是否跳过首步导航需看 navigationReason。

页面会保留输入、勾选和选中的页签。每条 Check 自行恢复数据，下一条检查初始状态。失败时顺序套件停止。最后一条结束后释放页面。页面关闭、设备或登录配置变化、Worker 不可用、空闲超过 5 分钟或页面池已满时，下次会重新打开。单独 Run 不复用页面。之前设置为 OFF 或 BROWSER 的套件要显式改为 PAGE。

## 本地复验

使用隔离的本地 PostgreSQL、Redis 和合成账号。端口及队列前缀由根目录 .env 提供，页面夹具使用 PARALLEL_FIXTURE_PORT。分终端运行以下命令。

```powershell
npm.cmd run prisma:generate -w backend
npm.cmd exec -- dotenv -e .env -- npm.cmd run prisma:deploy -w backend
npm.cmd exec -- dotenv -e .env -- npm.cmd run prisma:seed -w backend
node node_modules/dotenv-cli/cli.js -e .env -- node node_modules/tsx/dist/cli.mjs backend/src/index.ts
npm.cmd run dev -w frontend
node node_modules/dotenv-cli/cli.js -e .env -- node tests/scripts/parallel-execution-local.mjs --fixture
```

普通基准使用一个 worker，每种配置三轮。另开第二个 worker 运行 `--advanced`，覆盖跨套件和单条并发、显式变量传递、认证隔离和过期会话。Windows 的 `--crash` 探针需独占所保留的本地 backend worker，它只终止经过进程树验证的专用 Chromium。原始报告保存到 `node_modules/.cache/parallel-31/report-*.json`，数据库里可用对应 Run ID 查看 Trace 和截图。
并发测试使用互不相同的测试记录。执行 `node node_modules/dotenv-cli/cli.js -e .env -- node tests/scripts/parallel-execution-local.mjs` 前将临时实例的全局上限设为至少 4，确认 Worker 容量充足。

## 全局正式 Run 上限

实例管理员在「平台设置」（原系统语言入口，/instance/language）查看当前占用和队列内各 Worker 上报的容量及有效上限，设置 1 至 16 的整数。旧实例迁移后默认 3。GET /instance/settings/runs 返回 runLimit、runRevision、active、workerLimits 和 effectiveLimit。PATCH 同一路径提交 runLimit 和读取到的 runRevision，过期版本返回 409，刷新后重新确认。占用是当前数据库内所有项目未结束的许可数，包含正在取消或心跳未知而尚未结算的许可。页面可手动刷新。下调只暂停后续放行，上调在队列下次重试时生效。套件上限和前序依赖仍生效。单条 Run 的 concurrencyLimit=1 不限制其他单条 Run。每个进程的 TEST_WORKER_CONCURRENCY 默认 16，显式低值、离线 Worker 或主机资源不足会限制吞吐。Worker 每 3 秒向队列上报一次。有效上限取全局配置与最近 12 秒各 Worker 容量之和的较小值，并非空闲名额。无心跳时显示 0，进程异常退出后最多有约 12 秒显示延迟。心跳仅供观测，准入仍以数据库许可为准。MCP 浏览器预跑会话、录制、预览均另计。

升级前停止提交任务，排空队列并停止所有旧 Worker。备份数据库，执行 prisma migrate deploy 和 prisma generate，再统一启动新版服务。迁移 20261217160000_remove_resource_guards 删除旧保护配置、资源分组和锁记录，历史运行快照保留。RunSlot 仅记录活跃执行的名额与心跳。回滚需要恢复备份。

### 排队时间的边界

TestRun.queuedAt 由 PostgreSQL 在插入每行时按 UTC 毫秒取 clock_timestamp()，Prisma 使用 dbgenerated 默认值。单条运行、重跑、全部数据行、项目认证刷新、Webhook、定时任务和套件子项均走这条路径。预创建的后续数据行从创建时计时，包含等待前项的时间。顺序套件在交接后才创建的子项从各自插入时计时。变量快照、投递和许可等待均计入，BullMQ 延迟与重试不重置起点。

准入事务在确认名额后读取数据库时间。只有批准状态转换时才写 startedAt。执行指标落库时 queuedMs 为两者毫秒差，下限 0。起点领先时另存正值 queueClockSkewMs，表示原始差值的绝对值。准入被拒绝但进入终态处理的记录计到该次决定。该指标不代表 Redis 队列长度、浏览器启动时间或许可持有时长。历史排序仍用 startedAt，套件按 suiteOrder，峰值与交集仍按执行事件。

升级时停止创建任务并停旧 Worker，备份后应用 20261217100000_queue_origin 并重新生成 Prisma Client，再统一启动新版。仅旧 PENDING 从原 startedAt 沿用起点，该值可能来自旧客户端时钟。已准入的历史起点无法复原，留空。历史 executionMetrics 原样留库，接口将负值或缺失的 queuedMs 返回 null，整组指标缺失仍为空。未准入即取消、快照失败或未上报指标不推算耗时。单条与套件页面显示本地化的不可用，合法零和正值保留。MCP 单条状态、结果、套件详情和汇总沿用此规则。
