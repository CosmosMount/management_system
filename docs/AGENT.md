# 通知机器人 Agent 部署与运维

## 边界

这是同仓库内的独立服务，不是主业务流程的依赖。Agent runtime 持有自己的数据库和模型网关凭据；业务 gateway 持有只读业务数据库凭据和通知机器人凭据。飞书事件接收进程只转发私聊文本。runtime/gateway 均不自动加载根 `.env`，命令行运行必须显式提供环境变量。

业务账号、角色、订单、任务、审计及原通知 Outbox 不因聊天或保存草稿而写入。只有 Agent 数据库发生写入；回复仍经通知机器人、收件人 allowlist 与禁发开关。现有数据库读取资源和飞书应用额度仍共享，不能把独立进程等同于零资源消耗。

## 部署

1. 准备独立 PostgreSQL 实例。Compose 叠加配置提供 `agent-postgres`，不公开数据库或 Agent HTTP 端口，不挂载主业务附件。设置独立的 `AGENT_POSTGRES_PASSWORD`。不要复用主库，Agent 迁移还会拒绝存在业务表的目标。
2. 由 DBA 在指定业务库创建独立 LOGIN 角色：`NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10`，通过安全渠道设置密码。使用 [只读授权脚本](../prisma/agent-readonly-role.sql)授予必需表 SELECT；示例调用为 `psql <明确的业务库连接> -v agent_role=<只读角色名> -f prisma/agent-readonly-role.sql`。脚本不创建密码，不改变业务记录。该角色不得属于其他角色、拥有业务表、拥有数据库/公共 schema 的 CREATE 权限或任何表写权限；gateway 启动时实际检查，配置不符即拒绝启动。
3. 配置不同的随机密钥 `AGENT_SERVICE_SECRET`、`AGENT_INGRESS_SECRET`、`AGENT_ADMIN_SECRET` 和 `AGENT_CONFIG_ENCRYPTION_KEY`（均至少 32 字符），以及飞书租户标识，见 [环境变量示例](../.env.example)。业务只读连接写入 `AGENT_BUSINESS_READONLY_DATABASE_URL`。主 app 仅配置 `AGENT_ADMIN_URL` 和 `AGENT_ADMIN_SECRET`；加密密钥只给 runtime，签名密钥只给 gateway 和消息入口。不要把业务数据库连接或飞书凭据注入 runtime；不要把模型密钥注入原 app/cron。
4. 模型配置保存在独立 Agent 数据库，由超级管理员通过 `/admin/agent` 管理，无需配置模型环境变量。模型地址包含版本前缀，服务追加 `/chat/completions`；必须支持 `tools`、`tool_calls`、`tool_call_id`、`parallel_tool_calls=false`、`max_completion_tokens` 和非流式响应。公网网关必须使用 HTTPS；配置缺失或协议不兼容时失败，不回退其他供应商。密钥只用于配置的服务，HTTP 重定向被拒绝。
5. 先保持 Agent 关闭，构建并启动独立数据库，执行独立迁移。以下命令不会启动 app/cron 或修改业务 schema；正式部署应先在隔离演练环境执行。所有命令须显式选择实际项目和私有配置文件；不要在 dev 中沿用生产项目名。示例 `agent-deployment` 需替换为本次目标项目名。

```bash
docker compose -p agent-deployment --env-file .env --env-file .env.agent -f docker-compose.yml -f docker-compose.agent.yml --profile agent build agent-runtime agent-gateway
docker compose -p agent-deployment --env-file .env --env-file .env.agent -f docker-compose.yml -f docker-compose.agent.yml --profile agent up -d agent-postgres
docker compose -p agent-deployment --env-file .env --env-file .env.agent -f docker-compose.yml -f docker-compose.agent.yml --profile agent run --rm --no-deps agent-runtime npm run db:agent:deploy
```

6. 主 app 接入管理服务地址和管理密钥后按现有部署方式重载配置。完成演练后配置 `AGENT_ENABLED=true`，启动 `agent-runtime`、`agent-gateway`，更新现有通知应用的 WS worker 配置。不要改变全局禁发开关来绕过当前部署的通知保护。所有已绑定、在职账号均可使用，仍服从既有通知投递保护。首次启动的管理配置保持暂停，待管理员保存 API 并测试模型后启用。

```bash
docker compose -p agent-deployment --env-file .env --env-file .env.agent -f docker-compose.yml -f docker-compose.agent.yml --profile agent up -d agent-runtime agent-gateway
docker compose -p agent-deployment --env-file .env --env-file .env.agent -f docker-compose.yml -f docker-compose.agent.yml up -d --build feishu-approval-ws
```

