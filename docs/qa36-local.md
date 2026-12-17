# FXZ-QA 03 #36 本地集成验收

2026-12-15，Windows，Node 24.22.3，Playwright 1.61.0，Edge 159.0.4402.55。只使用两个本机合成夹具，没有访问真实案件、生产站或外部测试系统。没有推送、部署或修改其他工作树。

[站点](http://127.0.0.1:24601) · [后端](http://127.0.0.1:24602/health) · [数据库健康](http://127.0.0.1:24602/health/db) · [联合套件](http://127.0.0.1:24601/projects/cmxo4j1380004aeeof9icrxy0/suite-runs/cmxo4jeeo0016aeeokzyunu64) · [66 步](http://127.0.0.1:24601/runs/cmxo4j0ib0003aeeoxvpjsfrn) · [A10](http://127.0.0.1:24601/runs/cmxo4jxsw002eaeeo5v2aq5oe)

本机账号 qa36@example.test，密码仅在本工作树根 .env 的 ADMIN_PASSWORD。前端 HTTP 200，两项健康检查正常。PostgreSQL 16 独立容器 wt-qa36-db、库 qa36，Redis 7 独立容器 wt-qa36-redis，队列前缀 wt-soft-assert-qa36，worker 并发 4。只初始化合成管理员和中文界面，未运行含外部演示定时任务的默认 seed。启动日志记录 0 个定时任务。

## 代码

分支 `chentc-tc/integrate-soft-assertions-parallel-reuse`。共同基线 `e3c682a9b2a11f9bd53ea929ae2524c22a448ae5`。合并提交 `f3b8f1efb62b7dd67a36120969081210469128c1` 的两个父提交分别是软断言 `091585be94819249157c7eb9b40f3a38c414dd1e` 和并行复用 `9aa6c34c833dfddf4cab3c1001914e3f372de10f`。两次 git merge-base --is-ancestor 均退出 0。验收代码 `afac537e7c85724acc0a4327c2f485c80ab2187a` 相对基线 43 文件 +3079/-283，相对软断言 30 文件 +1878/-133，相对并行版 31 文件 +1429/-213。后续报告单独提交。

六处文件冲突处理如下。

- backend/src/index.ts 采用并行版同义主机绑定。schemas/test.schema.ts 保留断言和资源校验导入。
- queue/worker.ts 合并许可检查、取消和超时处理。软失败记入最终状态，清场、Trace 和停放流程继续。归还页面前解绑本次监听器。硬失败保留阻断行为。
- services/suite-runner.ts 同时读取 stepResults 和 executionMetrics，返回子项进度与实际重叠。frontend/src/types/index.ts 同时保留两类字段。mcp-server/src/tools.ts 同时返回 resourceGuard 和默认 stop。

## 同一套件 A/B/A

项目 cmxo4j1380004aeeof9icrxy0，套件 cmxo4j15t000gaeeoipymgikw。三个 Check 依次为 cmxo4j13x0008aeeopz23yzye、cmxo4j14f000aaeeo959ouzlm、cmxo4j14u000caeeoh0zjq7o6。预跑写入、读取、清空后保存。两路分别操作 sbae64806-0 和 sbae64806-1。计时从 POST 到轮询发现终态，每种配置单次，含轮询开销。同期运行独立软断言项目，结果仅作本机样本。

| 配置 | Suite Run | 状态 | 毫秒 | 峰值 / 重叠毫秒 | A2 新页 / 就绪毫秒 |
| --- | --- | --- | ---: | --- | --- |
| 全关，串行冷启 | cmxo4j19c000iaeeodrqznl5t | PASSED | 10500 | 1 / 0 | 1 / 453 |
| 同样 36 步，并发 2 + PAGE | cmxo4j9ec000uaeeoqqr39d5u | PASSED | 6468 | 2 / 3911 | 0 / 9 |
| 再加连续软失败和后续断言 | cmxo4jeeo0016aeeokzyunu64 | FAILED | 6218 | 2 / 2869 | 0 / 10 |

等量对照少 4032 ms，约 38.4%。联合组以第一个后端写入开始为零点，A1 写入 0–335 ms，B 写入 0–334 ms，真实重叠 334 ms。B 清空 705–1040，A1 清空 1628–1964，A2 写入 3346–3673、清空 3941–4272。六次事件同资源重叠标记均为 false，两资源最终只读确认 clean。

- [A1](http://127.0.0.1:24601/runs/cmxo4jeer0018aeeouugni52p) 第 9、10 步连续失败并 continued，第 11–15 步断言、采集、清空与身份检查通过，13 通过、2 失败，cleanup verified，Run 和套件均 FAILED。
- [B](http://127.0.0.1:24601/runs/cmxo4jeet001aaeeo0tv7f3yt) 12/12 通过，独立标记。 [A2](http://127.0.0.1:24601/runs/cmxo4jeev001caeeogvbl22ix) 12/12 通过，实际 PAGE，pagesCreated 0，写入前验证身份、空输入框、空输出、清洁标记及匿名账号。三条都有独立 Trace。
- UI 编辑保存套件、API 回读数据集和资源映射、MCP 更新与回读保护配置、并发设置、失败步数和 PAGE 均通过。A06 的 [编辑器](http://127.0.0.1:24601/tests/cmxo4jgyd001gaeeovry09it7/edit) 另测复制、保存、非法模式拒绝和运行快照。A09 混合套件 cmxo4ju2l0026aeeo5ccmute1 正确保留失败。

## 逐项复核

- 66 步 A02 已核对每步顺序、截图和状态。35–37 预置失败，54–56 和 66 通过，63 通过、3 失败、0 未执行，夹具独立读回 clean。旧格式省略 failureMode 的 [A01](http://127.0.0.1:24601/runs/cmxo4j90g000saeeo8znqhm4e) 在第 35 步停止，31 未执行。A03 cmxo4jdjb0014aeeoupd36ie2 软失败后遇硬失败停止。
- 边界项目 cmxo4k38u002haeeo9gbz1uoz。旧串行传值 cmxo4k3cr002vaeeofdz46l99 四条通过，峰值 1。两个合成认证账号通过，失效 cmxo4kkef003paeeow6toj9it 在首步失败，零写入。错误映射 cmxo4klhl003taeeody0ia0ge、身份不符 cmxo4kqdo0043aeeo9ogi46up 被拒绝。
- 清场故障 cmxo4kv9b004faeeosgfvqt0n 首项 unknown，同案被阻断，另两项通过。合成资源恢复后 cmxo4l8ge0051aeeo3h2d908z 四条通过。写入中取消 cmxo4lcfp005baeeofj9ufgsz 为 CANCELLED，后继未写入，隔离记录保留。首轮边界脚本未还原认证配置，失败报告 report-b40aa31f.json 保留。修正后重新执行。
- 根据用户最新要求，本机根 .env 已开启 WRIGHTTEST_RAW_BROWSER_EVIDENCE=1。原始输入、断言、采集、截图以及未修改的 Trace 可供有项目读取权限的用户和 MCP 复核。A10 默认、stop、continue 分别为 cmxo4joix001oaeeoaaexu9ky、cmxo4jsnn001waeeorvqqur3m、cmxo4jxsw002eaeeo5v2aq5oe。跨定位器匹配、回显、采集、PNG 像素、UI、存储和 MCP 已验证，三条 ZIP 均下载解压并在浏览器打开到步骤 2。密码框与签名查询串 cmxo4kvyh004taeeo894w3g5k 也返回原始比较值。未登录 401、外项目 403。平台凭据管理和项目权限保持原逻辑。开关不追溯改写历史，关闭后也不会抹掉已持久化数据。
- 中间提交 7c74033 曾丢弃敏感输入 Trace，9cef5a8 已撤销该行为。临时三条 cmxo4dkdq0005ae5ozhxl777n、cmxo4doiq000sae5o72vt1nx0、cmxo4ds2f000yae5ov4kaudyc 无法补录，已保留并另跑。最终抽取 46 条 Run，44 条匹配 worker 终态日志，另 2 条取消前未获执行。41 条执行浏览器步骤的均有 Trace，3 条准入阻断和 2 条排队取消没有浏览器轨迹。

## 复验与回退

保留本工作树根 .env，从仓库根执行。服务仍在运行时只需执行测试部分。新环境先设置独立本地端口、数据库、Redis、合成管理员和浏览器路径，使用空库及无定时任务账号。不要对旧库运行 seed。构建或重新安装前备份本地缓存报告。

```powershell
npm.cmd ci --offline --no-audit --no-fund
node --env-file=.env node_modules/prisma/build/index.js generate --schema backend/prisma/schema.prisma
node --env-file=.env node_modules/prisma/build/index.js migrate deploy --schema backend/prisma/schema.prisma
node node_modules/typescript/bin/tsc -p mcp-server
node node_modules/typescript/bin/tsc -p backend --noEmit
node node_modules/typescript/bin/tsc -p frontend --noEmit
# 以下四个进程分别启动
node --env-file=.env --import tsx backend/src/index.ts
node --env-file=.env node_modules/vite/bin/vite.js frontend --host 127.0.0.1 --strictPort
node --env-file=.env tests/fixtures/soft-assertion-fixture.mjs
node --env-file=.env tests/scripts/parallel-execution-local.mjs --fixture
# 测试。joint 后缀替换为本轮 report 文件名中的八位值
node --env-file=.env tests/scripts/parallel-execution-local.mjs --joint
node --env-file=.env tests/scripts/verify-soft-assertions.mjs joint-bae64806
node --env-file=.env tests/scripts/parallel-execution-local.mjs --boundaries
node --env-file=.env tests/scripts/verify-soft-assertions.mjs A02 A01 A03 A06 A09 A10-fill A10
$env:RUN_PARALLEL_BROWSER_REGRESSION='1'
node --env-file=.env --import tsx --test backend/tests/run-execution.test.ts backend/tests/suite-configuration.test.ts
```

三工作区类型检查通过，单元及浏览器回归 8/8。原始数据见 node_modules/.cache/parallel-31/report-bae64806.json、report-77e37c25.json、.soft-assert-local/ 和 .qa36/evidence.log、evidence.err、audit.json。审计命令为 `node --env-file=.env .qa36/audit.cjs`。这些本地运行产物不纳入 Git。

迁移 20261215100000_run_resource_permits 增加 Test.resourceGuard、TestRun.executionSnapshot、executionMetrics 和 RunResourcePermit 表与索引。本次空库已执行所有迁移。回退时停止新投递、排空运行并确认被隔离资源状态，保留库和报告备份。可先设并发 1、OFF、硬断言并关闭原始证据开关，重启本环境。完整回退请在另外的隔离目录使用基线和迁移前备份，保持新库只读以供审计，避免旧 worker 与新队列混用。
