# pnx management

Next.js 全栈管理系统。采购报销、项目管理、物资管理与反馈中心共用飞书统一账号。

所有设备共用一套页面、导航、表格和时间线，不按设备隐藏业务功能或切换专用界面。窄窗口通过内容区域滚动、时间线缩放及通用表单访问完整功能。

时间线的任务行与计划轨道统一显示“项目名称 / 任务名称”，两个名称分别链接至项目和任务详情；无所属项目时仅显示任务名称。未保存的新任务不提供任务详情链接，人员行保持原样，状态与进度警示不变。

进行中的任务详情在“修改任务基本信息”左侧提供“催促任务”；所有有查看权限的有效登录用户均可使用，无需编辑权限。催促信息可不填，最多 500 字；同一任务所有用户共享 5 分钟冷却。催促向当前有效负责人、参与人、两类全局管理员及催促人生成站内通知，并通过通知机器人发送强制普通飞书通知（不受 TASK 分类偏好关闭影响，但遵守禁发、白名单和有效身份规则）。成功提示表示已提交投递，不代表飞书已送达；催促记录会显示在近期动态中，不改变任务或审批状态。

编辑已有任务草稿并保存成功后，系统会询问是否立即激活。选择“暂不激活”返回任务详情并保留草稿；选择“立即激活”仍由服务端校验权限、最新版本和激活条件。激活失败不回滚已经保存的修改；网络异常时应返回详情确认最新状态。新建草稿和计划修订不显示此提示。

有激活权限的用户离开草稿任务详情（点击当前标签页链接或浏览器返回）时，会再次收到激活提醒，可留在当前页、暂不激活继续离开，或激活成功后离开。无激活权限和非草稿任务不提示；进入当前任务的编辑页、同页时间线定位和新标签页链接不提示。刷新或关闭标签页只能显示浏览器原生离页确认，不能在其中激活任务；实际激活仍由服务端校验权限、版本和计划条件。

- 技术文档：[`docs/TECH.md`](docs/TECH.md)
- 消息发送矩阵：[`docs/NOTIFICATIONS.md`](docs/NOTIFICATIONS.md)
- 测试手册：[`docs/TESTING.md`](docs/TESTING.md)
- 工作规范：[`docs/AGENTS.md`](docs/AGENTS.md)

## 项目／任务／会议链接预览

项目、任务和会议详情链接可直接分享至飞书。未登录访问原链接时，页面仅显示名称、类型和“登录查看详情”入口，并提供无需执行 JavaScript 的标准网页预览元数据；所有未删除的项目／任务均适用，包括草稿、待审批和各类终态；所有现存会议均适用，会议名称使用主题。任何持有链接的人都能读取名称，描述、成员、审批、评论、附件，以及会议内容、参会人和关联任务仍需登录并通过现有权限检查。

点击登录后返回原详情，保留时间线的 `center`、`scale`、`focus` 等参数；启用 JavaScript 时也保留锚点。已删除或无效链接显示通用 404。飞书卡片的具体样式和旧链接缓存由飞书决定，系统不主动发送消息，也不提供定制卡片回调。

## 手机访问

手机与电脑使用相同网址、账号权限和业务流程。宽度不足 1024px 时，顶部菜单打开系统导航，模块标题旁的菜单打开采购、物资或项目导航；全部入口仍可访问。普通列表在窄屏重排为卡片，采购汇总等比较型表格保留区域内横向滚动。

采购订单与明细汇总每页显示 20 条；任务普通列表也按 20 条翻页。采购汇总的总价始终对应全部筛选结果，“导出该车组 BOM”包含该车组全部技术组，“导出全部 BOM”包含全部已提交明细，均不受当前页限制。参考图片先加载小预览，多图可展开，点击图片查看原图。

- 时间轴可用手指滑动浏览；选择投入后使用“编辑投入／查看投入详情”。较短或重叠记录可从“当前时间范围的投入”列表选择，每次展开 20 条。触摸滑动不会直接修改时间。
- 任务计划可在“勾选节点与批量移动”中勾选节点、填写天数并整体移动，也可直接编辑节点时间；保留原有边界校验和撤销。桌面仍支持鼠标拖动和快捷键。
- 反馈在手机显示列表或当前会话，使用“返回反馈列表”切换；当前页面内切换会话或旋转屏幕会保留各会话的未发送文字和图片，离开或刷新页面不保证保留。
- 手机可使用现有二维码链接领用、归还物资并上传照片。D110 Type-C 直连打印仍要求浏览器支持 Web Serial；不支持时可下载二维码或复制链接到支持的电脑处理。

实施清单与实际验收记录见 [`docs/MOBILE_INTERFACE_PLAN.md`](docs/MOBILE_INTERFACE_PLAN.md)。窄屏与触摸自动化不代表已完成 iOS、Android 或飞书内置浏览器真机认证。

## 管理员全局进度总结

系统管理员在“项目管理 → 通知 → 通知设置”（`/progress/notifications?view=settings`）配置各类每日提醒、“个人总结”和“管理员全局总结”。每类支持多个时间点及启用/禁用；卡片右上角开关左侧的“立即执行”经确认后仅运行该类提醒一次，不改变定时开关，也不占用下一次定时执行。个人总结分别发给相关人员，全局总结只发有效全局管理员；两类总结每个 Task 只报告当前计划中按顺序排列的第一个进行中节点，没有进行中节点时明确标注，不列出后续未开始节点。管理员全局总结保留最近 20 次执行记录及完整 Markdown。

总结汇总有效 Task 的首个进行中节点、负责人、计划启动/截止、未激活/逾期风险，以及验收、计划修订和任务结束三类待审批事项；个人总结按本人参与和待办筛选，全局总结仅通知有效全局管理员，不替代原有成员提醒。自动任务需要单独运行 `npm run cron`；升级时通过既有 `npm run db:deploy` 部署新迁移。配置入口沿用全站响应式界面。

## 会议记录

- 全局超级管理员可在会议列表的“会议模板”区域创建、编辑和删除共享模板，其他用户不展示模板。模板包含名称、说明及会议主题、参与人、展示项目、展示任务、纪要，不包含任何工作时间或周期配置。
- 从模板卡片“使用模板”，或在创建会议页选择模板，会一次性填充非时间字段，不会立即创建会议。新建会议仍默认最近七天；更换模板需确认覆盖已有非时间内容（模板空值也会覆盖），始终保留已填时间。关闭模板提示不清空内容。
- 填充后可自由修改；会议与模板无关联，修改或删除任意一方都不影响另一方。模板删除保留审计历史，不发送通知。引用的人员或项目／任务已不可用时显示字段错误，需重新选择后保存；模板本身被删除不影响已填好的有效会议草稿。
- 模板列表按更新时间倒序独立分页，不受会议筛选影响。`20260913140000_meeting_templates` 仅新增模板及参与人表，不回填现有会议；部署前按测试指南在隔离 PostgreSQL 验证迁移。

- 在职参会者可在详情页“相关任务进度”内发送投入填写提醒。弹窗默认选择会议工作区间内没有未删除投入记录的人员（以区间相交判断），也可补选其他参会者；停用或未绑定账号者不可发送。发送生成站内通知和普通通知机器人队列，不代表飞书已送达。同一请求重试不重复发送，新一次提醒不设冷却时间。

- 会议列表支持主题、参与人（含历史会议中的停用人员）、我创建的会议、直接展示项目/任务及未关联条件组合筛选。工作区间可选最近 7/30/90 天开始，或自定义北京时间日期范围（含结束日期当天，按区间相交筛选）；这不是会议召开日期。默认按创建时间倒序，也可按最近更新或工作区间开始排序。筛选条件保存在 URL 中，翻页保留条件，重新筛选回到第一页，“重置”恢复默认。

- 创建或编辑会议时可选“展示项目”和“展示任务”（各最多 50 个），仅保存时间线展示配置，不改变项目归属或参与人。所选项目动态展示其当前任务，直接选择的任务移动项目后仍展示；重复选择自动合并。
- 时间线包含所选任务的当前计划、节点及工作范围内所有人员的投入；不要求任务已有工作记录，也包含已完成／归档任务。原数据变化在重新打开或刷新时间线时体现。不可用对象提示管理员移除，不影响其余内容；纪要保持普通多行文本。
- 会议详情、创建及编辑预览复用工作台完整时间线：默认周尺度、底部滑块、今天定位和双击投入详情。已保存会议的详情页按每条投入的权限开放编辑和软删除：本人、对应 Task 负责人、全局超级管理员或项目管理员可管理有权限的记录；管理员无需参会即可代改他人投入。普通参会者可新增本人投入，全局管理员无需参会即可在展示的在职人员行拖选新增他人投入。创建和编辑表单中的时间线预览只读。投入沿用原有时间和任务规则，移出会议展示范围后仍保存在系统中。日历范围按内容留白；超长计划复用三年显示窗口及最早／最新内容定位，不扩大会议工作记录查询范围。
- `20260912150000_meeting_timeline_display` 为已有会议增加空展示配置，保留原纪要和版本；需先在隔离库验证迁移，再部署应用。

项目管理主导航中的“会议”与“项目”并列，入口为 `/progress/meetings`，会议不归属于项目。

- 所有登录用户均可查看全部会议，包括主题、参与人、纪要及参与人的跨项目工作时间线；参与人不是访问白名单。
- 只有在职全局超级管理员可以创建、修改会议和纪要，项目管理员没有会议维护权限。保存即公开，纪要可以稍后补充；保存本身不发送通知、不设置草稿或发布流程。
- 创建时选择 1–50 位参与人及工作开始、结束时间，并预览现有时间线。时间为北京时间，工作区间采用 `[开始, 结束)`，最长 366 天，表示讨论的工作范围而非会议召开时间。
- 时间线显示实时数据，不保存历史快照；加载会议设置的完整工作时间范围，使用现有底部滑块和缩放功能浏览，不另设查看区间。单次查询超过 5000 条记录时明确报错，不静默省略。所有查看者均只读，点击记录可看详情。
- 纪要为可选的多行正文。多人编辑发生冲突时保留当前输入并提示刷新，不自动覆盖；已选参与人停用后仍保留历史关联。
- 会议详情的“导出会议纪要”供在职登录用户一键生成并复制纯 Markdown 文本，可粘贴到飞书文档继续记录。内容包括会议名称、北京时间工作区间（不是开会时间）、参与人和会议链接；进行中任务仅取指定任务及指定项目下的当前进行中任务，项目和任务分别链接；个人汇报填入参会人在完整工作区间内可查看的投入原文，“其他”保留已保存纪要，“下周安排”只列姓名待补充。无记录明确提示，不推测完成状态；剪贴板不可用时可在弹窗全选手动复制。导出读取最新数据、不修改会议、不下载文件或发送飞书消息，也不保证飞书自动将 Markdown 转为富文本。

