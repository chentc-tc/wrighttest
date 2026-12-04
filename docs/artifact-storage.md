# 检查项截图与 Trace 的迁移和备份

新运行的截图与 Trace、步骤验证生成的 Trace 存储在 PostgreSQL。运行记录继续使用原文件名作为索引，二进制内容由 RunArtifact 和 RunArtifactChunk 两张表保存，分块大小为 512 KiB。截图直接入库。Playwright 生成 Trace 时需要短暂使用系统临时目录，完成后会清理。运行详情、下载和 Trace Viewer 沿用项目权限与短时链接。

删除运行记录会级联清理关联的文件和分块。步骤验证没有运行记录，新的验证文件随项目删除。旧验证文件没有项目归属，迁移后仅归档，不开放给任何项目。请监控数据库、WAL 和备份的空间占用。备份可能包含页面数据与请求头，需限制访问并加密。

## 升级旧实例

先备份数据库与旧目录，停止旧版本的写入，在能同时访问原目录和对应数据库的环境执行。生产镜像启动时会执行 Prisma 结构迁移。新安装无需导入历史文件。

本机开发模式在仓库根目录执行以下命令。数据库连接取自根目录 .env，默认读取 backend/screenshots 和 backend/traces。先通过项目的 Prisma 部署流程应用迁移。

```sh
npm run prisma:generate -w backend
npm run artifacts:migrate -w backend
npm run artifacts:migrate -w backend -- --verify-only
```

以下命令使用[生产部署说明](production-compose.md)中的 prod 函数，请先在同一终端定义该函数。仅当旧截图和 Trace 尚未入库时，才需临时挂载旧卷。先确认生产数据库已迁移且服务已启动，在项目根目录将 OLD_SCREENSHOTS 和 OLD_TRACES 设置为原有 Docker 卷的实际名称，再执行以下命令。请勿将宿主机开发目录当成生产卷。

```sh
(
  set -eu
  docker volume inspect "${OLD_SCREENSHOTS:?请指定旧截图卷}" "${OLD_TRACES:?请指定旧追踪卷}" >/dev/null
  prod run --rm --no-deps \
    -v "$OLD_SCREENSHOTS:/app/backend/screenshots:ro" \
    -v "$OLD_TRACES:/app/backend/traces:ro" \
    -w /app/backend backend node dist/src/scripts/migrate-artifacts.js
  prod exec -T -w /app/backend backend node dist/src/scripts/migrate-artifacts.js --verify-only
)
```

导入工具按已结束运行的文件引用和历史 validation-*.zip 处理，不猜测其他孤立文件的归属。每个文件独立提交，支持中断后重跑。已有数据不会被覆盖。工具比对文件和数据库内容的 SHA-256，原文件已移走时校验数据库自身。缺失、归属冲突或校验不通过时报告失败并以非零状态退出。请核对 verified 数量和 failed 为 0。生产后端不再挂载旧卷，历史文件入库后才能从页面读取。导入不会删除本地文件，确认备份可恢复后再决定是否清理。

## 备份及恢复验证

用 PostgreSQL 客户端连接对应实例，在已配置好数据库连接参数的环境执行。应使用新的备份文件名和空的恢复库，避免覆盖现有数据。

```sh
pg_dump -Fc -f wrighttest-backup.dump playwright_testing
createdb wrighttest_restore_check
pg_restore --exit-on-error --no-owner -d wrighttest_restore_check wrighttest-backup.dump
```

在独立恢复环境连接恢复库，不挂载旧截图和 Trace 目录，执行上述 --verify-only 校验，再打开运行详情抽查截图与 Trace。无需另外恢复截图和 Trace 卷。不要让恢复环境连接生产队列。

项目登录态文件仍使用独立的加密存储，需另行备份 auth_states 卷或对应宿主机目录，并安全保存原 .env 中的加密密钥。数据库备份不包含 Redis 中尚未执行的任务。