通知和审批共用应用 ID 时，现有审批 worker 同时接收聊天，卡片仍走原处理器。使用不同应用时，确认该通知应用没有已运行的长连接消费者，再启用 `agent-notification-ws` profile 启动 `feishu-notification-ws`；该 worker 会在发现与审批应用相同时直接退出，防止同应用重复消费者。

飞书开放平台的通知应用必须开通「读取用户发给机器人的单聊消息」权限 `im:message.p2p_msg:readonly`，并在「事件与回调 → 事件配置」订阅「接收消息」事件 `im.message.receive_v1`，使用当前长连接模式。仅有 `im:message:send_as_bot` 或群内 @ 消息权限不能接收私聊文本。若平台提示发布新版本，须发布使权限和订阅生效；随后重新发送一条私聊文本，之前未投递的消息不会自动进入 Agent 队列。

CLI 入口为 `npm run agent:runtime`、`npm run agent:gateway` 和 `npm run db:agent:deploy`。runtime 默认监听 `127.0.0.1:3011`（消息）和 `127.0.0.1:3013`（管理），gateway 监听 `127.0.0.1:3012`；容器通过 `AGENT_LISTEN_HOST=0.0.0.0` 监听容器网络。不将内部端口发布到公网；宿主机 dev app 连接容器时只将管理端口映射到 `127.0.0.1:3013`。跨主机部署由内网 TLS 代理保护。主系统的 `npm run db:deploy` 不执行 Agent 迁移，主应用启动也不自动迁移 Agent。升级到单卡片版本时，先停止 Agent runtime/gateway，再执行独立迁移（含 `003_agent_receipts.sql`、`004_agent_reply_target.sql`）并同时升级两项服务。旧回复与接收提示保留，不补发历史消息；旧事件没有更新目标，其未完成的最终回复会取消，不另发消息。

## 管理员配置 API 与模型

超级管理员打开“管理员面板 → Agent 助手”（`/admin/agent`），新增助手并填写：

- 助手名称：便于区分不同用途的配置。
- API Base URL：供应商提供的兼容 Chat Completions 地址，包含其版本前缀；不要填 `/chat/completions`，不要在 URL 中放密钥。公网必须使用 HTTPS。
- API 密钥：直接在密码输入框填写。保存后不回显；编辑时留空可保留原密钥，更换地址必须重新填密钥。
- 模型列表：供应商实际开放的模型标识，每行一个，不能只填写展示名称。
- 补充提示词：可选，调整助手风格或用途，不能增加业务操作权限。

保存后选择助手和模型，点击“测试所选模型”，成功后点击“启用并切换”。连接测试仅发送固定短文本及工具定义，不发送业务数据；测试成功说明本次协议请求成功，不是对所有工具行为的完整认证。这里的 Agent 是助手配置，运行引擎统一使用兼容 Chat Completions 协议，未接入 Codex CLI 或 Claude Agent SDK。

管理员每次操作都重新验证当前在职状态和超级管理员角色；浏览器经同源管理 API 访问独立管理服务。配置使用乐观版本防止互相覆盖。密钥通过 AES-256-GCM 加密并绑定助手 ID；须单独安全备份 `AGENT_CONFIG_ENCRYPTION_KEY`，丢失后必须重新填写所有 API 密钥，不能直接替换密钥后继续解密旧配置。

编辑配置后必须重新测试模型；编辑当前助手会暂停聊天。切换助手或模型会隔离旧对话历史，并取消旧配置未完成的请求和待发回复。个人草稿继续保留，读取时重新检查用户权限。已开始向外部模型或飞书发送的请求可能完成，无法通过暂停撤回已发送的数据。

## 对话、队列与保留