新增数据库结构由 `20260912120000_independent_meeting_records` 迁移创建。部署先完成隔离库验证，再执行受控 `npm run db:deploy` 并重新生成 Prisma Client／重启应用。迁移只创建 `MeetingRecord`、`MeetingRecordParticipant`，不读取、覆盖或删除其他实验会议表；旧实验分支留下的迁移历史和数据应另行核对，不使用 reset 或手工修改迁移记账消除差异。

## 快速启动

```bash
cp .env.example .env   # 填写飞书凭证、AUTH_SECRET、POSTGRES_PASSWORD
npm install

# 本地开发只启动 PostgreSQL，应用在宿主机运行
docker compose up -d postgres

npm run db:deploy
npm run dev
```

本轮起不迁移旧 SQLite 数据；首次部署从空 PostgreSQL 库开始，通过 seed 初始化角色和规则。

访问 http://localhost:3000 ，使用飞书登录。

日志默认输出到 stdout/stderr，生产和测试为 JSON line，开发可设置 `LOG_FORMAT=pretty`。常用级别为 `LOG_LEVEL=debug|info|warn|error|silent`；敏感字段会自动脱敏，详细规范见 [`docs/TECH.md`](docs/TECH.md#结构化日志)。

| 服务 | 运行位置 | 端口 |
|------|----------|------|
| PostgreSQL | Docker `postgres` | **5432** |
| Next.js | Docker `app` 或宿主机 `npm run dev` | **3000** |
| cron | Docker `cron` 或宿主机 `npm run cron` | 无 HTTP 端口 |

宿主机本地开发也使用同一个 PostgreSQL：

```bash
docker compose up -d postgres
npm run db:deploy   # schema 有更新时
npm run dev
```

若本机 5432 已被占用，在 `.env` 设置 `POSTGRES_PORT=5433`，并同步修改 `DATABASE_URL` 中的端口。

## Docker 快速部署（推荐）

适合内网服务器一键拉起 Web + 定时任务，数据与附件通过 Docker Volume 持久化。

### 1. 准备配置

```bash
cp .env.example .env
```

编辑 `.env`，至少填写：

- `AUTH_SECRET`
- `FEISHU_APP_ID` / `FEISHU_APP_SECRET`
- `NEXT_PUBLIC_APP_URL` — 后台任务默认生成的系统地址（如 `https://pnx.demonmaster.cn`）
- `APP_ALLOWED_ORIGINS` — 允许访问和登录跳转的完整 origin 列表

双入口访问时不要设置 `AUTH_URL` / `NEXTAUTH_URL`。飞书后台「重定向 URL」需要同时添加域名和内网 IP 对应的回调：

```
https://pnx.demonmaster.cn/api/auth/callback/feishu
http://10.4.150.222:3000/api/auth/callback/feishu
```

`DATABASE_URL` 无需修改，`docker-compose.yml` 会为容器内 app/cron 自动设置 PostgreSQL 连接串。

### 2. 启动

```bash
docker compose up -d --build
```

如果当前用户没有 Docker socket 权限，可在 `.env` 或当前 shell 设置 `SUDO_PASSWORD`，然后使用仓库提供的辅助脚本：

```bash
./scripts/docker-compose-sudo.sh up -d --build
```

`SUDO_PASSWORD` 只用于宿主机 `sudo docker compose ...`，不会传入 app/cron 容器。

- **app**：Next.js 应用，默认映射端口 `3000`（可通过 `.env` 设置 `APP_PORT=8080` 改宿主机端口）
- **postgres**：PostgreSQL 16 数据库
- **cron**：采购日报和通知 outbox 投递等后台任务，与 app 共用 PostgreSQL
- **feishu-approval-ws**：审批机器人长连接，接收采购审批卡片等回调；与 app 共用飞书凭据和 PostgreSQL

首次启动会自动执行 `npm run db:deploy` 应用 PostgreSQL migration。

### 3. 初始化管理员（首次）

先用飞书登录一次或同步通讯录，确认首位管理员已经建立统一账号，再在容器内执行：

```bash
docker compose exec app npm run db:seed -- --super-admin-open-id=<飞书 openId>
```

### 4. 常用命令

```bash
docker compose logs -f app      # 查看应用日志
docker compose logs -f cron     # 查看定时任务日志
docker compose down             # 停止
docker compose up -d --build    # 更新代码后重新构建
```

### 5. 数据备份与恢复演练

PostgreSQL 数据位于宿主机 `../management_system_data/postgres`，上传附件位于 Compose 卷 `app-uploads`。两者必须作为同一恢复点保存；数据库备份不能代替附件备份。维护窗口内先停止 Web、cron 和全部飞书长连接写入进程，再对仍在运行的 PostgreSQL 执行：

```bash
# 先选择仓库外、访问受限的备份目录，并停止全部写入进程
set -e
docker compose stop app cron feishu-approval-ws
mkdir -p /secure/backup/management-YYYYMMDD
docker compose exec -T postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > /secure/backup/management-YYYYMMDD/database.dump
docker compose run --rm --no-deps --entrypoint tar app -C /app/storage/uploads -czf - . > /secure/backup/management-YYYYMMDD/uploads.tar.gz
docker compose exec -T postgres pg_restore --list < /secure/backup/management-YYYYMMDD/database.dump > /dev/null
tar -tzf /secure/backup/management-YYYYMMDD/uploads.tar.gz > /dev/null
(cd /secure/backup/management-YYYYMMDD && sha256sum database.dump uploads.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
docker compose start app cron feishu-approval-ws
```

每次备份检查两个文件非空及校验和，并按业务确定的保留期存放在独立介质。定期在**新建的隔离 PostgreSQL 和独立上传目录**验证 `pg_restore`、附件解包、登录与附件鉴权；不要将演练恢复到生产或正常开发库。若备份期间任一命令失败，先保持写入暂停并重新制作完整恢复点，不把半套文件标为可恢复备份。

更完整的 Docker 说明见 [`docs/TECH.md`](docs/TECH.md#docker-部署)。

## 环境变量

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | PostgreSQL 连接串，如 `postgresql://postgres:<密码>@localhost:5432/management_system` |
| `SHADOW_DATABASE_URL` | Prisma migration diff 使用的 shadow 库，建议库名以 `_shadow` 结尾 |
| `PLAYWRIGHT_DATABASE_URL` | 可选的 `npm run test:e2e` 本机 PostgreSQL 凭据/authority 模板；显式配置时优先，否则 runner 只复用 `DATABASE_URL` 的本机 authority/凭据并忽略其路径。POSIX-only 官方 runner 每次生成随机 target/shadow 和独立 marker，先拥有独立 server 进程组并确认 3003 readiness，再启动另一独立 Playwright CLI 组；两组均证明静默后才按两个精确名称清理。marker 用于防止错误 run/cross-run 和仅凭公开 token 的删除，不是同 UID 或已拥有工作树写权限进程之间的认证边界；调用方不配置 Playwright shadow |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | Docker PostgreSQL 用，见 `.env.example` |
| `AUTH_SECRET` | Auth.js 密钥，可用 `openssl rand -hex 32` 生成 |
| `FEISHU_APP_ID` | 飞书 OAuth / 通讯录主应用 App ID，也是消息机器人的兼容默认值 |
| `FEISHU_APP_SECRET` | 飞书 OAuth / 通讯录主应用 App Secret |
| `FEISHU_NOTIFICATION_APP_ID` | 可选，通知机器人 App ID；普通私信通知、状态结果、提醒、反馈使用它发送 |
| `FEISHU_NOTIFICATION_APP_SECRET` | 可选，通知机器人 App Secret；未配置时回退 `FEISHU_APP_ID` / `FEISHU_APP_SECRET` |
| `FEISHU_APPROVAL_APP_ID` | 可选，审批机器人 App ID；只发送审批、验收、确认等待处理消息 |
| `FEISHU_APPROVAL_APP_SECRET` | 可选，审批机器人 App Secret；未配置时回退通知机器人 |
| `FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES` / `FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS` / `FEISHU_DIRECT_MESSAGE_ALLOWED_UNION_IDS` | 可选，飞书私信收件人临时 allowlist；用于测试或演练防误发，未配置时不限制；同时配置多个身份维度时必须全部匹配。Playwright 启动的应用服务默认只允许 `李棋轩` |
| `NOTIFICATION_DELIVERY_DISABLED` | 通知总禁发闸；本地、测试和 Docker 默认应为 `true`，生产确认配置与收件人范围后才可显式设为 `false` |
| `PROJECT_MANAGEMENT_NOTIFICATION_AGGREGATION_WINDOW_SECONDS` | 项目管理普通飞书私信聚合窗口，默认 `30` 秒，允许 `0-300`；设为 `0` 可恢复逐条投递 |
| `EMAIL_DELIVERY_ALLOWED_ADDRESSES` | 可选，SMTP 收件邮箱 allowlist，逗号/分号/换行分隔；测试和演练环境建议显式配置，未配置时不限制 |
| `CONFIRM_SEND_FEISHU` | 人工调试脚本真实发送的二次确认；不替代禁发闸或收件人 allowlist |
| `FEISHU_WEBHOOK_URL` | 采购通知群 Webhook（与 `FEISHU_PROCUREMENT_WEBHOOK_URL` 二选一，后者优先） |
| `FEISHU_PROCUREMENT_WEBHOOK_URL` | 采购专用群 Webhook |
| `FEISHU_WEBHOOK_SECRET` | 可选，Webhook 签名校验密钥 |
| `FEISHU_PROCUREMENT_WEBHOOK_SECRET` | 可选，采购 Webhook 签名（未配置时回退 `FEISHU_WEBHOOK_SECRET`） |
| `FEISHU_EVENT_ENCRYPT_KEY` | 可选，事件订阅加密密钥（飞书后台「事件与回调」） |
| `FEISHU_VERIFICATION_TOKEN` | 可选，事件订阅校验 Token |
| `FEISHU_WS_BOT_KIND` | 可选，长连接使用的机器人，`notification` 或 `approval`，默认 `notification` |
| `ENABLE_FEISHU_WS` | 可选，是否安装通知机器人长连接，默认 `false` |
| `ENABLE_FEISHU_APPROVAL_WS` | 可选，是否安装审批机器人长连接，默认 `true` |
| `APPLY_PM_IDENTITY_BACKFILL` | 项目管理 Account/Person 初始化确认开关；未设为 `true` 时 `npm run pm:identity-backfill` 只做 dry-run |
| `NEXT_PUBLIC_APP_URL` | 后台任务默认系统地址（cron 飞书卡片按钮跳转用） |
| `APP_ALLOWED_ORIGINS` | 允许登录跳转和飞书按钮生成的完整 origin 列表 |
| `LAN_HOST` | dev server 局域网访问 IP |
| `ALLOWED_DEV_ORIGINS` | Next dev 允许访问资源的额外 host 列表 |

## 飞书应用配置

1. 在[飞书开放平台](https://open.feishu.cn/)创建**企业自建应用**
2. 开启能力：**网页应用**（OAuth）+ **机器人**（群消息）
3. **安全设置** → **重定向 URL** 添加（须与下方完全一致，多一个斜杠也会 20029）：

   ```
   https://pnx.demonmaster.cn/api/auth/callback/feishu
   http://10.4.150.222:3000/api/auth/callback/feishu
   http://localhost:3000/api/auth/callback/feishu
   ```

   也可在登录页 `/login` 底部查看当前系统使用的地址。

4. 权限管理：开通 **`contact:user.base:readonly`**（获取用户基本信息，用于登录）
5. 配置两个消息机器人：
   - **通知机器人**：发送普通私信通知、状态结果、提醒、反馈等。
   - **审批机器人**：只发送需要处理的审批、验收、确认待办；未单独配置时自动回退通知机器人。
   - 若审批机器人是独立飞书应用，系统会用 `union_id` 发送审批私信；请确保用户登录过系统或执行过通讯录同步，否则审批私信会失败并等待 outbox 重试，不会降级到通知机器人。
6. 将采购群 Webhook 对应的机器人拉入采购通知群；群 Webhook 是独立的群通知入口，不参与 `notification/approval` 私信分流
7. 获取采购机器人的 Webhook，填入 `FEISHU_WEBHOOK_URL` 或 `FEISHU_PROCUREMENT_WEBHOOK_URL`
8. OAuth 登录和通讯录同步继续使用 `FEISHU_APP_ID`；消息发送优先使用 `FEISHU_NOTIFICATION_*`，审批待办优先使用 `FEISHU_APPROVAL_*`

### 事件订阅（长连接，推荐）

若飞书后台「事件与回调」要求配置 Request URL，**不要**填网站首页；本项目使用官方 SDK **长连接**接收事件，无需公网回调地址。

1. 确保 `.env` 已配置 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`，或已配置当前长连接机器人对应的消息应用凭证
2. 启动长连接进程（开发：`npm run feishu:ws`；Docker 部署由 `feishu-approval-ws` 服务启动审批长连接，systemd 部署由 `./service/install.sh` 默认安装并启动 `pnx-management-feishu-approval-ws.service`）。通知机器人长连接需设置 `ENABLE_FEISHU_WS=true` 后再安装 systemd 服务；手动运行审批长连接可用 `FEISHU_WS_BOT_KIND=approval npm run feishu:ws`。
3. 日志出现「长连接已建立」后，在飞书开放平台 **事件与回调** → 选择 **使用长连接接收事件/回调**
4. 订阅事件（如 `im.message.receive_v1`）；在 **回调配置** 启用 `card.action.trigger`（采购审批按钮依赖此回调）
5. 若后台启用了加密策略，将 `Encrypt Key` / `Verification Token` 填入 `FEISHU_EVENT_ENCRYPT_KEY`、`FEISHU_VERIFICATION_TOKEN`

本地调试审批卡片时，Web、`npm run cron` 和发送应用对应的长连接需要同时运行。独立审批应用使用 `FEISHU_WS_BOT_KIND=approval npm run feishu:ws`；默认的通知应用长连接无法接收另一个审批应用的回调。

在飞书开放平台为应用开通 **`cardkit:card:write`**（卡片写权限），否则私信里的审批回调按钮无法发送。

待确认卡片嵌入报销截图还需审批应用开通 **`im:resource`** 或 **`im:resource:upload`**（上传图片资源）。未开通时会改为卡片内「点击在系统中查看」链接。

审批机器人长连接由 `service/pnx-management-feishu-approval-ws.service` 管理，安装脚本默认安装并启动；通知机器人长连接由 `service/pnx-management-feishu-ws.service` 管理，需显式设置 `ENABLE_FEISHU_WS=true`。不需要审批回调时可设置 `ENABLE_FEISHU_APPROVAL_WS=false`。

采购审批卡片可用 `npm run feishu:card-preview -- <orderId>` 预览。该脚本默认 dry-run；真实发送必须额外设置 `CONFIRM_SEND_FEISHU=true`，且不能设置 `NOTIFICATION_DELIVERY_DISABLED=true`。

## 统一账号与角色配置

飞书 OAuth 是唯一登录方式。`Account + AccountIdentity` 是统一账号，`Person` 承载项目成员资料，`User` 继续承载采购报销资料和订单关系，并且必须通过唯一且非空的 `accountId` 关联统一账号。项目角色与报销角色独立，只有统一超级管理员跨两个业务域生效。飞书 `openId` 发生变化时，系统使用稳定的 `unionId` 找回原账号并原位更新报销用户，不会新建重复用户或丢失角色。

### 推荐：超级管理员可视化管理

1. 自己先用飞书登录一次或同步通讯录。
2. 执行 `npm run db:seed -- --super-admin-open-id=<飞书 openId>` 初始化首位统一超级管理员。
3. 登录后先访问 **`/admin/system` 系统同步**，点击 **「同步飞书通讯录」** 将企业全员录入系统（无需对方先登录）。同步按在职通讯录全量快照核对：缺席或被飞书标记为离职的成员会停用，重新出现在在职快照时恢复。
4. 访问 **`/admin/accounts` 账号与权限**：
   - 在「车组职责配置」中按车组直接添加或移除报销车组组长；报销员由采购人在订单中自行指定
   - 在「技术组职责配置」中按技术组直接添加或移除报销技术组组长和指导老师，并维护指导老师审批邮箱
   - 在「用户与角色」中搜索统一账号，分配超级管理员、项目管理员或采购审批相关角色；账号列表支持筛选、分页、就地移除角色和查看角色历史/安全审计
   - 当前成员列表、职责矩阵和账号选择器只展示在职人员；离职人员的历史账号、角色、订单和审计仍保留
5. 访问 **`/admin/time-markers` 关键时间点**，可新增、编辑、软删除全局时间点，也可直接在带日期网格的时间线上拖动日期；所有草稿通过「保存全部」一次原子生效。保存期间时间线会锁定，并发版本冲突会保留当前草稿供管理员对照最新集合，未保存时离开页面会二次确认。

项目系统角色不再提供车组/技术组组长。授予超级管理员以及撤销全局项目角色需要二次确认；服务端仍会阻止自撤销或移除最后一名可用全局管理员。

项目模块不再提供账号级启用/禁用开关。停用 `Person` 对应账号仍可读取既有订单、Task、投入和审计历史，但项目与采购的所有新写入都会由服务端拒绝；停用人员也不能被新增选择或成为新业务通知收件人。

用户也可通过飞书登录自动写入/更新 `User` 表；分配角色前需先完成通讯录同步或让对方登录一次。停用人员即使仍能登录读取历史，也不能创建 Project/Task 或执行其他项目与采购业务写入。

### 飞书通讯录权限（同步全员）

在应用 **权限管理** 中开通并由企业管理员授权（应用身份、全部成员）：

| 权限 | scope |
|------|--------|
| 获取用户基本信息 | `contact:user.base:readonly` |
| 获取部门基础信息 | `contact:department.base:readonly` |
| 获取通讯录部门组织架构信息 | `contact:department.organize:readonly` |

同步使用 `tenant_access_token` 调用通讯录 API，将 `open_id`、姓名、头像写入统一账号及 `User`。同步前会确认应用授权范围包含根部门并严格完成部门/人员分页；已有飞书账号不少于 10 个且单次拟停用超过 30% 时默认阻断，超级管理员必须先确认飞书授权范围完整，再在二次确认对话框继续，同步会写入确认审计。确认令牌绑定稳定的飞书身份快照和待停用账号集合，快照变化后必须重新确认；每次手动同步都会在真正写库前、持有同步与管理员集合锁后复核发起人仍是在职超级管理员；提交高比例停用确认时还会复核确认人，拉取期间被停用或撤权后必须重新发起。离职成员不会物理删除，以保留订单、Task、投入与审计历史；其 `Person` 会标记为 `INACTIVE`，不再参与写权限、角色权限、人员选择或通知收件人解析。普通登录不会自动恢复该状态，只有后续在职通讯录快照会恢复；若快照会停用最后一名有效全局管理员，同步同样会整批回滚。

### 角色说明

| 角色 | 范围 | 权限 |
|------|------|------|
| 统一超级管理员 | 全局 | 报销和项目最高权限；访问 `/admin/accounts` |
| 项目管理员 | 项目全局 | 与统一超级管理员相同的项目业务权限、审批权和项目审计；不能管理账号 |
| Task 负责人 | 单个 Task | 管理成员、Task 状态、计划、Revision、验收证据、结束申请和该 Task 全部投入；可有多名 |
| Task 参与人 | 单个 Task | 编辑 Task 与计划、提交 Revision/验收证据/结束申请，并管理自己的关联投入 |
| TEAM_ADMIN | 指定车组 | 提供验收清单签名，不参与采购审批 |
| TECH_GROUP_ADMIN | 指定技术组 | 系统内所有在职组长参与每笔采购审批；所属组已通过的组长提供验收清单签名 |
| TEACHER | 指定技术组 | 审批本技术组订单的采购申请 |
| 采购人指定的报销员 | 单个订单 | 查看报销附件、上传报销截图或退回凭证；可与采购人为同一人 |

所有已登录统一账号都可查看全部未删除 Project、Task、计划、成员、验收、审计和完整 投入记录；只有 `Person.status=ACTIVE` 的在职账号可提交 Project 立项和创建任意合法车组/技术组的 Task。Project 是 Task 上方的文件夹与立项对象，不包含 Stage；只有统一超级管理员或项目管理员能审批立项。Project Owner 可修改、结束和删除 Project，但不会继承任何 Task 写权限。

Revision 是固定在首次成功发起时间的计划变化标记，时间由服务端自动记录且不可修改，不形成阶段，也不能关联 投入记录。创建 Revision 时固定沿用 Current Plan 的 Start，自动保留全部已完成 Milestone 和已生效 Revision，并用调用方提供的后续 Milestone 与 Terminal 重建未完成部分。创建即进入 `PENDING_APPROVAL`，不再存在草稿或单独提交动作；等待审批时，Task 详情会在 Current Plan 下自动加入只读的“Revision 修改后”候选 Plan，供提交人和审批人直接比较。驳回或取消后候选行消失；批准后该候选成为新的 Current Plan。若候选关联或基线异常，页面只展示修改前计划并禁用批准，但仍允许驳回或由有权限的人取消。该能力复用现有计划版本数据，不需要新增数据库字段。驳回后可修改并直接重新送审，取消后释放该 Task 的唯一候选名额，批准后才进入 Current Plan 和正式时间轴。

同一 Task 同时最多只能有一条待审批：未撤出的 `PENDING` Milestone Review、`PENDING_APPROVAL` Revision 与 `PENDING` Termination Review 互斥。Milestone 或 Terminal 提交后，在审批通过、驳回、要求修订或撤出前不能用新的请求键重复提交；相同请求键按原结果幂等重放，重新提交必须使用新请求键。任一待审批存在时，新的 Milestone、Revision 或 Terminal 申请都会被阻止；审批离开待处理状态后释放名额。Terminal 由 OWNER、PARTICIPANT 或全局管理员提交结束结果、原因和总结，只有统一超级管理员或项目管理员批准后才真正结束 Task。

新提交或重新送审的里程碑验收、计划修订和任务结束申请支持直接在飞书机器人卡片审批。卡片展示提交人和审批上下文；驳回、要求修订时必须填写意见。点击后先提示“已受理”，后台完成审批后卡片更新为只读结果；在网页处理也会同步关闭本轮所有审批人的卡片。权限与系统内审批一致，旧轮次和重复回调不能重复执行。项目立项及历史链接卡片仍在系统中审批，不批量补发历史卡片。

部署时通过 `npm run db:deploy` 应用 `20261030120000_project_approval_cards` 和 `20261031020000_notification_delivery_priority` 迁移，并更新应用、cron 和飞书长连接 worker。cron 每秒分别处理持久化审批指令和审批卡片更新；卡片更新独立于普通通知调度，每个 worker 最多并发 4 条，优先处理操作者的结果卡片。普通通知仍每 5 秒调度；发送卡片的飞书应用须启用 `card.action.trigger` 回调并运行对应长连接。使用独立审批应用时，账号必须已有正确的 `union_id` 关联；启用审批应用不可用时回退通知机器人的场景，还须运行通知机器人长连接。无需新增环境变量，沿用禁发开关和收件人 allowlist。

存在 Task 数据时，系统要求至少保留一名具有 default tenant 有效飞书 openId 的全局管理员；账号后台会拒绝撤销最后一名可用审批人的角色，数据库永久门禁也会拦截绕过应用层的账号删除、角色和身份写入。空库创建首个 Task 时同样检查该不变量。提交 Milestone 验收、Terminal 结束申请或创建/重新送审 Revision 时会在同一事务中再次校验，失败时整事务回滚，不会留下无人处理或无法通知的待审批记录。

项目 `GROUP_LEADER` 已退役；旧角色行会在部署时归档为只读领域审计并从运行时表删除，账号记录仍可查看。活跃旧系统角色或旧 Task 成员角色会阻断迁移，必须先显式撤销或结束，不能静默映射权限。采购报销的 `TEAM_ADMIN`、`TECH_GROUP_ADMIN` 等独立角色、组长称谓和审批流程不受影响。Work Segment 不再保存独立工作职责、Task Node 或完成比例；投入只可关联 Task，历史非空完成比例同样归档到领域审计。

### 导航栏没有「权限管理」？

常见原因：

1. **首位超管未初始化**：执行 `npm run db:seed -- --super-admin-open-id=<飞书 openId>`。
2. **账号尚未建立**：先让该用户登录或执行通讯录同步。
3. **旧数据未通过迁移预检**：升级前先运行 `npm run accounts:preflight`，处理报告中的身份、重复角色或范围冲突。

统一账号历史升级仍按 `npm run accounts:preflight` → `npm run db:deploy` → `npm run accounts:validate` 执行。Task 全员可见改造部署前还必须先运行只读 `npm run pm:task-access-preflight`；若报告零负责人 Task 或孤立的 Task 关联投入，迁移会阻断，必须先人工修复，不能猜测负责人。受控 `npm run db:deploy` 会把不可逆 Task migration 与 Prisma history 记录放入同一 PostgreSQL 事务；不得绕过它直接运行 `prisma migrate deploy`。迁移链还会在不可逆 Task DDL 之前按固定顺序锁定相关表、复检具有有效飞书身份的全局管理员，并安装覆盖账号删除、全局角色、飞书身份和首条 Task 创建的永久串行延迟约束，避免遗漏人工预检、部署中断或旧实例并发写入时留下半升级 schema。该自动门禁不替代发布前报告核对。

`20260814120000_retire_project_management_legacy_history` 是向前迁移：部署前需确认没有仍有效的旧项目系统角色或旧 Task 成员角色。迁移会把已撤销/结束角色及非空投入完成比例写入 append-only `DomainAuditEvent`，随后收窄角色枚举并删除 `WorkSegment.completionPercent`；整个过程不得创建或修改站内通知、outbox 或收件人记录。

### 物资管理流程

进入 `/materials` 查看物资台账。桌面端使用左侧栏，移动端使用导航抽屉；台账会直接显示每件物资的名称、价格、技术组、使用状态、当前使用人和领用时间。在职统一账号可通过“登记物资”录入名称、价格和所属技术组，系统随即为该物资生成长期唯一且不可修改的二维码，可在详情页下载并粘贴到实物上；停用账号只能查看历史台账。

登记物资支持输入名称与数量（单次 1–100 件，默认 1 件）。数量为 1 时保留原名；例如名称“示波器”、数量 3，会创建“示波器-1”“示波器-2”“示波器-3”三件独立物资，共用所填的单件价格与所属技术组，各自具有独立二维码、使用状态和审计记录。批量登记在同一事务中完成，重复提交同一请求不会重复创建；成功后返回物资台账，单件登记仍进入详情页。不同批次允许同名，不自动接续编号。

登记时可启用“配套物品”，分别填写第二种物品的名称、单价和技术组，两种物品共用数量并按相同序号组成一套。例如“无线麦克”和“接收器”各 3 件，会形成“无线麦克-1 + 接收器-1”等 3 套。扫描任一件都会原子领用或归还整套；任一件已被占用时整套不可领用。归还时拍摄一张包含整套物资的照片，系统为两件物品分别保留归还记录。配套关系不可修改，删除任一件会同时删除整套。

物资详情页支持“删除物资”：仅在职登记人或全局超级管理员可操作，使用中的物资必须先归还；配套物资会整套删除。二次确认后软删除，物资从台账和数量统计中移除，原二维码不可再领用；原详情地址保留只读信息、领用历史和审计，不提供恢复入口。删除不会清除物资、领用记录或现存归还照片，也不会发送通知。

扫码会打开物资确认页，不会在 GET 请求、相机预览或聊天软件链接预取时直接改变状态：

1. 物资可用时，当前登录用户确认后领用。
2. 该用户必须再次扫描同一二维码，现场拍摄物资当前状态并确认后归还；照片最大 8MB，支持 PNG、JPG、WebP、HEIC 和 AVIF。
3. 物资已由其他用户领用时显示当前使用人并拒绝操作，只有领用人可以归还。

归还照片只保留到下一位用户成功领用该物资：领用事务会先解除上一张照片与历史记录的关联并登记清理任务，随后删除文件释放空间；即时删除失败时由后台任务重试。领用/归还时间和领域审计永久保留。并发扫码由服务端行锁和数据库唯一约束串行化，重复提交使用同一请求标识幂等返回，不会把一次领用误执行成紧接着归还。

物资详情页支持 NIIMBOT D110 与 D110_M USB 直连打印；物资台账还可勾选当前筛选结果中的多件物资，全选或清空后连接一次打印机，并按台账顺序逐张打印标签。打印由打开页面的桌面版 Chrome/Edge 通过 Web Serial 直接访问该电脑连接的打印机，不经过服务器或本地打印服务；首次打印需在浏览器设备选择窗口中授权串口。局域网客户端必须通过 HTTPS 访问系统（`localhost` 仅适用于服务运行电脑），否则浏览器不会开放 Web Serial。标签使用 240×96 像素画布，包含物资二维码、名称、技术组和价格；连接后会校验设备型号，并根据 D110、D110_M 或 D110_M V4 自动选择相应打印协议。

### 完整审批与报销流程

进入 `/procurement` 会直接打开采购看板。通过统一左侧栏在「采购看板、待办与最近、新建申请、订单列表」之间切换；订单详情和编辑页归属“订单列表”。采购各面板顶部统一使用与项目管理一致的上下文命令栏，不显示返回按钮，状态和业务操作集中在命令栏右侧。独立“工坊加工费”录入入口已下线，旧 `/procurement/workshop-fee` 返回 404；普通采购申请仍可选择“加工费”种类，每条加工费明细可一次或分批上传最多 9 张参考图片，既有工坊加工费历史订单仍保留并可按原权限查看。停用账号仍可从“订单列表”读取自己的历史订单，但侧栏不显示新建申请，直达写入页面会进入只读或无权访问状态。

采购明细 Excel 导入最多 200 行，追加后总行数也不能超过 200；订单提交和 Word 验收清单使用同一上限。

预算池 Excel 只需填写项目、兵种组、预算和周期（仍兼容旧“车组”表头），不再填写技术方向。预算、已用金额与阈值告警均按兵种组汇总；同组项目会列在该兵种组后，不拆成多栏。

**审批：**

1. **申请人** → `/procurement/new` 提交
2. **所属技术组组长及管理审批人** → 提交时固定本轮审批名单；所属技术组任一组长点击「技术组组长通过」，管理审批人（队长、项目管理或运营经理）任一人点击「管理通过」，两类审批均通过后交由所属技术组指导老师审批。列表与详情中的绿色通过按钮按当前账号本轮审批类别显示，审批结果提示说明是否仍需等待另一类审批人
3. **指导老师** → 「指导老师通过」，采购申请结束并通知申请人
4. **申请人** → 在同一订单点击「发起报销」，手动选择在职报销员（可以选择自己），然后上传发票及实物照片（每行可选多张，多行可共用一组）；系统生成 Word 验收清单。申请人和验收清单对应的车组、技术组组长需事先在「个人设置」上传电子签名图片
5. **报销员** → 上传报销截图（状态「待报销员处理」）
6. **采购人** → 款项全部实际到账后点击「确认收款」（状态「待采购人确认收款」）→ 完成。未到账时保持待确认；仅采购人本人可以确认，即使报销员为本人也需单独确认收款。系统记录收款确认时间与审计，重复提交不会重复完成。超级管理员可填写原因手动关闭待发起或进行中的报销。

报销员仅由采购人指定，无需管理员授予角色；系统不默认选择人员。上传报销截图前，采购人可在详情或订单列表更换报销员；更换后待办、附件权限和后续通知转交新报销员。历史未指定订单由采购人补选，不按旧车组角色自动分配；已完成或关闭的订单不改写历史。

**撤回并编辑**：首次提交报销凭证前，在职采购人可在订单列表或详情页撤回处于采购联合审核、老师审核、采购已通过待发起报销、待首次上传凭证的订单。确认后直接进入草稿编辑页，原单号、明细和参考图保留。重提需重新审批，再次发起报销时重新选择报销员。已提交凭证的订单（含报销员退回重传）不能整单撤回。

采购通过后满一个自然月仍未发起报销，系统从每日 09:00 的任务开始每天提醒申请人；发起、撤回或关闭后停止提醒。订单列表可按每个状态筛选。

**状态一览：**

```
草稿 → 采购联合审核（技术组组长及管理审批） → 老师审核 → 采购已通过·待发起报销 → 待申请人上传凭证 → 待报销员处理 → 待采购人确认收款 → 已完成
```

---

## 飞书通知

### 群 Webhook（可选）

在 `.env` 填写 `FEISHU_WEBHOOK_URL` 后，状态变更和采购日报会向**群**推送卡片。未配置则跳过群通知。群 Webhook 独立于私信机器人，不受 `botKind` 控制。

### 审批人私信（已实现）

开通权限 **`im:message:send_as_bot`** 后，系统会在状态变更时按 `UserRole.accountId` 找到对应账号的**当前飞书身份**并私发卡片；`UserRole.openId` 只作为历史兼容快照，不参与授权或收件人解析。发送机器人按消息性质区分：

- **审批机器人**：只发待审批、待验收、待确认等需要处理的消息。
- **通知机器人**：发审批结果、普通状态变更、提醒、反馈等其他私信消息。
- 未配置审批机器人时，审批消息自动回退通知机器人。

采购状态事件和反馈先写入 notification outbox，由各自的 channel adapter 校验 payload、计算并去重收件人、构造消息，再交给统一飞书私信传输层。采购催办等保留的直接发送入口也必须使用同一传输层。传输层统一执行机器人选择、`open_id`/`union_id` 解析、禁发开关、allowlist、CardKit 创建与错误脱敏。群 Webhook 仍是独立出口，不混入私信接口。完整规则见 [`docs/NOTIFICATIONS.md`](docs/NOTIFICATIONS.md)。

| 订单状态 | 私信通知 |
|----------|----------|
| 采购联合审核 | 本轮尚未完成审批类别中的有效技术组组长及管理审批人 |
| 老师审核 | TEACHER |
| 采购已通过·待发起报销 / 报销已关闭 | 采购申请人 |
| 待申请人上传凭证 / 待采购人确认收款 | 采购发起人 |
| 待报销员处理 | 采购人在该订单指定的报销员 |

前提：

1. 审批人已在 `UserRole` 表中配置正确的 `open_id`
2. 审批人至少登录过本系统一次，或已通过通讯录同步写入 `User.unionId`
3. `.env` 中通知机器人和审批机器人凭证有效；未单独配置时至少 `FEISHU_APP_ID` / `FEISHU_APP_SECRET` 有效

群 Webhook 与私信**独立**：只配 App 凭证也可发私信；Webhook 仅影响群消息。

### 采购明细与支出统计

采购申请和报销凭证明细按单价、数量、行总价排列，最近手动修改的两项自动计算第三项。行总价保留两位小数。数量须为正整数，无法整除时需调整输入，零单价不能用于反推数量。

关闭报销须选择是否计入已完成支出。计入时金额纳入总支出、已完成支出和明细汇总。不计入时排除这些统计及预算已使用金额。订单均保持报销已关闭，保留审批、附件、关闭原因和统计选择审计，不等同于采购人确认到账。历史关闭订单默认不计入支出。

采购看板暂时关闭预算池使用率和处理拖延排行，预算配置与预警保持原行为。总支出与已完成支出分别常驻显示。图表默认展示全部已提交订单，可切换至仅已完成。车组支出占比显示当前统计口径的总花费、各车组金额和占比。

采购看板的在途状态分布同时显示各状态订单数和金额，圆环及百分比按订单数计算，不包含草稿、驳回、已完成和报销已关闭订单。

车组选项中的“英雄”“工程”合并为“重装”，历史“英雄”“工程”订单与任务随数据库迁移归入重装；原两组采购管理员和报销员共同管理重装，原授权保留为历史记录。预算项目保留原组名后缀，金额和预警历史保留。

## 功能测试流程

1. **登录**：访问 `/login`，飞书授权后进入 `/procurement/dashboard`
2. **申请**：`/procurement/new` 填写车组、技术组，添加明细，点击「提交申请」
3. **通知**：提交后通知群应收到飞书交互卡片（需配置 Webhook）
4. **技术组组长及管理审批**：分别以本轮技术组组长和管理审批人身份核对「技术组组长通过」「管理通过」按钮及个人审批记录，两类审批均通过后进入老师审核；撤回并重提会生成新一轮名单
5. **老师审批**：订单所属技术组的 TEACHER 点击「指导老师通过」，核对采购申请人收到结果通知
6. **申请人发起报销并上传**：在原订单点击「发起报销」，选择报销员（可以选择自己），再上传多张发票（每张 ≤20MB）和实物照片（每行可选多张，多行可共用一组，自动生成验收清单 Word）
7. **报销员**：在详情页或弹窗中查看发票与清单后，上传报销截图
8. **采购人确认**：点击「确认收款」
9. **定时汇总与催办**：`npm run cron`（每天 09:00 分别执行采购日报、停留催办和采购通过满一个月未发起报销的每日催办）

## 上传文件与附件

### 存储位置

上传文件保存在私有目录下，浏览器仍使用 `/uploads/...` 兼容链接，实际读取由鉴权 route 校验权限后返回：

```
storage/uploads/<订单ID>/<文件名>
```

新上传的采购订单文件按类型和订单号命名，例如 `list-PO-20261012-0001-001.docx`。参考图、实物照片、发票和报销截图分别使用 `item-ref`、`item-photo`、`invoice`、`screenshot` 前缀；同一订单同一类型的末尾编号递增。旧附件保留原路径，仍按原权限访问。订单 ID 目录只用于隔离存储，不能凭文件名或路径绕过附件鉴权。

例如：`storage/uploads/a1b2c3.../invoice-1-1712345678-abc.pdf`

- 通过浏览器访问：`http://localhost:3000/uploads/<订单ID>/<文件名>`
- 服务器上直接查看：进入项目根目录，打开 `storage/uploads/` 文件夹
- 生产环境备份时请一并备份 `storage/uploads/` 与 PostgreSQL 数据库

### 限制

| 项目 | 限制 |
|------|------|
| 单文件大小 | 20MB |
| 发票数量 | 最多 20 张（可多选） |
| 实物照片 | 每行或共用组支持一次选择 1～9 张（单张 ≤20MB，支持 PNG/JPG 等图片格式），选择新文件会替换当前整组照片；点击“选择对应行号”勾选多行，或输入 `2-10,15` 批量选择，共用行仍可单独使用照片；清单中每张照片只展示一次，图片下方标注全部对应行号 |
| 验收清单 | 系统按学校模板自动生成 `.docx`，无需手填 |
| 报销截图 | 1 份 |
| 反馈图片 | 单张 20MB，单次合计 50MB |

报销凭证、实物照片和报销截图在选择文件后通过 `/api/uploads/staging` 单文件上传，页面显示单文件和总进度；点击提交时只提交临时文件引用，订单状态仍在服务端最终事务中推进。临时上传保留 24 小时，取消或提交成功后立即清理，定时任务负责兜底清理。

反馈图片和未迁移的其他上传仍受 Server Actions 总上传上限 100MB（`next.config.ts`）约束。

### 谁能查看附件

订单详情页「**流程附件**」按步骤展示：

| 步骤 | 内容 | 可查看 |
|------|------|--------|
| 采购人上传 | 发票、自动生成的验收清单 | 采购人、该订单指定的报销员、超级管理员 |
| 报销员上传 | 报销截图 | 同上 |

报销员在「上传截图」弹窗内也会显示发票与清单链接。飞书私信会提示前往详情页查看附件。

在「待申请人上传凭证」（含退回重传）或「待报销员处理」阶段，在职采购申请人可在「修改凭证」弹窗中逐张标记删除已上传发票，保存前可撤销，关闭弹窗不生效。保存时统一删除并追加新发票，最终须保留 1～20 张；可用新发票替换最后一张旧发票。报销员上传截图、进入「待采购人确认收款」后不能删除发票，仍可按原流程补充上传。已保存的删除没有恢复入口，旧下载链接不再提供文件。

公网部署时应在反向代理中对 `/api/uploads/staging` 关闭请求体缓冲，并将读写超时设置为不低于 15 分钟；示例见 `service/reverse-proxy.conf.example`。修改 `next.config.ts` 中 `serverActions.bodySizeLimit` 只影响仍使用 Server Actions 传输文件的旧入口（需重启 dev server）。

## 局域网调试

本机 IP 变化时可在 `.env` 设置 `LAN_HOST=你的IP`，或 `ALLOWED_DEV_ORIGINS=ip1,ip2` 追加多个主机。

### 1. 启动

```bash
npm run dev
```

默认监听 `0.0.0.0:3000`，局域网内其他设备可访问 `http://<本机IP>:3000`（如 `http://10.4.150.222:3000`）。

仅本机调试可用 `npm run dev:local`（只绑定 localhost）。

### 2. 修改 `.env`

从手机或其他电脑访问时，保留 `AUTH_URL` / `NEXTAUTH_URL` 未设置，并配置允许的入口：

```env
NEXT_PUBLIC_APP_URL="https://pnx.demonmaster.cn"
LAN_HOST=10.4.150.222
ALLOWED_DEV_ORIGINS=pnx.demonmaster.cn,10.4.150.222,localhost,127.0.0.1,management.hkustgzpnx.com
APP_ALLOWED_ORIGINS="https://pnx.demonmaster.cn,http://10.4.150.222:3000,http://localhost:3000,http://127.0.0.1:3000,https://management.hkustgzpnx.com"
```

### 3. 飞书后台

在应用「安全设置 → 重定向 URL」中**追加**：

```
https://pnx.demonmaster.cn/api/auth/callback/feishu
http://10.4.150.222:3000/api/auth/callback/feishu
http://localhost:3000/api/auth/callback/feishu
https://management.hkustgzpnx.com/api/auth/callback/feishu
```

### 4. 重启 dev server

修改 `next.config.ts` 或 `.env` 后需重启 `npm run dev`。

### 5. Nginx Proxy Manager 反代域名

如果通过 Nginx Proxy Manager 将 `https://pnx.demonmaster.cn` 反代到本服务，`Details` 页建议：

- `Scheme`: `http`
- `Forward Hostname / IP`: 实际能访问到 Next 服务的上游地址
- `Forward Port`: 实际上游端口，例如直连本机服务用 `3000`；经 frp 时用 frp 暴露业务的 `remotePort`
- 打开 `Websockets Support`
- 打开 `Block Common Exploits` 可保留
- `Custom Nginx Configuration` 默认留空

Nginx Proxy Manager 打开 `Websockets Support` 后会自动写入 Upgrade 相关代理配置，通常不需要在 `Custom Nginx Configuration` 里重复设置 `proxy_set_header Upgrade` / `Connection`。如果你不是用 Nginx Proxy Manager，而是手写 Nginx/OpenResty 配置，才需要类似下面的 location 配置：

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;

    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";

    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Real-IP $remote_addr;

    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

保存后可以验证 WebSocket 是否被正确透传：

```bash
curl -i --http1.1 \
  -H 'Connection: Upgrade' \
  -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  -H 'Sec-WebSocket-Version: 13' \
  'https://pnx.demonmaster.cn/_next/webpack-hmr?id=manual-test'
```

期望看到 `HTTP/1.1 101 Switching Protocols`。如果返回 `404 Not Found`，说明域名反代没有透传 WebSocket，`next dev` 下客户端组件可能无法正常接管页面，表现为搜索框、下拉框、按钮等交互异常。长期使用域名访问时更推荐生产模式：`npm run build` 后用 `next start -H 0.0.0.0` 运行。

---

## 生产部署

### Docker（推荐）

见上文 [Docker 快速部署](#docker-快速部署推荐)，适合内网服务器一键运行。

### 能否用 GitHub Pages？

**不能。** GitHub Pages 只托管静态 HTML/JS，本项目需要：

- Node.js 运行时（Server Actions、API Routes）
- PostgreSQL 数据库持久化
- 服务端飞书 OAuth 与文件上传
- 独立 cron 进程

因此必须部署到**能跑 Node 的服务器**或 PaaS，不能直接用 `github.io`。

### 可选方案

| 方案 | 适用场景 | 说明 |
|------|----------|------|
| **学校/实验室内网服务器** | 长期、仅校内使用 | `npm run build && npm start`，PM2 保活 + cron；飞书回调填内网域名或 IP |
| **Vercel / Railway / Fly.io** | 需要公网访问 | 使用托管 PostgreSQL；cron 用平台定时任务或单独 worker |
| **内网穿透（ngrok / frp / Tailscale）** | 临时给外网或手机测 | 获得公网 URL 后写入飞书重定向与 `APP_ALLOWED_ORIGINS` |
| **自有 VPS** | 完全自控 | 同内网服务器，可绑域名 + HTTPS（飞书生产环境建议 HTTPS） |

### 本机构建运行

构建时自动生成前端发布号，并随 Next.js 构建目录的 `required-server-files.json` 保存；生产启动复用同一发布号。需要指定版本时，在构建命令传入 `NEXT_PUBLIC_FRONTEND_VERSION=YYYY.MM.DD.N`，启动时省略该覆盖值，或传完全相同的值。版本错配、构建元数据损坏或缺失会拒绝启动，避免页面与脚本出现不同 `deploymentId`。完整构建目录须随发布保留；回滚可重新构建新发布号，或使用完整旧制品。无需修改 `lib/frontend-version.ts`；页面底部可查看版本和手动检查更新。

性能验收环境使用 `npm run build` 与 `npm start`。可选的独立 staging 服务及入口 HTTP/2、gzip/Brotli 配置见 [service/README.md](service/README.md)；日常源码开发仍可用 `npm run dev`，其资源体积不宜与生产构建直接比较。

页面加载、重新聚焦／恢复可见及可见期间每分钟检查一次版本。发现新版本且当前没有操作时，客户端请求清理本站资源缓存后整页刷新，保留路径、筛选参数和锚点；有输入、按钮操作或弹窗时先提示保存，再由用户确认刷新。不会清 Cookie、Local Storage 或草稿，异常响应／断网不触发刷新，并有重复刷新保护。浏览器清缓存指令取决于安全上下文及浏览器支持，不能等同于清空浏览器全部缓存；不支持时仍依靠版本化资源地址和带版本标记的整页导航更新。首次接入此机制前已打开的旧页面需要手动刷新一次。

```bash
npm run build
npm start
```

生产环境 `.env` 示例：

```env
NEXT_PUBLIC_APP_URL="https://your-domain.example.com"
APP_ALLOWED_ORIGINS="https://your-domain.example.com,http://10.4.150.222:3000"
```

飞书重定向 URL：

```
https://your-domain.example.com/api/auth/callback/feishu
```

主应用与 cron 为**独立进程**，cron 不应在 Serverless 环境内运行：

```bash
pm2 start npm --name procurement-cron -- run cron
```

---

## 项目管理重构状态

### 界面第一阶段：导航与展示规范

项目管理导航按“工作空间 / 团队排期 / 消息中心”分组：工作空间包含工作台、项目、任务、待办与审批；团队排期包含资源计划、人员时间线；消息中心保留通知及未读数量。人员时间线为单人视图，与资源计划统一按投入权限开放新增、编辑和软删除；分组不增加角色或扩大权限，原 `/progress` 路由和通知链接继续有效。

页面顶部统一显示中文入口、面包屑、标题和操作区域。超长页面标题默认最多两行，可通过“展开完整标题”查看和收起；这只约束顶部标题，不改变详情正文和业务记录。项目、任务、计划修订、里程碑等操作与表单使用中文展示名称，保存的业务名称、枚举和历史记录不批量改写。

通知列表仍位于 `/progress/notifications`，低频偏好设置移至同一路由的 `?view=settings` 视图。通过页面内“通知列表 / 通知设置”链接切换时保留通知类型、未读筛选及分页位置；刷新和浏览器返回可恢复视图。设置界面继续说明强制事件不受普通关闭偏好影响，停用人员只能查看设置。第一阶段仅统一导航；当前桌面布局见下一节，审批状态机与画布业务语义不变。

完整重构范围和后续分期见[项目管理 UI 重构计划](docs/plans/2026-09-08-project-management-ui-refactor-plan.md)。

### 当前业务与详情结构

项目与任务列表的负责人列统一使用叠放圆形头像，只显示未移除的负责人（OWNER），不以参与人补位。展示前两位头像，超过两位以 `+N` 表示；无头像或加载失败时显示姓名首字，无负责人时显示 `—`。悬浮或键盘聚焦可查看完整负责人姓名，停用人员在提示中标注“已停用”；同名人员仍按不同人员保留。

进度模块统一展示当前节点的到期提示：红色“已逾期”、黄色“即将到期”（未来 72 小时内，包含边界）、绿色“距到期超过 3 天”（超过 72 小时）。按截止时刻判断，时间使用上海时区展示；仅进行中任务的当前生效计划参与提示，优先当前里程碑，没有当前里程碑时使用当前结束节点。草稿、终态、后续未激活节点、历史和待审批候选计划不预警；当前节点等待验收时仍显示到期情况，不代表当前查看者拥有审批权限。

工作台不常驻展示到期图例，鼠标悬浮“参与任务”标题旁的“到期规则”自动展示说明，移出入口和说明区域后收起；手机可点击切换，键盘聚焦后可按 Enter 切换、Escape 收起。任务行保留彩色状态和截止时间，画布图例保持不变。

提示覆盖工作台、任务列表与详情、项目任务概览、个人日程、人员时间线、资源计划、相关待办和任务选择器。页面可见时每分钟更新，恢复可见或重新聚焦时立即更新，不为颜色变化轮询数据库。工作台对全部参与任务按“逾期、临期、距到期超过 3 天、无有效到期目标”排序后完整展示，同类按截止时间、名称和 ID 排序；其他列表分页、待办优先级和通知规则保持不变。画布的到期文字和底色独立于节点图标、完成状态及修订计划配色。

工作台 `/progress` 按“工作指标 → 完整个人时间线 → 我的待办与参与任务双栏 → 折叠通知”排列，窄屏改为纵向排列；顶部指标在宽屏四列、中屏两列、手机单列，存在紧急待办时突出提醒。“我的待办”汇总任务推进与审批事项；参与任务表完整展示当前筛选范围内的名称、状态、当前节点和截止时间、计划版本，保留风险排序及颜色警示，切换“显示全部／只看进行中”与时间线同步并保留视口。表格仅在自身容器内横向滚动。工作台仅保留一个扁平页面，不再提供“我的工作／个人日程／管理概览”子视图导航；旧 `view=schedule`、`view=management` 链接统一回到工作台，保留有效的任务筛选、视口和投入定位参数。项目与任务列表提供单一搜索、范围、状态工具栏（任务另有优先级）和重置入口，原默认“我参与 + 进行中”不变；任务列表保留长内容展开，项目列表通过悬浮或聚焦提示查看完整名称与简介。

项目列表 `/progress/projects` 每行一个 Project，桌面依次展示项目、任务概览、汇总、项目状态、负责人、更新时间和打开入口，不嵌入 Node/Timeline。任务概览只显示草稿和进行中的 Task，按当前节点期限紧急优先排序，最多两行；超出部分以 `+N 个任务` 打开可滚动弹层，查看全部草稿和进行中任务并进入 Task 详情。Chip 保留真实状态，期限红／橙／绿沿用当前节点规则，无有效期限为中性色；长名称支持鼠标和键盘提示。项目整体完成进度为“已完成 / 所有未删除且非取消任务”，失败、超时、归档仍计入分母并单独统计；期限预警与进行中计数重叠，不相加。无草稿或进行中任务时仍显示整体完成进度。项目自身状态、负责人和更新时间与 Task 信息分开；项目顺序仍按更新时间（搜索时按相关性），筛选与游标分页不变。

旧 Project/Stage 工作流已清理；当前重新提供轻量 Project 文件夹和立项流程，不恢复 Stage、周报或旧审批角色。`/progress/projects` 提供默认“只看我参与 + 进行中”的列表、创建、详情、编辑、审批、驳回重提、结束和软删除。Project 顶部显示详情标题和说明，概览卡片展示头像、项目名称、完整描述、负责人、参与人员与任务完成进度；Task 概览卡片展示任务名称、完整描述与八项计划及成员信息。资料默认展开，操作保留在卡片右上角，当前节点到期警示与原有权限规则不变。Project 与 Task 工作台均采用同页布局：上方完整时间线与人员投入，下方桌面三栏（左侧风险与讨论、中间主体操作、右侧近期动态）；窄屏依次展示时间线、主体操作、风险讨论和近期动态。Task 默认选中当前节点，节点导航与审批详情同页联动；Project 的任务列表与时间线同页联动。旧 `section` 链接仍可打开完整工作台，不再控制分区显隐；保留 `focus`、`center`、缩放参数、风险与节点详情锚点以及刷新、前后退定位。当前节点到期警示继续在任务摘要、节点详情/导航、Project 任务列表及对应时间线节点显示：已逾期为红色，距截止不超过 72 小时为琥珀色，超过 72 小时为绿色，并配文字与图标；非进行中任务或无有效截止时间不显示警示。Project 主体详情把 Task 按七种状态分组，各组可独立折叠并可整组或逐条选择计划轨道；默认只展开并显示进行中 Task，折叠不改变已经选择的轨道，选择只存在于当前页面且不影响人员投入。Task 主体包含待处理 Revision、选中节点详情及风险录入，Project 主体包含任务列表及风险录入；审批门禁及全局反馈在时间线上方持续可见。等待审批的 Revision 会自动在 Current Plan 后加入只读、琥珀色的修改后候选 Plan；其后才是用户勾选的历史 Plan 与人员投入。Task 节点导航中的每条已生效 Revision 可独立勾选“显示修订前计划”，按需加入对应基础 Plan 的只读历史行；可同时比较多条，取消勾选只隐藏该行。对比内容跨越三年展示上限时，可用“最早内容 / 最新内容”在本地切换展示窗口，不会为对比端点请求人员投入。右侧近期动态继续把 `DomainAuditEvent` 格式化为可筛选的中文活动记录。Project 风险明确分为自身风险和当前所属 Task 风险；Project 评论不混入 Task 评论。立项申请与完整审计历史继续持久化；详情不恢复历史卡片，只在立项审批中展示当前轮的提交人、提交时间和申请加入的 Task。一个 Task 最多属于一个 ACTIVE Project；Task 加入时会把有效 Task 成员补为 Project Participant，但 Project 身份不授予 Task 权限。

风险只绑定一个 Project 或 Task，同一对象允许多条未解决风险。只有 ACTIVE 对象可提出风险，成员或全局管理员可以解决 ACTIVE/终态对象的遗留风险；所有已登录用户都可在未删除对象发表评论，只有两类全局管理员可以软删除评论。风险提出/解决和评论发布会原子写入审计、站内通知及非 mandatory 的项目管理 outbox，评论删除只写审计。风险、评论和动态均使用每页 20 条的稳定服务端分页；详情页每 5 秒检查轻量审计版本 token，页面隐藏时暂停。

- 所有已登录并成功解析到统一 `Account/Person` 的账号可查看全部未删除 Task、计划/审批/审计历史和全员完整 Segment；只有 `Person.status=ACTIVE` 的账号可创建 Task 或执行其他业务写入，可见性扩大不扩大写权限。
- Task 成员只分“负责人”和“参与人”，支持多负责人，同一 Person 只能有一个有效角色。草稿可暂不设置成员或负责人，创建者不会自动成为负责人，但可在草稿阶段继续编辑、管理成员、激活或删除自己创建的 Task；激活前必须至少设置一名有效负责人，激活后不再保留创建者特权。
- 参与人可编辑 Task/计划、提交验收并创建自己的 Revision，并管理自己的关联投入；负责人另可管理成员、Task 状态、任意未生效 Revision 和该 Task 全部投入；全局管理员拥有全部项目写权限。
- ACTIVE Project 只在没有未删除的草稿或进行中 Task 时允许结束；空 Project 和仅包含已完成、失败结束、已取消、已超时或已归档 Task 的 Project 均可结束。Project 详情的 Task 完成进度为严格 `COMPLETED` 数量除以“未删除 Task 总数减去 `CANCELLED` 数量”；原始 Task 总数仍用于空 Project 与结束门禁判断。
- Revision 是时间固定为首次发起时间的非分段标记，创建即待审批，没有 Draft/Submit；驳回后修改即重新送审，并保留原发起时间。若候选 Terminal 早于发起时间，需调整结束时间后再送审。每个 Task 只允许一条 Milestone/Revision/Termination 待审批，待审批期间不能再次提交其他审批申请。Milestone 与 Terminal 均允许 OWNER、PARTICIPANT 或全局管理员提交，三类申请只由统一超级管理员或项目管理员决定，并允许管理员自审；界面不再提供流程策略、Reviewer 或自审开关。
- `/progress` 是“我的工作”统一驾驶舱，默认依次展示工作指标、完整时间画布、行动待办与完整参与任务表格、折叠通知，不再拆分子视图。行动待办直接展示前 8 项及其项目、任务、节点和时间信息；投入只通过时间线详情维护，没有到期确认队列。
- `/progress/kanban` 是全员可访问的人员工作看板，按投入权限开放拖选新增、编辑和软删除。默认选择当前用户，也可通过异步人员选择器切换任一在职人员；画布展示该人员的完整投入、有效参与的进行中 Task Current Plan 和全局关键时间点，不展示或代办其指标、待办、审批和通知。选择使用 `people=<personId>`，并与 `center`、`scale` 一同保存在 URL 中；切换人员保留当前时间视口。
- `/progress/approvals` 展示完整的待办与审批全局优先队列，按“紧急 → 高 → 中 → 低”、相关时间和稳定 ID 排序，每次加载 50 项。队列包含本人待确认投入、本人有效参与的 ACTIVE Task 当前节点，以及全局管理员可处理的 Milestone 验收、Revision、Project 立项和 Terminal 结束审批；“任务结束申请”不再作为一条行动待办。当前节点优先使用 Task 的 `activeMilestoneNodeId`，进入结束阶段后使用 Current Plan 中的 ACTIVE Terminal；相同 Milestone/Terminal 已有待处理审批时隐藏当前节点，待审批 Revision 不隐藏。逾期当前节点为“紧急”，其余为“中”。
- `/progress/tasks/new` 提供新建 Composer；尚未激活的 Task 通过工作台右上角“编辑 Task”进入 `/progress/tasks/[id]/edit`，使用同一 Composer 一次保存基本信息、关联 Task、成员和完整计划。Participant 可编辑内容与计划，但成员区只读；保存成功后返回工作台。
- `/progress/tasks` 与 `/progress/tasks/[id]` 提供 Task 列表和 Task 工作台。人员投入时间线位于工作台 Tab 上方，并在“计划与资源”“概览”“修订与历史”“验收”“审计”之间切换时保持显示和交互状态。DRAFT 工作台的任务资料与计划节点只读展示，人员投入仍按逐条权限编辑；草稿创建者、Task Owner 或全局管理员可软删除未激活草稿，已激活及终态 Task 不提供该入口。ACTIVE 的既有元数据和成员可在同一事务编辑。发起 Revision 进入 `/progress/tasks/[id]/revisions/new`，被驳回候选通过 `/progress/tasks/[id]/revisions/[revisionId]/edit` 修改；两者与 Task 创建/草稿编辑共用 Composer 的 TimeCanvas、节点表、Inspector、撤销/重做、校验和本地恢复，保存后直接返回“修订与历史”。可编辑 Composer 的桌面 TimeCanvas 支持 Shift 点击、空白框选和鼠标整组移动可编辑节点；选中组只存在于当前页面，不写入本地草稿或服务端，Revision 的 Start、已完成 Milestone 和已生效 Revision 等只读承接节点，以及时间固定的当前 Revision，都不会加入选中组。当前 Revision 的名称和详细内容仍可编辑；新建页显示预览时间，实际以创建并送审时记录的时间为准。桌面多选状态栏还提供按整数天批量前移/后移，操作时需明确选择“当前及后续”或“仅已选节点”；前者包含当前焦点以及时间不早于它的全部可编辑节点，后者只处理显式选中组。整组拖动和批量移动都按一次原子修改进入撤销/重做，失败时所有节点保持原值。修改节点日期、拖动松开及撤销/重做保留当前时间轴视图；编辑期间已展开的时间范围保留，首次打开、恢复草稿、点击节点导航或“今天”时进行相应定位。工作台 Revision Tab 只保留历史、审批、取消和 Diff，不再内联编辑候选计划。
- DRAFT Task 只能在计划开始时间已到达后激活；校验使用事务内的服务端时间，不追溯检查已经激活或结束的历史 Task。
- `/progress/resources` 统一为“资源计划”。默认显示全部可见人员和草稿/进行中 Task，也可按 Project、Task、人员多选，并用七个复选框筛选草稿、进行中及五种终态 Task；允许全部取消。Task 集合为“直接选择与所选 Project 下 Task 的并集”和状态选择的交集，Task 搜索建议使用同一状态条件；人员集合再并入符合状态的 Task 成员和所选 Project 成员。状态只决定 Task 计划轨道及由 Task 推导的人员：直接选择或经 Project 进入画布的人员仍展示全部可见投入，包括属于已被筛除 Task 的投入。画布一次装配完整 Task 与人员集合，混排只读 Current Plan 轨道与可交互人员投入；范围由内容自动扩展两个上海日历月并按最多 180 天分块读取。未保存的虚线创建草稿可横移、调整两端或拖到当前可创建的 Person 行，也可使用表单；跨行拖动时草稿预览随指针上下移动，松手后才更新人员，非法落点或取消拖动会恢复原草稿；快速创建的“内容”默认为空，需由创建人明确填写。
- 提前完成的 Milestone 在验收通过后按实际完成时间前移；正常完成的 Terminal 按结束确认时间前移。延期完成仍显示原计划位置，缺少实际时间时回退计划时间。Task、Project、人员/资源时间线及 Revision 候选计划采用相同规则，详情保留原计划时间，历史计划轨道仍展示原计划。B 提前完成后即可发起 Revision，并可把后续 C 调整到 B 实际完成之后、原计划时间之前；只读承接节点及已有审批记录保持不变。
- `/progress` 的个人画布同时展示本人投入、全部有效参与 Task，以及用户自己创建且仍为 DRAFT 的 Task；默认只列进行中 Task，用户切换显示草稿后可看到自己的零成员草稿，也可切换全部终态。Task 表与 Current Plan 轨道来自同一全量装配。画布按全部计划和本人可见投入自动计算范围，在内容两侧增加两个上海日历月，并以不超过 180 天的数据块读取。Task 工作台展示全部有效成员及这些成员的全部投入；Project 详情展示 Project/所属 Task 全部有效成员的全部投入，计划轨道则只包含用户在状态分组中勾选的本 Project Task。真实 Task 计划轨道和按 Task 分组行的左侧标题可直接进入对应 Task 详情；存在未保存的投入创建内容时，离开前继续要求确认，取消后保留原草稿。Composer 草稿、人员及 Revision 对比行保持非链接文本。投入悬浮信息包含所属 Task，未关联 Task 时显示“独立投入”。所有完整和紧凑画布默认使用周尺度，只有 URL 或调用方明确指定时才采用月/季/年；工具栏保留“今天”和独立底部滚动条。投入新增或更新时间范围后会重新计算和预加载目标数据块；软删除记录不显示也不扩大范围。旧记录按原默认可见集合迁移，完整原数据、来源和变更历史保存在只读归档。我的工作、资源计划、人员看板、Task/Project 详情和已保存会议详情统一按逐条投入权限开放编辑、时间调整及软删除；Project 详情和人员看板与 Task 工作台复用同一拖选新增与快速创建表单：在有新增权限的人员行空白处拖选时间，填写内容后保存，也可点击“新增投入”精确填写。有效超级管理员和项目管理员可代改他人的合法投入，Task 负责人可管理该 Task 成员投入，其他在职人员管理本人合法投入。停用操作者、已删除投入或任务成员关联异常时不可编辑；预览、历史归档、计划对比行及编辑弹窗内非当前记录保持只读。每条投入详情提供分页变更历史，展示操作者、时间、操作说明及字段前后值；长内容可展开查看全文，代改无需填写原因。
- 超级管理员配置的关键时间点会出现在个人、资源计划、Task/Project 详情和桌面 Composer 的统一 TimeCanvas 中，即使当前业务行为空也会保留显示。业务画布不为其增加独立行，只在对应日期显示名称和贯穿内容区的细竖线；精确时间保留在悬浮提示和无障碍文本中。密集时间点聚合为可点击计数，打开后可查看并选择具体时间点。它们进入可导航范围，但可视窗口最多三年且不会覆盖业务内容的默认初始中心，也不会产生提醒、站内通知或飞书消息。
- 投入统一为“人员 + 起止时间 + 工作内容 + 可选任务关联”。允许过去、当前、未来及重叠时间，单条最长 31 天、内容最多 2,000 字；没有计划/实际、状态、优先级、输出或确认。保留单条新增、编辑、软删除和拖动/边界调整，也可通过表单维护；不再提供批量、拆分、合并或确认流程。权限与任务关联限制不变，操作只记录审计，不产生投入通知。
- `/progress/approvals` 汇总当前任务节点、Milestone Review、Revision、项目立项与 Termination，不再包含投入确认。Tag 分类能力已整体退役，`/progress/tags` 返回 404。
- Task 工作台的当前 Milestone 验收审批会展示提交人、提交时间及本轮 TEXT/LINK 证据；历史 FILE 或不安全链接以不可查看状态呈现，不生成可点击地址。
- `/progress/notifications` 提供站内通知中心和分类飞书偏好；站内通知始终保留，强制事件不受普通关闭偏好影响。
- 当前项目管理正式路由只保留 `/progress`、`/progress/kanban`、`/progress/projects/*`、`/progress/tasks/*`、`/progress/resources`、`/progress/approvals` 与 `/progress/notifications`；`/progress/task/:id`、`/progress/my-timeline` 和 `/admin/roles` 均返回 404。
- Task mutation 公共入口只保留 Draft 整包 `updateTaskDraft` 与 Active 整包 `updateActiveTask`。时间视图 URL 使用 `focus`、`center`、`scale` 以及 `projects`/`tasks`/`people` 等复数选择；资源计划另用 `taskStatuses` 保存 Task 状态多选，缺失时表示默认草稿/进行中，空值表示不显示任何 Task 计划。`timelineDate`、`timelineFocus`、单值 `personId`/`taskId`、`start`/`end` 和 `zoom` 会被忽略并从规范 URL 移除。
- Composer 只恢复当前 v4 草稿；v1/v2/v3 不读取、不转换也不导出。过渡 tombstone 仅删除旧 key 与 IndexedDB 正文，首次生产发布满 30 天后应删除 tombstone 模块及调用点。
- 飞书登录和通讯录同步先解析统一 `Account/AccountIdentity/Person`，再关联并更新采购 `User`。通讯录全量同步会把缺席或离职人员标记为 `INACTIVE` 并保留历史关联；只有重新进入在职快照才恢复，普通身份解析不会覆盖停用状态。账号级项目访问禁用机制已移除，停用人员仍可读取历史，但不能执行项目或采购写入、取得管理员能力、作为新增成员或收到新业务通知。
- 人员与 Task 选择统一使用异步模糊选择器，支持 NFKC、拼音首字母、顺序匹配和已选项安全恢复；搜索建议继续按最多 50 条分页，资源计划中的 Task/人员已选集合不设 50 项上限。Task 列表与账号后台使用相同的有界排序规则。
- 当前项目管理行为以 [`docs/TECH.md`](docs/TECH.md)、[`docs/TESTING.md`](docs/TESTING.md)、ADR、Prisma schema 和实现为准；历史实施计划及截图已归档移除，避免与现行规范冲突。
- `npm run pm:release-rehearsal` 仅用于本机隔离 `_test`/`_snapshot` 数据库；必须显式设置 `PM_RELEASE_REHEARSAL_CONFIRM=LOCAL_ISOLATED_REHEARSAL` 和 `NOTIFICATION_DELIVERY_DISABLED=true`。它不会执行生产维护窗口，生产发布仍需另行授权与 BO/TL/QA/DBA 签字。
- 项目管理领域通知写入 `channel=project-management` 的 notification outbox，审批卡片更新与时间线图片准备使用各自的 outbox 通道；adapter 已构造普通交互卡并经统一私信传输层投递。Project 立项、Milestone 验收、Revision 和 Terminal 待审批事件使用审批机器人用途，其他项目管理事件使用通知机器人。
- 新提交的 Revision 审批卡片直接展示修订前后完整时间线，可放大图片、逐页查看所有节点；翻页保留审批意见，处理后的卡片保留本轮快照。旧卡片继续沿用原有展示，不批量补发。图片加载失败时仍可阅读本页完整文字和审批，后台重试不阻塞审批结果更新。部署须先执行新增迁移 `20261031030000_revision_approval_timeline`，再更新 Web／cron／审批回调进程；Docker 已包含中文字体，非容器环境需安装 `fonts-noto-cjk`（Noto Sans CJK SC）。
- 资源冲突和投入比例能力已完整下线：`/progress/resources/conflicts` 返回 404，Segment 允许时间重叠，系统不再检测、提示、阻止或通知冲突，也没有替代容量模型。

现行成员、可见性和审批决策见 [Task 全员可见、双成员角色与全局管理员审批 ADR](docs/adr/2026-08-03-task-global-visibility-participants-admin-approval.md)，Revision 节点与送审状态机见 [Revision 时间标记 ADR](docs/adr/2026-08-04-revision-time-marker.md)。已有数据的受控发布顺序为：

```bash
npm run pm:task-access-preflight

# 进入维护窗口后停止应用写入和通知 worker，再执行迁移
NOTIFICATION_DELIVERY_DISABLED=true npm run db:deploy

npm run accounts:validate
```

`20260805120000_single_task_pending_approval` 会统一撤出当前待处理的 Task Milestone/Revision 审批：保留审批、证据和已发送消息历史，取消 Revision 候选计划，冻结尚可投递的对应 outbox/recipient，将相关未读站内审批通知标记为已读，并写 `source=MIGRATION` 审计。迁移末尾会断言全库 Task 待审批数为零；失败则整次回滚。采购、报销、投入确认和关联复核完全不受影响。迁移成功并完成验证后才能恢复应用写入和通知 worker。

### 统一投入记录迁移

`20260907120000_unify_work_segments` 必须在应用停写、通知 worker 暂停的维护窗口部署。备份完整数据库后执行 `npm run db:deploy`，再部署匹配的新应用。旧投入、来源和变更原样保留在 `LegacyWorkSegment`、`LegacyWorkSegmentSource`、`LegacyWorkSegmentChange`；只读触发器禁止写入，Prisma `@@ignore` 保留迁移管理但不生成日常 Client API。归档解除对日常人员、账号和任务的外键依赖，以免业务删除改写历史。

新表仅回填原默认可见记录，保留 ID、人员、时间、内容、任务及创建/修改信息，不按内容或时间去重。已确认/取消的旧计划、软删除记录、输出字段和来源链仅归档，领域审计和已发送消息不删除。迁移取消旧投入确认的待发 outbox/recipient，并将相关未读站内通知标记已读，其他消息不受影响。

恢复服务前核对数量、原定位链接、编辑权限和通知队列。旧应用不能连接新结构；回退必须同时恢复匹配应用与数据库，恢复写入后不得用旧备份直接覆盖新增记录。

## 可选：通知机器人 Agent

Agent 默认关闭，仅处理通知机器人中的用户私聊文本。支持项目、任务、里程碑、采购报销进度和本人待办查询，以及本人独立草稿的保存、查看、修改和废弃。可发送“查看我的待办”“查询采购单……”“将这份报销说明保存为草稿”。草稿不是系统里的 Task/采购单草稿，不提交审批、不催办、不改变真实业务记录。没有网站聊天页或群聊入口。

部署步骤、凭据隔离、资源限制和停止方式见 [Agent 部署说明](docs/AGENT.md)。配置独立 Agent PostgreSQL、业务只读账号和服务密钥后，由超级管理员进入“管理员面板 → Agent 助手”（`/admin/agent`），填写助手名称、API 地址、密钥、模型列表及补充提示词。测试所选模型连接后，可全局切换当前助手和模型或暂停聊天；所有已绑定、在职用户均可使用，业务访问权限保持不变。模型密钥加密存于 Agent 数据库，保存后不回显。业务查询结果会以最小必要字段发送给所选模型网关；不向模型提供附件、签名、文件路径或飞书身份。指定网关必须支持工具调用协议，不能以未经验证的兼容声明代替契约测试。
