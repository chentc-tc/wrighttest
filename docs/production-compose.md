# WrightTest 生产部署

生产配置独立运行，五个服务统一使用 fxz-wrighttest 镜像名。前后端按当前源码构建，WRIGHTTEST_IMAGE_TAG 仅影响前后端。其余三个服务用仅含 FROM 的内联 Dockerfile 为生产基础镜像生成本地标签，不安装软件或修改启动命令。部署时需能获取这些基础镜像。

| 本地镜像 | 生产基础镜像 |
| --- | --- |
| fxz-wrighttest:postgres-16.16-alpine3.23 | postgres:16.16-alpine3.23 |
| fxz-wrighttest:redis-7-alpine | redis:7-alpine |
| fxz-wrighttest:novnc-0.4.0 | sacha1bu/wrighttest-novnc:0.4.0 |

PostgreSQL 与 Redis 只在 Compose 网络内提供服务，原生 VNC 不发布到宿主机。

## 根目录配置

这台 CentOS 7 服务器的生产前端复用本机镜像 `wrighttest-frontend:0.4.0-centos7`。构建前用 `docker image inspect wrighttest-frontend:0.4.0-centos7 --format '{{.Id}}'` 核对本机镜像。迁移到其他主机时，请先导入该镜像，或用 `WRIGHTTEST_FRONTEND_RUNTIME_IMAGE` 指定已验证兼容、提供 Nginx 和 curl 的运行镜像。开发环境默认仍用 nginx:alpine。

本地开发继续使用根目录 .env。生产部署只上传源码部署包，解压到独立的新目录，保留服务器原目录和 .env。不要上传开发机的 .env。

生产命令先读取原生产 .env，再加载包内的 .env.prod.example。后者只设置 Compose 文件、网络和镜像标签，不包含凭据。如需自定义，可将模板另存为 .env.prod 并相应调整命令。新安装需单独准备生产 .env，至少设置 POSTGRES_PASSWORD、ADMIN_PASSWORD、JWT_SECRET 和 DATABASE_CREDENTIALS_ENCRYPTION_KEY。

前端通过同源 /api 和 /novnc 访问后端及录制界面。仅允许可信网络访问录制界面。

## 原地升级已有生产项目

在解压后的目录执行以下只读检查。确认当前生产项目名为 wrighttest-official，并核对正在挂载的 PostgreSQL 和登录态卷分别为 wrighttest-official_postgres_data 和 wrighttest-official_auth_states。若名称不符或使用宿主机路径，请先调整挂载，避免启动空库。

```sh
prod() {
  docker compose -p wrighttest-official --env-file /mnt/zhzausers/autotest01/wrighttest-official/.env --env-file .env.prod.example -f docker-compose-prod.yml "$@"
}
prod config -q
prod ps
docker inspect -f '{{range .Mounts}}{{println .Name .Destination}}{{end}}' wrighttest-official-postgres-1 wrighttest-official-backend-1
```

确认备份好数据库、登录态、原密钥及旧截图和 Trace 后，才在同一终端执行以下升级命令。服务会重建，后端启动会执行 Prisma 迁移和种子脚本。不要先删除旧卷。不同项目无法同时占用同一 IP 和端口。

```sh
prod up -d --build --wait
prod ps
```

## 数据与录制

- postgres_data 保存数据库，包括检查项、步骤、套件、运行截图和 Trace。
- auth_states 保存加密登录态文件，需单独备份并保管密钥。
- x11_socket 用于后端和 noVNC 共享显示连接，无需备份。

常驻服务不挂载截图和 Trace 目录。旧版本尚未入库的历史文件需按[迁移说明](artifact-storage.md)单独导入。不要在升级时使用 `down -v`。