- 只接受五分钟内的指定租户、指定通知应用、用户私聊文本。未绑定/身份冲突/停用的账号不进入对话；不会因为聊天自动补建身份。独立通知应用必须具备可映射到已有账号的 `unionId`。
- 同账号串行，全局最多两个模型执行；每人至多三个排队/执行请求，全局队列至多一百个。gateway 的身份/读取/权限校验共用两个并发名额，回复另有一个名额，慢飞书投递不会占满查询名额；请求体读取也有独立上限。每轮最多六次工具调用、六十秒；分页默认二十条、最多五十条。采购待办按最多二百个候选分批扫描；分页 offset 上限一千，需要更深的搜索时缩小关键词范围。任务节点/订单明细最多五十项并标记截断。
- 单轮最多准备一次草稿变更，模型回复与最终权限检查成功后，草稿、执行结果、审计和回复 Outbox 在独立数据库同一事务提交。修改需要当前版本，废弃为软删除。失去数据访问权或账号角色快照变化后，旧历史和旧草稿不会重新发给模型；需按现权限重新整理。
- 接收并验证私聊后，在同一入队事务生成“思考中”接收卡片，展示已接收及简短处理流程。模型完成后原位更新同一张卡片为 Markdown 答复，异常或执行过期则在原卡片显示安全失败提示；不展示模型内部推理，不逐字流式输出。卡片支持标题、加粗、列表、引用、代码块与链接，表格建议用列表。独立 `agent_reply` 以 `(id, kind)` 记录 `RECEIPT` 创建和 `FINAL` 更新两次操作；重复回调不会重复入队。创建成功时，接收提示状态和带签名的消息目标在同一事务保存到 `agent_event.reply_target`，重启后仍能更新。gateway 校验更新目标绑定原始消息、应用、租户、会话和账号；使用 IM 消息 PATCH 接口，不依赖 CardKit。
- 回复（含接收提示）全局至多每秒领取一次，发送前重查身份、角色及来源可见性。创建采用稳定消息幂等键。内部 HTTP 仅对服务明确返回的发送前拥塞（429、`BUSY`、`dispatch=not_started`）按 200/400/800/1600 毫秒退避，至多五次请求，仍服从调用方超时/取消。连续拒绝且尚未开始处理的回复可回到 `READY`，十秒后重新核对权限和配置 epoch；每条回复最多领取三次，超过三分钟取消。普通 429/503、handler 错误、实际创建/更新的不确定网络结果或发送进程崩溃均不能据此重试；不确定投递标记 `UNCERTAIN`。创建未返回可验证消息 ID 时取消最终更新；更新失败也不补发新消息，因此可能停留在“思考中”。用户可重新查询最新结果，运维不能直接批量重置这些记录为 READY。
- 排队三分钟、执行租约九十秒后过期，过期执行不重放。签名身份凭据最多有效五分钟。飞书回调最多等待三百毫秒，转发可在后台继续至多五秒，同时最多两条；非法输入、身份/权限拒绝、个人额度、状态冲突和拥塞仅影响当前请求，网络/服务不可用或协议异常才熔断十秒。接入不可用时消息可能未入队，用户恢复后重发，不阻塞卡片处理。
- 聊天记录三十天、草稿九十天、脱敏审计一百八十天；每分钟清理一次。签名凭据中的用户文本在五分钟后从凭据字段清除。数据库中会保留对话正文和草稿，应使用私有存储、备份访问控制及磁盘加密；不会全量同步业务数据或建立向量知识库。

## 关闭与观察

日常暂停可在管理员页点击“暂停聊天”，会检查配置版本并停止旧请求的草稿提交和待发回复，相关配置操作写入独立审计。紧急关闭只停止 `agent-runtime` 和 `agent-gateway`，不会停止现有 app、cron 或飞书审批 worker。后续将 `AGENT_ENABLED=false` 同步到接收进程配置。不要为了关闭 Agent 修改全局 `NOTIFICATION_DELIVERY_DISABLED`，以免影响正常业务通知。已提交草稿保留；已发送的飞书内容无法撤回，关闭或撤权也不能删除用户已有副本。恢复后过期请求不自动执行，过期待发回复被取消。

`GET /health` 仅报告进程是否启用，不代表模型或数据库已经可用。使用 `agent.run.completed/failed`、`agent.worker.unavailable`、`agent.ingress.unavailable` 和独立数据库的执行/回复状态观察可用性；日志只有结果、工具次数和耗时，不含对话、工具参数或密钥。审计保留工具种类、成功/失败、账号和事件关联。Agent 数据库积压或模型故障时只处理该服务，不重启业务进程。

若长连接显示 `ws client ready`，但私聊后只有 `feishu.ws.p2p_chat_entered`、没有 `feishu.ws.message.received`，应先检查上述私聊读取权限和接收消息订阅是否已生效；“进入机器人会话”事件不包含用户发送的聊天文本，不能代替接收消息事件。

独立运行的资源预算在 Compose 中为 runtime 512 MiB、gateway 384 MiB、Agent PostgreSQL 512 MiB，各 0.5 CPU。gateway SQL 超时两秒、锁等待一百毫秒；只读角色连接上限十。上线前在隔离环境验证并发和故障时原审批、通知的延迟，不能把单次通过当作生产容量证明。
