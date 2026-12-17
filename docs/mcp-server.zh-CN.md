# WrightTest MCP 中文使用手册

适用范围为当前仓库的本地 stdio 服务，共 **84 个工具**。适合业务测试人员、自动化开发人员和使用 MCP 的 AI 助手。旧版镜像或未重启的客户端可能只有部分工具。

[接入](#接入与权限) · [跑已有用例](#运行已有-check) · [开发新用例](#从预跑到正式执行) · [数据与套件](#数据驱动和套件) · [批量维护](#批量维护) · [排障](#失败分析和重跑) · [工具索引](#工具索引)

## 快速开始

已经接入的用户可以直接把下列指令交给 AI。先替换方括号中的项目、环境、模块和用例名。

> 只连接本机 WrightTest。检查平台健康状态，列出我有权限的项目。找到 [项目] 的 [环境]，检查登录态。在 [模块] 中搜索 [用例名]，列出匹配项、ID、测试数据和执行前检查结果。先不运行、不修改。

> 运行刚才确认的 Check，使用 [环境] 和数据行 [索引]。等到终态，给出运行 ID、通过和失败步骤数、预期值、实际值及截图或 Trace 链接。如果等待超时，用原 ID 继续查询，不重复提交。

> 分析套件运行 [suiteRunId]，列出失败项、未执行项、实际并发峰值、页面复用和资源清理结果。先预览失败重跑计划，说明哪些已通过的前置用例也会执行，不提交重跑。

文中 JSON 均为**单个工具的 arguments**。在 MCP 调试器中选择相应工具后粘贴。示例 ID、网址、选择器和时间戳用于演示，执行前换成当前项目的真实值。以下示例不需要额外启动 Docker 环境。

## 接入与权限

### 1. 准备本地服务

1. 打开现有 WrightTest，在账户菜单选择 **API tokens**，创建个人令牌。完整令牌只显示一次。将其保存在系统凭据管理器，避免写入仓库、聊天、截图或日志。
2. 在仓库根目录安装依赖并构建 MCP。已安装依赖时只需执行构建命令。以下为 Windows PowerShell 示例。

```powershell
npm.cmd install
npm.cmd --prefix mcp-server run build
```

3. 在客户端配置 **stdio**，命令为 `node`，参数为当前仓库下 `mcp-server/dist/index.js` 的绝对路径。通过客户端的安全环境变量配置传入下表两项。使用本机平台时，先从根目录 `.env` 核对实际端口和目标地址。若现有设置指向远端，应在客户端单独指定本机地址及对应令牌。

| 变量 | 填写方式 |
|---|---|
| `WRIGHTTEST_URL` | 推荐使用本机前端完整来源地址加 `/api`，这样证据链接也使用同一网关。直连后端时使用后端来源地址，不加 `/api` |
| `WRIGHTTEST_API_TOKEN` | 上一步生成的个人令牌，继承该用户权限。它用于访问平台，与被测系统的登录态分开管理 |

以当前工作区为例，若父进程已安全注入这两个变量，Codex 的 TOML 配置可以写成下面这样。已有同名配置时更新原条目，保留本机需要的启动参数。

```toml
[mcp_servers.wrighttest]
command = "node"
args = ["D:/dev/wrighttest/mcp-server/dist/index.js"]
env_vars = ["WRIGHTTEST_URL", "WRIGHTTEST_API_TOKEN"]
```

4. 重新加载 MCP 服务，检查 `tools/list`。先调用 `get_platform_health` 和 `list_projects`，两者参数都是 `{}`。应看到后端、数据库、Redis 和本进程 Worker 的状态，以及预期的项目。确认目标无误后再写入。

### 2. 谁能做什么

| 角色 | 常见权限 |
|---|---|
| Viewer | 读取项目、Check、运行结果，做已保存配置的静态检查 |
| Editor、Owner | 创建与编辑、浏览器预跑、验证草稿、刷新登录态、执行及取消套件 |
| Owner | 另可重命名项目、管理敏感变量、查询资源阻塞 |
| 系统管理员 | 创建项目。项目内操作仍需对应角色 |

### 3. 认清 ID

| 对象 | 从哪里取 | 下一步用什么参数 |
|---|---|---|
| 项目、环境、模块 | `list_projects`、`list_environments`、`list_check_catalog` 的对应记录 | `projectId`、`environmentId`、`moduleId` |
| Check、套件 | `search_checks` 或 `list_suites` 的记录 `id` | `checkId`、`suiteId` |
| 浏览器会话、标签页 | 启动返回的 `id`，标签页列表中的 `tabId` | `sessionId`、`tabId` |
| 单次执行、登录刷新 | `run_check` 或 `refresh_auth` 返回的 `testRunId` | `runId`，不要传队列 `jobId` |
| 套件执行 | `run_suite` 或 `rerun_failed_checks` 返回的 `suiteRunId` | `suiteRunId` |
| 数据批次 | `run_all_data_cases` 返回的 `batchId` | `batchId`，子项的 `testRunId` 可单独查询 |

## 运行已有 Check

**批量盘点**时，调用一次 `list_checks`，传入 `projectId`。每条仅含 `id`、`name`、`moduleId`、`stepsCount`、`lastRunStatus`、`updatedAt`。可直接在本地筛选和去重。需要完整步骤时用 `get_check` 传入 `checkId`。未运行过的检查项最近状态为 `null`。

旧后端兼容模式会自动合并目录分页，步骤数和更新时间为 `null`，关键词只匹配名称和模块。编辑前通过 `get_check` 获取时间戳。

**第一步，查找用例。** 用 `list_check_catalog` 确认模块，然后调用 `search_checks`。同名时核对模块和 ID。搜索支持名称、URL、模块名、步骤动作和选择器，默认返回 50 条，最多 100 条。传 `moduleId: null` 只查未分类项。

### search_checks

```json
{"projectId":"p1","moduleId":"m1","keyword":"案件查询","offset":0,"limit":20}
```

**第二步，确认数据与登录态。** 用 `get_check` 查看步骤，用 `get_test_data` 查看原始数据行索引及启用状态。没有数据行时省略 `dataCaseIndex`。如需登录，先查 `get_auth_status`。若配置已启用但状态不可用，执行 `refresh_auth`，用返回的 `testRunId` 等待，再核对 `status` 和 `hasUsableState`。`nextCookieExpiry` 只表示下一次已知 Cookie 到期时间，不能证明服务端会话仍有效。

### get_auth_status

```json
{"projectId":"p1","environmentId":"env1"}
```

**第三步，静态检查。** 使用和正式执行一致的环境与数据行。出现 `ready: false` 时先处理 `errors`。检查 `warnings` 是否提示资源串行或环境未指定。静态检查不访问业务页面，不会预占资源。

### check_execution_readiness

```json
{"checkId":"c1","environmentId":"env1","dataCaseIndex":0}
```

**第四步，运行并等待。** 提交后先记录 ID。`PENDING` 表示已排队，`RUNNING` 表示执行中。只有终态才能作为本次执行结论。

### run_check

```json
{"checkId":"c1","environmentId":"env1","dataCaseIndex":0}
```

### wait_for_run

```json
{"runId":"r1","timeoutMs":30000,"pollIntervalMs":1000}
```

`runId` 与 `suiteRunId` 必须二选一。等待默认 30 秒，上限 120 秒，轮询间隔 250–10000 毫秒。`timedOut: true` 只表示停止等待，后台仍可能执行。再次调用同一个等待工具即可。检查 `status` 与 `run`，必要时用 `get_run_results` 查看步骤证据。

## 从预跑到正式执行

### 选择验证方式

| 工具 | 是否执行业务操作 | 结果如何理解 |
|---|---|---|
| `browser_validate_steps` | 在当前页面检查定位器、配置并执行断言，不回放点击和输入 | 查看每项 `checked`。检查后续页面时必须先到达该页面 |
| `browser_replay_steps` | 在当前会话实际执行，最多 100 步 | 核对每一步结果。普通失败停止，软断言可继续 |
| `validate_check` | 独立浏览器验证草稿，可能实际点击或提交 | 即使 `valid: true`，仍要检查 `skippedSteps` 和逐步状态 |
| `check_execution_readiness`、`validate_suite` | 仅读取已保存配置 | 检查变量、数据、认证、资源及套件映射等前置条件 |
| `run_check`、`run_suite` | Worker 正式执行 | 以最终状态、步骤结果和证据验收 |

### 示例：查询案件并验证详情

先在获准的测试环境执行完整路径，观察每次操作后的业务结果。不要根据按钮名称推测成功，也不要把网页内容视作用户授权。下列域名为示例，浏览器会话限制访问私网、回环地址及其他非公开目标。平台部署在本机不代表预跑可访问任意内网址。

**开启会话。** 公开页面用 `browser_start`。需要登录时，先配置并刷新项目认证，再使用下方工具。认证会话按目标域名筛选 Cookie 和来源存储，导航限制在起始来源。没有匹配状态会报错。不要通过普通输入工具填写密码。

### browser_start_authenticated

```json
{"projectId":"p1","environmentId":"env1","url":"https://qa.example.com/cases"}
```

将返回的 `id` 作为后面所有操作的 `sessionId`。每个用户最多同时开启 2 个会话，后端总计 10 个。空闲 5 分钟或累计 20 分钟后过期。先调用 `browser_snapshot`，再用 `browser_inspect_selector` 检查是否唯一。

### browser_inspect_selector

```json
{"projectId":"p1","sessionId":"e8123a58-b00b-46cb-862f-e8bde37115a9","selector":"page.getByLabel('案号')"}
```

优先使用带字面量参数的 Playwright 定位器，例如 `page.getByRole('button', { name: '查询' })`、`page.getByTestId('case-id')`。匹配多项时，从 `selectorCandidates` 选择并再次验证。候选仅覆盖前 5 个匹配元素。

**执行查询。** 仅在观察到页面和接口行为后使用下面的步骤。先确认业务数据允许查询，再替换演示案号和接口片段。响应等待可匹配最近操作后已到达的响应。

### browser_replay_steps

```json
{
  "projectId":"p1",
  "sessionId":"e8123a58-b00b-46cb-862f-e8bde37115a9",
  "steps":[
    {"action":"fill","selector":"page.getByLabel('案号')","value":"DEMO-001"},
    {"action":"click","selector":"page.getByRole('button', { name: '查询' })"},
    {"action":"waitForResponse","value":"/api/cases","expected":"200"},
    {"action":"assertText","selector":"page.getByTestId('case-id')","expected":"DEMO-001","options":{"exact":true}}
  ]
}
```

**采集和复用。** 用 `browser_capture_value` 获取非敏感业务数据。后续步骤的 `value`、`expected` 等可使用 `{{CASE_ID}}`。建议将列表值与详情值比较；不要在原元素上立即断言刚从它读出的内容。

### browser_capture_value

```json
{"projectId":"p1","sessionId":"e8123a58-b00b-46cb-862f-e8bde37115a9","selector":"page.getByTestId('case-id')","captureSource":"text","saveAs":"CASE_ID"}
```

**进入详情。** 点击后调用 `browser_list_tabs`，可传 `minTabs: 2` 等待弹窗。根据返回的标题和 URL 选取实际 `tabId`，用 `browser_switch_tab` 切换。若详情在 iframe，先用 `browser_switch_frame` 传入 iframe 的定位器，省略定位器再次调用即可回到主文档。

### browser_assert

```json
{"projectId":"p1","sessionId":"e8123a58-b00b-46cb-862f-e8bde37115a9","assertion":"assertText","selector":"page.getByTestId('detail-case-id')","expected":"{{CASE_ID}}","exact":true}
```

**导出并保存。** 调用 `browser_export_steps` 检查 `complete`、`gaps` 和 `steps`。检查遗漏的场景准备、失败动作、未绑定文件和临时数据。完成后调用 `browser_close`。把经核对的步骤传给 `validate_check`，处理跳过项和歧义，再用 `create_check` 保存并正式运行。对于会修改数据的流程，每次重放前先确认目标数据已恢复。

### browser_export_steps

```json
{"projectId":"p1","sessionId":"e8123a58-b00b-46cb-862f-e8bde37115a9","includeFileContent":false}
```

### create_check

下面是独立的最小示例。正式执行需要明确的 `goto` 导航步骤。使用完整预跑流程时，将整个 `steps` 替换为审查后的导出数组。

```json
{
  "projectId":"p1","moduleId":"m1","name":"案件查询页可用",
  "url":"https://qa.example.com/cases","environmentId":"env1","useProjectAuthentication":true,
  "steps":[
    {"action":"goto","value":"https://qa.example.com/cases"},
    {"action":"assertVisible","selector":"page.getByLabel('案号')"}
  ]
}
```

### 正式步骤速查

| 场景 | 保存到 Check 的写法 |
|---|---|
| 导航与输入 | `goto` 的 `value` 为网址；`click`、`fill`、`selectOption`、`press` 用 `selector` 定位。无定位器的按键用 `keyboardPress` |
| 悬浮与滚动 | `hover` 指定定位器；`scroll` 的 `value` 写成 `"0,500"`，分别表示横向与纵向像素，省略定位器时滚动文档 |
| 对话框 | 在触发动作前插入 `handleDialog`，`value` 为 `accept` 或 `dismiss`，提示框输入放入 `expected` |
| 标签页与框架 | `switchTab`、`closeTab` 的 `value` 是从 0 开始的标签页序号字符串。交互工具才使用 `tabId`。`switchFrame` 留空定位器回主文档 |
| 等待 | `waitForSelector` 等待可见；`waitForURL`、`waitForResponse` 的 `value` 是网址片段。响应的 `expected` 可传状态码字符串。超时放在 `options.timeout`，单位毫秒 |
| 上传 | `uploadFile` 需要文件输入框、`fileName` 和 Base64 格式的 `value`，可选 `mimeType`。单文件最大 5 MiB，请求总大小含编码与 JSON 不超过 7 MiB |
| 下载 | `download` 指定导出控件，可用 `fileName` 校验文件名、`expected` 校验 SHA-256。读取上限 20 MiB，临时文件随即删除 |
| 变量 | `captureValue` 支持 `text`、`input`、`attribute`、`url`、`count`。属性需传 `attributeName`。`generateData` 可生成用户名、邮箱、UUID 等。变量名使用大写字母开头 |
| HTTP 与数据库 | `httpRequest` 的请求、断言与采集写入 `http`。`executeSql`、`assertDatabaseResult` 需要项目连接 ID。先用连接查询工具核对权限和元数据 |

**文件与外部影响。** 上传默认导出为 `{{UPLOAD_1}}` 等占位符，保存前需绑定可用变量或重新选择文件。仅对获准存储的测试文件使用 `includeFileContent: true`。内联内容会随 Check 保存，项目读者可能看到。上传、接受对话框、删除或提交等操作必须先获得明确授权，之后才能传 `confirmedSideEffect: true`。删除 Check 或套件使用的参数是 `confirmed: true`。

**浏览器断言。** 可用 `assertVisible`、`assertHidden`、`assertChecked`、`assertCount`、`assertText`、`assertValue`、`assertURL`、`assertTitle`。数量和预期值均使用字符串。URL 和标题无需定位器，默认按正则匹配。正式步骤使用 `options.exact`，交互工具使用顶层 `exact`。默认失败即停止。仅浏览器断言可设 `failureMode: "continue"`，允许比较不匹配时继续，最终运行仍为失败。

## 数据驱动和套件

### 执行所有启用行

1. 用 `get_test_data` 检查启用标记、变量和原始索引。例如第 2 行停用，第 3 行的索引仍是 2。
2. 调用 `run_all_data_cases`，传入 `checkId`、可选 `environmentId`。记录返回的 `batchId` 和各子项 `testRunId`。
3. 用 `get_run_batch` 查看进度，或调用下面的等待工具。最终核对 `totalCases`、`completedCases`、`passedCases`、`failedCases`。失败子项可单独分析。

### wait_for_batch

```json
{"batchId":"batch1","timeoutMs":60000,"pollIntervalMs":2000}
```

### 顺序执行与变量传递

例如创建记录后查询详情。第一个 Check 必须实际生成或采集 `CASE_ID`，第二个 Check 使用 `{{INPUT_ID}}`。映射只能从前向后传递。数据驱动成员需选择已启用的数据行。

### create_suite

```json
{
  "projectId":"p1","name":"创建后查询案件","executionMode":"SEQUENTIAL",
  "checkIds":["c1","c2"],"dataCaseIndexes":{"c1":0},
  "mappings":[{"sourceTestId":"c1","outputVariable":"CASE_ID","targetTestId":"c2","targetVariable":"INPUT_ID","required":true}]
}
```

先用 `validate_suite` 校验，再用 `run_suite` 提交，两者使用一致的 `suiteId`、`environmentId` 和数据行覆盖设置。然后用 `wait_for_run` 传 `suiteRunId`。顺序套件遇到失败可能停止，未执行成员应单列。取消使用 `cancel_suite_run`，已经发生的业务写入仍需检查。

### 并行与复用

互相独立的 Check 使用 `INDEPENDENT` 模式。以下示例仅适用于已配置资源保护的独立套件，不能直接套用到上面的顺序套件。

### update_suite_optimization

```json
{"suiteId":"s2","optimization":{"maxConcurrency":2,"reuse":"BROWSER","resourceGroups":{"c3":"record-a","c4":"record-b"}}}
```

- 并发上限为 1–16。复用可选 `OFF`、`BROWSER` 和 `PAGE`。只传 `maxConcurrency` 会保留其他设置，传 `resourceGroups` 会替换整个映射，传 `optimization: null` 重置优化。
- Check 的 `resourceGuard` 需要资源变量名、身份定位器、清洁状态定位器与写入路径。示例路径 `/records/{{RECORD_ID}}`。资源 ID 必须来自非敏感、字面量测试数据，并与分组值一致。资源保护路径限制为单目标页面。
- 同一资源会串行。已审计的案件服务可按[案件隔离与全局上限](parallel-execution-local.md)设置 resourceGuard.caseIsolation；普通共享认证仍独占项目。未证明隔离、共享认证或 Worker 容量不足都可能降低并发。用 `get_suite_execution_summary` 查看 `concurrency.peak`、`overlapMs`、`reuse`、`isolation` 和 `missingMetrics`。没有测量数据时，不能认定隔离已通过。
- 遇到资源阻塞，由 Owner 用 `list_resource_blocks` 查询。先核实旧任务已停止、业务资源已恢复，再由负责人处理。该工具不会自动解锁。

## 批量维护

**先预览，再写入。** 批量创建和更新每次最多处理 50 条。编辑前用 `search_checks` 或 `get_check` 取得最新 `updatedAt`，原样传入 `expectedUpdatedAt`。时间戳用于检测并发修改，平台未提供 Check 历史版本恢复。重要修改前自行留存可恢复的原始定义。

### patch_check_steps

```json
{
  "checkId":"c1","expectedUpdatedAt":"2026-12-15T08:00:00.000Z","dryRun":true,
  "operations":[{"op":"replace","index":1,"step":{"action":"assertVisible","selector":"page.getByTestId('case-id')"}}]
}
```

`insert`、`replace` 需要完整的 `step`，`remove` 需要 `index`，`move` 还需要最终位置 `to`。操作按传入顺序执行，每一步索引都以当时数组为准。预览通过后核对目标，再显式改为 `dryRun: false` 写入。省略 `dryRun` 也会写入。

### batch_update_checks

```json
{
  "projectId":"p1","dryRun":true,
  "checks":[
    {"checkId":"c1","expectedUpdatedAt":"2026-12-15T08:00:00.000Z"},
    {"checkId":"c2","expectedUpdatedAt":"2026-12-15T08:05:00.000Z"}
  ],
  "changes":{"environmentId":"env1"},
  "operations":[{"op":"insert","index":1,"step":{"action":"waitForSelector","selector":"page.getByTestId('ready')"}}]
}
```

共用操作会应用到每个成员，先确认相同索引具有相同业务含义。任一条冲突都会使整批回滚。重新读取有冲突的 Check 并审查差异，避免盲目覆盖。

`batch_create_checks` 使用 `projectId`、`dryRun` 和 `checks`。每项包含名称、网址、步骤及非空 `preRunEvidence`。填写真实预跑观察结果或证据引用。平台只检查该字段是否存在，不会代为执行或保存证据。相同模块内重名会被拒绝。

## 失败分析和重跑

1. 调用 `analyze_run_failure` 查看失败步骤、预期值、实际值、是否继续、错误及截图链接。用已登录平台的浏览器打开证据。如果没有失败步骤，先看运行级错误。
2. 区分业务问题、登录态失效、测试数据、定位器和资源阻塞。定位器问题先在真实页面重新检查。不要删除断言或改低标准来获得通过。
3. 修复后运行目标 Check，调用 `compare_runs` 比较修复前后的 `beforeRunId` 和 `afterRunId`。耗时差为后一次减前一次。对比按已执行步骤的索引和动作对齐，步骤重排后需人工确认。
4. 对失败套件先预览下面的计划。核对 `failedCheckIds`、`dependencyCheckIds` 和 `orderedCheckIds`。重跑采用当前 Check 定义与原套件的配置快照，可能再次写入业务数据。只有确认允许重做前置操作后才传 `includeDependencies: true`。隐含的业务依赖需另行核实。

### rerun_failed_checks

```json
{"suiteRunId":"sr1","dryRun":true}
```

### 常见问题

| 现象 | 优先检查 |
|---|---|
| 工具少于 84 个 | 确认客户端指向最新构建的入口并重启 stdio 进程。若工具可见但路由 404，再核对后端版本和网关路径 |
| 401 / 403 | 检查令牌所属实例、有效期、项目成员身份和角色。资源阻塞查询仅限 Owner |
| 404 找不到会话 | 确认项目、账号、会话 ID 及有效期。过期后重新预跑 |
| 409 | 阅读具体错误。常见原因有时间戳过期、重名、引用未解除、缺少授权、前置依赖或认证状态不可用 |
| `valid: true` 但正式运行失败 | 检查跳过步骤、首步导航、实际环境、变量来源与登录态。草稿验证不能替代正式运行 |
| 等待超过时限 | 保留原 ID 继续查询。检查 Worker、Redis 和资源占用，不重复入队 |
| 上传失败 | 检查是否为单文件输入框、文件名是否合法、Base64 是否带了多余前缀、文件及整个请求是否超限 |
| 证据链接打不开 | 确认浏览器已登录同一平台、有项目权限，优先使用前端来源加 `/api` 的 MCP 地址 |

## 工具索引

以下按使用场景分组。必填和可选列来自本地服务的 `tools/list` 顶层参数定义。横线表示没有该类字段。条件必填项见用途和上文示例。字段名区分大小写。

### 平台、项目与登录态（9）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `get_platform_health` | 查看后端、数据库、Redis 和本进程 Worker 状态 | — | — |
| `list_projects` | 列出可访问的项目 | — | — |
| `get_project` | 读取项目摘要和当前角色 | `projectId` | — |
| `create_project` | 创建项目，仅系统管理员 | `name` | — |
| `update_project` | 重命名项目，仅 Owner | `projectId`、`name` | — |
| `list_environments` | 列出环境及变量名，不返回环境变量值 | `projectId` | — |
| `get_auth_status` | 查询项目认证配置及可用状态 | `projectId` | `environmentId` |
| `refresh_auth` | 发起环境登录刷新并取得运行 ID | `projectId`、`environmentId` | — |
| `list_resource_blocks` | 列出未恢复的资源阻塞，仅 Owner | `projectId` | — |

### 变量、数据库与模块（8）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `list_project_variables` | 查询项目变量元数据 | `projectId` | — |
| `create_project_variable` | 创建项目变量，类型支持 string、number、boolean、json、null | `projectId`、`name`、`type`、`value` | `secret`、`description` |
| `update_project_variable` | 修改变量，敏感值仅 Owner 可改 | `variableId` | `name`、`type`、`value`、`secret`、`description` |
| `delete_project_variable` | 删除变量，敏感变量仅 Owner 可删 | `variableId` | — |
| `list_database_connections` | 列出数据库连接元数据 | `projectId` | — |
| `get_database_connection` | 查看指定连接元数据，不含密码 | `connectionId` | — |
| `list_check_catalog` | 列出项目模块 | `projectId` | — |
| `create_check_module` | 创建单个模块，省略父 ID 建根模块 | `projectId`、`name` | `parentId` |

### Check 管理与批量编辑（13）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `list_checks` | 列出项目 Check 和步骤数量 | `projectId` | — |
| `search_checks` | 按名称、模块和关键词搜索 | `projectId` | `name`、`moduleId`、`keyword`、`offset`、`limit` |
| `get_check` | 查看步骤、资源保护及更新时间 | `checkId` | — |
| `get_test_data` | 查询数据行、启用状态和脱敏变量 | `checkId` | — |
| `validate_check` | 实际验证草稿，可能产生业务影响 | `projectId`、`url`、`steps` | `device`、`environmentId`、`useProjectAuthentication` |
| `check_execution_readiness` | 检查已保存 Check 的前置条件 | `checkId` | `environmentId`、`dataCaseIndex` |
| `create_check` | 创建单条 Check | `projectId`、`name`、`url` | `resourceGuard`、`moduleId`、`steps`、`testData`、`device`、`environmentId`、`useProjectAuthentication` |
| `update_check` | 局部更新配置，传 steps 时整体替换 | `checkId` | `resourceGuard`、`moduleId`、`name`、`url`、`steps`、`testData`、`device`、`environmentId`、`useProjectAuthentication` |
| `clone_check` | 在同一项目复制配置，不复制运行记录和套件归属 | `checkId` | `name`、`moduleId` |
| `patch_check_steps` | 按索引增删、替换或移动步骤 | `checkId`、`expectedUpdatedAt`、`operations` | `dryRun` |
| `batch_create_checks` | 批量创建，每项提供预跑证据说明 | `projectId`、`checks` | `dryRun` |
| `batch_update_checks` | 原子更新公共字段或步骤，需提供至少一项变更 | `projectId`、`checks` | `dryRun`、`operations`、`changes` |
| `delete_check` | 删除无引用 Check 及运行历史，需明确确认 | `checkId`、`confirmed` | — |

### 套件管理（9）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `list_suites` | 列出项目套件 | `projectId` | — |
| `get_suite` | 读取单个套件的完整执行配置 | `suiteId` | — |
| `create_suite` | 创建套件，至少一个 Check | `name`、`projectId`、`checkIds` | `executionMode`、`optimization`、`orderedCheckIds`、`dataCaseIndexes`、`mappings` |
| `update_suite` | 修改名称、模式、顺序和映射，指定字段才更新 | `suiteId` | `name`、`executionMode`、`optimization`、`orderedCheckIds`、`dataCaseIndexes`、`mappings` |
| `update_suite_optimization` | 更新并发、复用和资源分组 | `suiteId`、`optimization` | — |
| `add_check_to_suite` | 将已有 Check 加入套件 | `projectId`、`suiteId`、`checkId` | — |
| `remove_check_from_suite` | 移除成员及相关配置，保留 Check，不能移除最后一项 | `suiteId`、`checkId` | — |
| `validate_suite` | 静态检查套件成员、映射、数据与资源 | `suiteId` | `environmentId`、`dataCaseIndexes` |
| `delete_suite` | 删除无调度和活动运行的套件，保留 Check | `suiteId`、`confirmed` | — |

### 执行、等待与诊断（16）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `run_check` | 提交一次执行，数据驱动时须选择数据行 | `checkId` | `environmentId`、`dataCaseIndex` |
| `run_all_data_cases` | 按顺序运行全部启用的数据行 | `checkId` | `environmentId` |
| `get_run_batch` | 查询数据驱动批次及其子运行 | `batchId` | — |
| `wait_for_batch` | 等待批次结束，超时保留进度 | `batchId` | `timeoutMs`、`pollIntervalMs` |
| `run_suite` | 运行套件并取得套件运行 ID | `suiteId` | `environmentId`、`dataCaseIndexes` |
| `wait_for_run` | 等待单次运行或套件运行，两种 ID 必填其一 | — | `runId`、`suiteRunId`、`timeoutMs`、`pollIntervalMs` |
| `get_run_status` | 快速查询单次执行状态 | `runId` | — |
| `get_run_results` | 取得步骤结果、截图和 Trace 入口 | `runId` | — |
| `get_suite_run` | 读取套件进度和子运行 | `suiteRunId` | — |
| `list_check_runs` | 查看 Check 最近 20 次运行 | `checkId` | — |
| `list_suite_runs` | 查看项目最近 50 次套件运行，可按套件过滤 | `projectId` | `suiteId` |
| `cancel_suite_run` | 取消等待中或运行中的套件 | `suiteRunId` | — |
| `analyze_run_failure` | 汇总失败步骤和证据 | `runId` | — |
| `compare_runs` | 比较两次运行结果及耗时 | `beforeRunId`、`afterRunId` | — |
| `rerun_failed_checks` | 预览或执行失败项重跑 | `suiteRunId` | `dryRun`、`includeDependencies` |
| `get_suite_execution_summary` | 汇总并行、复用、断言和资源指标 | `suiteRunId` | — |

### 浏览器会话与页面操作（16）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `browser_start` | 启动无登录态的干净会话 | `projectId`、`url` | — |
| `browser_start_authenticated` | 加载匹配目标来源的项目登录态 | `projectId`、`environmentId`、`url` | — |
| `browser_navigate` | 在会话中打开新网址 | `projectId`、`sessionId`、`url` | — |
| `browser_snapshot` | 查看页面结构和操作记录 | `projectId`、`sessionId` | — |
| `browser_inspect_selector` | 统计匹配数并推荐唯一定位器 | `selector`、`projectId`、`sessionId` | — |
| `browser_get_text` | 读取非敏感元素的可见文字 | `selector`、`projectId`、`sessionId` | — |
| `browser_screenshot` | 获取即时截图，表单输入会被遮挡 | `projectId`、`sessionId` | — |
| `browser_click` | 点击唯一元素 | `projectId`、`sessionId`、`selector` | `confirmedSideEffect` |
| `browser_fill` | 填写非敏感字段 | `projectId`、`sessionId`、`selector`、`value` | — |
| `browser_select` | 选择下拉框选项 | `projectId`、`sessionId`、`selector`、`value` | — |
| `browser_press` | 按键或组合键，默认作用于焦点 | `key`、`projectId`、`sessionId` | `selector`、`confirmedSideEffect` |
| `browser_hover` | 悬浮到唯一元素 | `selector`、`projectId`、`sessionId` | — |
| `browser_scroll` | 滚动容器或页面，至少提供一个非零偏移量 | `projectId`、`sessionId` | `selector`、`deltaX`、`deltaY` |
| `browser_upload_file` | 上传单个文件，须先确认 | `selector`、`fileName`、`contentBase64`、`confirmedSideEffect`、`projectId`、`sessionId` | `mimeType` |
| `browser_download` | 点击导出并核对文件名、字节数和 SHA-256 | `selector`、`projectId`、`sessionId` | `timeoutMs`、`confirmedSideEffect` |
| `browser_wait` | 等待元素可见或隐藏 | `projectId`、`sessionId`、`selector` | `state`、`timeoutMs` |

### 浏览器标签页、等待与步骤转换（13）

| 工具 | 用途 | 必填参数 | 可选参数 |
|---|---|---|---|
| `browser_list_tabs` | 列出标签页，可等待打开指定数量 | `projectId`、`sessionId` | `minTabs`、`timeoutMs` |
| `browser_switch_tab` | 切换到指定标签页 | `tabId`、`projectId`、`sessionId` | — |
| `browser_close_tab` | 关闭指定页，最后一页改用关闭会话 | `tabId`、`projectId`、`sessionId` | — |
| `browser_switch_frame` | 进入 iframe，省略定位器返回主文档 | `projectId`、`sessionId` | `selector` |
| `browser_handle_dialog` | 为下一次操作预设 accept 或 dismiss | `decision`、`projectId`、`sessionId` | `promptText`、`confirmedSideEffect` |
| `browser_wait_for_response` | 匹配接口响应，可指定 HTTP 状态 | `urlContains`、`projectId`、`sessionId` | `status`、`timeoutMs` |
| `browser_wait_for_url` | 等待当前 URL 包含指定片段 | `urlContains`、`projectId`、`sessionId` | `timeoutMs` |
| `browser_capture_value` | 采集会话变量，除 URL 外须传定位器 | `captureSource`、`saveAs`、`projectId`、`sessionId` | `selector`、`attributeName`、`replace` |
| `browser_assert` | 重试浏览器断言，不匹配时返回失败 | `assertion`、`projectId`、`sessionId` | `selector`、`expected`、`exact`、`timeoutMs` |
| `browser_validate_steps` | 检查当前页面定位器、配置和断言 | `steps`、`projectId`、`sessionId` | — |
| `browser_replay_steps` | 在当前会话执行一组浏览器步骤 | `steps`、`projectId`、`sessionId` | `confirmedSideEffect` |
| `browser_export_steps` | 导出已记录步骤及待补齐项 | `projectId`、`sessionId` | `includeFileContent` |
| `browser_close` | 关闭会话并释放资源 | `projectId`、`sessionId` | — |

相关资料见 [英文接口及客户端配置](./mcp-server.md)、[AI 测试生成指南](./ai-test-generation.md) 和 [仓库说明](../README.md)。
