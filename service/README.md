# Systemd service deployment

This directory contains systemd unit templates and helper scripts for running the project without Docker.

## Install and start

Run from the repository root:

```bash
npm ci
npm run build
```

Then install and start the services:

```bash
./service/install.sh
```

The script automatically detects:

- project directory
- service user and group
- `node` / `npm` absolute paths
- `APP_PORT` from `.env` and maps it to systemd `PORT`
- `.env` values required by the app

It renders and installs:

- `pnx-management-server.service`
- `pnx-management-cron.service`
- `pnx-management-feishu-ws.service`（可选；设置 `ENABLE_FEISHU_WS=true` 才安装并启动）
- `pnx-management-feishu-approval-ws.service`（默认安装并启动；设置 `ENABLE_FEISHU_APPROVAL_WS=false` 可跳过）

Then it runs `systemctl daemon-reload`, enables the selected services, and starts them. By default the web, cron, and approval Feishu WS services are installed; the notification Feishu WS worker remains opt-in via `ENABLE_FEISHU_WS=true`.

The web service runs `npm run db:deploy` before `npm start`, so PostgreSQL migrations are applied during service startup. It does not run `npm run build`; build the app before installing or restarting the service after code changes.

`DATABASE_URL` is required and must be a PostgreSQL connection string. SQLite is not supported.

If the current user needs sudo and cannot use passwordless sudo, set `SUDO_PASSWORD` in `.env` or in the shell before running the script. The generated runtime env file excludes `SUDO_PASSWORD`.

## Dry run

To render files without installing services:

```bash
DRY_RUN=true ./service/install.sh
```

Rendered files are written to `/tmp/pnx-management-service-dry-run` by default.

## Uninstall

```bash
./service/uninstall.sh
```

The uninstall script stops and disables both services, removes the unit files, and keeps `/etc/pnx-management/pnx-management.env`.

To remove the generated runtime env file as well:

```bash
REMOVE_ENV_FILE=true ./service/uninstall.sh
```

Application data in PostgreSQL and uploaded files are not removed.

## 测试域名与性能验收

供验收和性能测量的测试域名使用 `npm run build` + `npm start`。`next dev` 的开发工具、HMR 和即时编译成本不代表发布后的行为。保留独立开发服务用于编辑，不将它作为性能验收上游。

`pnx-management-staging.service` 是可选的独立 Web 服务模板，现有 `install.sh` 不会自动安装它。部署时先替换用户、Node/npm 路径、测试仓库路径、测试环境文件和端口占位符；使用测试数据库与对应环境，设置 `NOTIFICATION_DELIVERY_DISABLED=true`。模板仅启动 Web，不安装 cron/飞书长连接，也不自动构建或执行迁移。

在测试 checkout 完成依赖安装、所需数据库迁移及生产构建后，再安装或重启测试 Web 服务。示例启动命令（用于核对模板，勿与已占用同端口的服务同时运行）：

```bash
npm run build
npm start -- --hostname 127.0.0.1 --port 3001
```

构建时自动生成一次前端发布号，保存在 Next 的 `.next/required-server-files.json` 中；`next start` 读取该构建发布号，与已编译页面和静态资源一致。可以在构建时设置 `NEXT_PUBLIC_FRONTEND_VERSION=YYYY.MM.DD.N`；启动时不需要再次设置，若显式设置则必须与构建相同。部署时保留整个构建目录。受控 Playwright 仍使用自己的 `.next-playwright`，不读取普通 `.next` 的发布号。

## HTTPS 入口配置

`reverse-proxy.conf.example` 提供可审核的 Nginx/OpenResty 配置示例，不由服务安装脚本应用。上游监听本机 HTTP；浏览器侧的 HTTP/2 由 HTTPS 入口启用，不能通过 Next 应用配置打开。Nginx Proxy Manager 使用 SSL 页的 HTTP/2 开关，避免将示例的 `server` / `listen` 段粘进 Advanced 配置。手写配置需先核对版本：示例 `http2 on` 需要 Nginx 1.25.1 或兼容实现；旧版本使用其支持的 `listen 443 ssl http2` 语法。

gzip 默认配置在入口；Brotli 仅在模块已安装、加载并经配置检查后启用。示例清除发往 Next 的 `Accept-Encoding`，由入口根据浏览器能力选择压缩方式。保留应用的 `Cache-Control` 和 `Vary`，动态页面与附件继续经过应用路由及权限检查。生产静态 hash 资源、版本化品牌图片已有长期缓存，不需要在反代上覆盖全部响应的缓存策略。

替换域名、证书和上游后先运行对应环境的 `nginx -t`；确认成功才按部署流程重载。发布后低频只读检查：

```bash
curl --http2 -sS -o /dev/null -w '%{http_version}\n' https://staging.example.com/login
curl -sS -D - -o /dev/null -H 'Accept-Encoding: gzip' https://staging.example.com/login
curl -sS -D - -o /dev/null -H 'Accept-Encoding: br' https://staging.example.com/login
```

`--http2` 允许协商回退，必须检查输出确为 `2`；压缩检查以响应 `Content-Encoding` 为准。另在浏览器确认无 HMR/devtools、同名静态文件没有不同 `dpl` 重复下载，并重新测量移动加载指标。以上模板不更改现有正式或测试域名服务。

反向代理须保留应用现有 `100m` 请求体上限（域内文件大小规则仍由服务端校验）；Nginx 默认 `1m` 会提前拒绝正常附件。使用 Nginx Proxy Manager 时也应在对应入口保留该上限。
