# 技术文档

## 管理员全局进度总结

`ADMIN_GLOBAL_SUMMARY` 与 `PERSONAL_SUMMARY` 复用每日提醒时间配置，均默认上海时间 09:00，支持多个时间点。初始化通过事务锁、唯一键和初始化审计标记保护；删除最后一个时间点后不会自动恢复。每分钟 Cron 调用独立服务，按上海日期与时间点去重；所有进度提醒均补执行当天已到时但未成功的时间点（不跨日补发），锁冲突下一分钟重试，单类失败不阻断其他提醒。普通提醒以成功执行审计标记已完成时间槽，避免每分钟重复扫描。

`AdminGlobalSummaryRun` 保存自动/手动来源、操作账号、执行起止时间、成功/失败、完整 Markdown、收件账号数和安全错误。成功记录、站内通知、Outbox 和执行审计在同一事务写入，失败单独留痕。管理员立即执行绕过启用状态和时间匹配，但受数据库任务锁、服务端实时角色检查与 requestId 幂等控制；不同 requestId 可重新生成，同一请求失败后可重试。最近 20 次记录在 `/progress/notifications?view=settings` 展示，成功表示入队成功，不表示飞书已送达。

只汇总有效 ACTIVE 项目或未关联项目的当前有效 Task；草稿须已到计划启动时间或有待审批。节点采用当前计划，每个 Task 只报告按计划顺序排列的第一个 ACTIVE 节点，不包含软删除/失效节点，也不回退到 PENDING 节点；没有进行中节点时明确标注。审批待办仍独立汇总；修订须基于当前计划，验收排除撤销记录。数据模型没有独立阶段实体，因此表格使用“项目 → Task → 节点”，不虚构阶段。

所有进度提醒配置卡片通过 `runReminderNow` 独立执行，服务端校验在职全局管理员及提醒种类。手动执行键包含操作账号、种类、请求 UUID；按种类加锁，成功审计防止整次请求重放，各通知事件键支持部分失败后安全重试。手动执行不修改配置，不使用定时事件键；里程碑定时事件键包含配置时间点记录 ID，确保同一天多个时间点各自生效。禁用只阻止自动调度。

`PersonalSummaryRun` 保存个人总结批次和执行状态，`PersonalSummary` 按运行批次和账号唯一保存每个人的完整 Markdown。个人范围为本人创建或仍参与的有效 Task；有待审批时，具有处理权限的全局管理员额外收到相应 Task。普通成员不接收其他人的 Task 或管理员审批待办。个人全文入口 `/progress/notifications/personal-summaries/<ID>` 只允许对应在职账号读取，管理员身份不提供代读能力；包含管理员审批内容的历史总结在撤权后拒绝访问及投递。

本文档面向开发者，描述 pnx management 的架构、数据模型与关键实现。使用说明见根目录 [`README.md`](../README.md)。

## 独立会议记录

- 会议模板由 `MeetingTemplate`／`MeetingTemplateParticipant` 独立保存，增量迁移为 `20260913140000_meeting_templates`。模板名称最多 100 字、说明最多 500 字，业务内容复用 `meetingContentSchema`；无工作区间、周期字段，也不向 `MeetingRecord` 增加模板外键。
- 模板服务的列表、详情及写操作均在事务内刷新身份并限制为在职全局超级管理员。创建以请求 UUID 和事务级 advisory lock 防重复；更新／软删除使用 `expectedVersion`，参与人替换和 `meeting_template.create`／`meeting_template.update`／`meeting_template.delete` 审计同事务提交，不调用通知服务。
- 模板详情返回全部非时间字段及不可用引用的字段错误；模板保存及实例化后的会议创建均重新验证引用，不能利用已有模板绕过校验。列表每页 10 项，按 `updatedAt`／`id` 倒序游标分页，仅返回卡片摘要。
- 模板管理路由为 `/progress/meetings/templates/new` 和 `/progress/meetings/templates/[id]/edit`。`/progress/meetings/new?templateId=...` 只在页面初始化时读取模板，弹窗选择则通过 Server Action 读取；客户端显式复制各数组和内容，随后保存会议不提交模板 ID、不重新加载模板。会议表单与模板表单共用非时间字段组件，模板不展示时间或时间线预览。

- `MeetingRecord.timelineDisplay` 使用 JSON `{ projectIds, taskIds }` 保存展示选择，无项目／任务关系表；ID 在边界规范化，事务校验新增选择，与会议版本、幂等创建和审计一同持久化。旧客户端更新省略配置时保留原值，显式空数组用于清除。
- 会议详情及表单预览使用 `ResourcePlannerCanvasClient` 的完整预加载模式，默认周尺度。已保存详情按当前用户生成投入权限：复用统一逐条权限，本人、对应 Task Owner 和全局管理员可编辑、删除有权限的投入，管理员代改不要求参会；普通参会者可新增本人投入，全局管理员可为展示的在职人员拖选新增投入。表单预览及计划节点只读。投入写入复用现有服务端权限、版本和审计规则；保存后重新获取会议时间线，编辑期间暂停定时刷新。会议与工作台共同调用 `resolveContentNavigationWindow`，按上海日历月留白、保留今天和完整内容范围，并限制单次显示窗口为三年；已完整加载的画布可以在本地定位最早／最新内容。会议数据仍由专用服务完整加载，保留原查询范围和 5000 容量保护，不调用个人范围的分块接口，不新增数据库结构。
- 时间线服务实时展开可用项目的当前任务，与直接选择任务去重，复用任务计划加载器；参与人投入与所选任务全部人员投入取并集。计划节点始终只读，已保存详情直接采用统一 Segment 权限，不再覆盖为仅本人可编辑。软删除对象不展开、不暴露名称，只报告不可用数量；已保留的不可用选择允许随会议保存或移除。任务与节点／工作记录分别保留 5000 容量保护。

- `/progress/meetings` 提供全员列表和详情，`/progress/meetings/new`、`/progress/meetings/[id]/edit` 仅允许在职全局 `SUPER_ADMINISTRATOR` 维护；所有 Server Actions 独立解析登录态，写事务内刷新角色。项目管理员不拥有会议写权限。
- `MeetingRecord` 保存主题、工作范围、纪要、整数版本、创建账号及时间戳；`MeetingRecordParticipant` 关联人员，不含项目外键。关联采用 Restrict，防止账号／人员删除抹除历史。服务端校验主题 200 字、纪要 50000 字、1–50 位去重参与人及最长 366 天的半开区间。
- 创建请求使用客户端生成的 UUID 作为记录 ID；同一创建者重试相同初始内容返回既有记录，不重复写审计。更新使用 `expectedVersion` 条件更新，参与人替换和 `meeting.create`／`meeting.update` 审计与正文同事务提交；版本冲突不覆盖内容。
- 会议时间线有单独的服务端查询入口：已保存会议只接收会议 ID 和查看区间，由服务端决定参与人并限制工作边界；创建预览只允许超管。复用 TimeCanvas DTO、适配器及只读详情，所有行和记录的修改能力均关闭，不模拟管理员身份。返回所有参与人，包括无工作记录或后续停用的人员，工作记录跨项目且对各查看者一致。
- 浏览器加载会议设置的完整工作范围，复用 TimeCanvas 底部滑块和缩放功能浏览，不设置额外的查看区间或前后分段按钮；每次查询超过 5000 条时整体报错，不截断记录。工作数据实时查询，纪要不包含快照。第一版不引入附件、发布状态、通知或工作分配写入。
- 新迁移 `20260912120000_independent_meeting_records` 是事务性增量建表，不依赖已删除实验分支。它保留数据库中可能存在的 `Meeting`／`ProjectMeeting` 等旧表，但不会修复这些实验产生的缺失迁移历史，也不会把其草稿或未发布内容自动公开。部署前需记录此类既有差异；不得为匹配当前 schema 删除旧数据或伪造迁移记账。

## 技术栈

| 层级 | 选型 |
|------|------|
| 框架 | Next.js 16（App Router, TypeScript） |
| 数据库 | Prisma 7 + PostgreSQL（`@prisma/adapter-pg`） |
| UI | Tailwind CSS 4 + shadcn/ui（Base UI） |
| 表单 | React Hook Form + Zod |
| 认证 | Auth.js v5（飞书 OAuth） |
| 定时任务 | node-cron（`scripts/cron.ts`，独立进程） |

共享样式通过 `lib/utils.ts` 的 `cn` 合并；其中为 `app/globals.css` 的 `--text-13` 注册字号规则，确保 `text-13` 与文字颜色分别合并。所有实心主色按钮沿用 `bg-primary text-primary-foreground` 的蓝底白字，包括小号、悬停、焦点和禁用状态。

## 架构

```
用户 → Next.js 页面 → Server Actions → Prisma/PostgreSQL
                    ↘ 飞书 Webhook / 私信（卡片通知）
定时脚本 cron.ts → Prisma → 采购日报 + 通知 outbox 投递
```

- 无独立后端服务，业务逻辑集中在 `app/actions/` 与 `lib/`
- 文件上传写入私有目录 `storage/uploads/`，通过 `/uploads/...` 鉴权 route 返回
- 飞书集成拆分为 OAuth、通讯录、Webhook、统一私信传输层和 notification outbox。`lib/feishu-message.ts` 的 `sendFeishuDirectMessage()` 是 IM 私信唯一出口，支持 `text`、交互卡片和 CardKit；Webhook 保持独立。
- `lib/notification-channels/{procurement,feedback,project-management}.ts` 分别实现业务 channel adapter，负责校验持久化 payload、计算并去重收件人、构造完整消息和明确消息用途；传输层不查询业务角色，也不理解采购、反馈或项目管理状态。项目管理 adapter 构造交互卡并通过统一私信传输层投递，Milestone/Revision/终点待审批使用审批机器人，其他事件使用通知机器人；Revision 待审批在投递前额外校验当前状态和审批轮次，取消或旧轮次会转为取消投递。
- 通知 outbox 以 `NotificationOutbox` 表示业务事件、`NotificationOutboxRecipient` 表示单个收件人的投递状态；可聚合的项目普通私信额外用 `NotificationDeliveryBatch` 表示一次真实外发，源事件和 recipient 仍逐条保留。`lib/notification-outbox.ts` 保持稳定 façade，通用入队/重试、claim/heartbeat、逐收件人协调、聚合批次与状态汇总拆入 `lib/notification-outbox/`；核心只接受注入的 channel resolver，`lib/notification-delivery.ts` 作为组合入口连接 adapter registry。重试失败收件人或批次时不能把已成功内容再次发送；临时解析/网络错误退避重试，损坏 payload、未知 channel、非法 `type/botKind` 等确定性配置错误直接冻结，修正后才可人工重置。
- 浏览器共享契约位于 `lib/project-management/composer-contract.ts` 与 `lib/project-management/time-canvas/`，服务端领域和查询不得从 `components/` 或带 `"use client"` 的模块反向导入类型或实现。`npm run check:dependencies` 使用 TypeScript AST 校验传递依赖边界、浏览器契约的服务端依赖、outbox 核心业务依赖，并从 Next 路由、脚本、测试和根配置入口遍历后拒绝 `components/`/`lib/` 中不可达的源码。

## 前端版本与资源更新

- `lib/frontend-version-build.ts` 在构建阶段生成发布号（或使用 `NEXT_PUBLIC_FRONTEND_VERSION`），生产启动读取同一构建的 `required-server-files.json` 并拒绝错配覆盖；`lib/frontend-version.ts` 向应用提供编译注入的公开发布号，`next.config.ts` 将句点替换为连字符后设置合法的 `deploymentId`，根布局输出版本 meta 和 `FrontendVersionMonitor`。发布号不是业务数据版本，不替代既有 `/api/live-version` 的领域数据刷新。
- `GET /api/frontend-version` 无需登录，仅返回发布号，响应 `Cache-Control: no-store`。客户端额外使用 `cache: no-store` 和时间参数，首次加载、focus、pageshow、恢复可见及可见期间每 60 秒检查一次，单请求 8 秒超时。
- 版本不同时，客户端通过同源 `POST /api/frontend-version` 请求 `Clear-Site-Data: "cache"`；服务端要求可信 Host 对应的 Origin 和专用请求头，跨站／缺少请求头时返回 403。此接口不访问数据库、不发送通知、不清 Cookie 或业务存储。清缓存头受浏览器安全上下文与实现支持限制，更新正确性同时依赖版本化静态资源地址。
- 整页刷新仅追加 `__frontend_version` 参数，保留原路径、重复查询参数及 hash，成功加载对应版本后清除此参数。会话内时间戳限流和 URL 版本标记防止旧资源、滚动部署或存储不可用导致无限刷新；失败时保留页面并提供中文重试提示。
- 输入、拖放、提交及指针／按钮操作会保守地暂停该页面的自动更新；弹窗、编辑焦点和已有 `data-live-refresh-lock` 也会阻止自动刷新。即便检查／清缓存请求期间才开始编辑或页面变为不可见，也不会自动跳转；手动更新须确认已保存当前操作，亦可选择稍后更新收起提示。不对 Local Storage、Session Storage 或 Service Worker 作全量删除。

## 性能读取与资源边界

- 采购汇总按车组、技术组在服务端筛选，每页 20 条。`lib/procurement-summary-query.ts` 在同一只读快照中计算完整筛选合计和记录数，再读取当前页；金额仍为数量乘单价之和，不以当前页代替全量。`GET /api/procurement/summary` 经登录验证后按需返回 BOM 数据并禁止缓存：车组导出包含该车组全部技术组，全部导出忽略表格筛选；草稿、驳回仍不进入汇总或 BOM。
- 采购订单列表每页 20 条，状态筛选随翻页保留，自己的草稿和其他订单的可见性不变；只投影表格及当前操作所需字段。任务无关键词列表每页 20 条，模糊搜索仍保持最多 50 项。所有后续记录通过分页可达。
- 采购看板在 PostgreSQL 中分组计算支出与状态统计。预算池使用率和拖延排行暂时关闭，跳过对应查询。启用拖延排行时只装配前 8 单的处理人。预算列表按车组批量聚合使用金额和告警历史，单组预算写入及通知阈值规则不变。
- `getRequestAccountAuthorizationContextForOpenId`、请求专用角色和通知读取使用 React 请求作用域复用，Route Handler 显式传授权上下文。普通权限函数和 mutation 校验继续实时读取；没有跨请求、跨账号的权限缓存。完整绑定的项目身份日常读取不更新登录时间或覆盖通讯录资料，登录同步、首次绑定、身份升级/轮换和冲突仍进入原事务解析器。
- 项目列表保留逾期时长优先排序、501 个候选上限及既有游标语义。候选只装配排序所需的标识和进行中任务期限；所有者、完整任务展示和计数延后到选中的页面查询。该优化不宣称解除既有搜索/候选上限。
- 人员时间线缺省人员时服务端直接渲染本人，客户端以 `history.replaceState` 补规范 URL，避免一次重复请求。非法、重复、不可见或停用人员参数仍由服务端恢复和校验。
- `LiveAutoRefresh` 保留原 6/10 秒检查间隔，使用页面服务端初值避免挂载和刷新后立即重复查询。同 URL 仅共享尚未完成的请求，不缓存已返回版本；隐藏或离线暂停，恢复可见/在线立即检查。旧订阅返回不会覆盖新路由，编辑和弹窗保护仍生效。
- 私有附件的小预览仍使用原 `/uploads/...` 鉴权链，只有固定 `?preview=240` 返回 240px 范围内的 WebP。服务端限制原图体积/像素、并发和等待队列；进程内派生缓存最多 8MiB、128 项、60 秒，到期删除，不产生磁盘副本。命中前仍核对会话、当前资产权限、原文件存在性、写入代次及文件版本。预览一律 `private, no-store`，原图保留现有缓存规则。
- 图片单元格先惰性加载首图预览，展开后才挂载其他缩略图，点击/键盘操作再打开原图；转换失败保留查看原图入口，不自动下载大图。`sharp` 为服务端直接依赖（Apache-2.0，Next.js 原已间接使用），不进入浏览器包。
- 版本查询和 BOM 数据接口通过 `Server-Timing` 返回授权、查询/版本计算、序列化及总耗时的固定名称毫秒值，不包含 SQL、参数或业务标识。这是接口诊断，不代表 RSC 完整渲染时间或真实用户分位数。

### 可选真实用户性能采样

`PERFORMANCE_SAMPLE_RATE` 默认为 `0`（关闭），可设置 `0..1`（例如 `0.05`）。开启后每次 document 加载或 BFCache 恢复独立采样，通过 `next/web-vitals` 收集 LCP、CLS、INP、FCP、TTFB；每项只记录首个有效回调，每个样本最多 5 条。事件 `performance.web_vital` 进入结构化日志，只含指标、白名单路由模板、narrow/wide、粗网络类型和构建版本，不记录身份、IP、真实对象路径、query、归因 entries、metric ID、Cookie 或 Referer。未知路径被丢弃，接口不访问数据库或通知。

接收端校验同源、严格字段及数值范围，限制 1KiB/2 秒读取和每进程每分钟 120 次请求；多实例上限按进程数增加，饱和后样本可能偏差。按现有日志留存政策汇总页面模板/设备/网络/版本的分布，不将其宣称为完整用户总体。它是 document/BFCache 首个报告生命周期的采样：隐藏后恢复的后续 CLS/INP 更新不再记录，模板取文档开始时路由，不能解释为 SPA 软导航每页的最终 INP/CLS 或完整会话最终值。

## 表单字段错误契约

- 表单初次呈现保持中性；只有用户提交或执行对应操作后才揭示字段错误。必填字段不得仅依靠禁用提交按钮阻止空值操作。
- 可编辑控件使用 `aria-invalid` 触发统一的 destructive 边框与 ring，并通过 `aria-describedby` 关联 `components/ui/field-error.tsx` 渲染的中文行内错误。一个共享约束只渲染一个 `role="alert"`，相关控件可以共同引用该错误。
- 首次揭示错误时聚焦或展开首个相关控件。用户修改字段后只清除该字段对应错误；结构变化导致服务端字段路径失效时才整体清除旧字段错误。
- 组合选择器通过 `invalid` 与 `ariaDescribedBy` 接口接入相同契约；隐藏文件输入的错误状态同时体现在可见上传触发控件，不能只标记不可见节点。
- Server Action 返回的 `fieldErrors` 由表单映射到具体控件。Task Workbench、Task Composer 和资源计划 mutation runner 允许调用方消费已支持的字段路径；被消费的字段错误不再重复显示为全局 notice，未知路径或非字段错误继续使用中文 toast/notice。
- 客户端字段提示用于即时反馈，不替代 Zod/领域服务在服务端边界的校验、权限检查或状态门禁。

## 结构化日志

- 统一入口为 `lib/logger.ts`，默认输出 JSON line；开发环境可通过 `LOG_FORMAT=pretty` 使用可读格式，`LOG_LEVEL=debug|info|warn|error|silent` 控制级别。
- 标准字段：`timestamp、level、event、requestId、actorOpenId、module、action、entityType、entityId、durationMs、result、errorCode、errorMessage`。排查时优先按 `requestId/event/entityId/eventKey` 串联。
- 日志会自动脱敏 `password、secret、token、cookie、authorization、appSecret、DATABASE_URL` 等字段。不要把完整飞书卡片、请求 cookie、数据库连接串、文件正文或大体量导入内容写进日志。
- 业务可见历史写入对应领域记录；工程排障写结构化日志。两者职责分开，不能用 stdout 日志替代业务审计记录。
- 关键接入点：采购和反馈 action、通知 outbox 入队与收件人级投递、飞书统一传输层、WS/卡片回调、cron、Playwright DB setup、Prisma 连接池错误。
- 事务内 outbox 入队日志使用 `notification.outbox.enqueue_tx.prepared` 和 `result=prepared`，只表示事务中已准备写入；只有事务提交后数据库里的 outbox 行才代表可投递事件。
- 本地和测试验证默认设置 `NOTIFICATION_DELIVERY_DISABLED=true`，只检查 outbox 和日志，不发送真实飞书消息。该开关同时覆盖 outbox drain、飞书群 Webhook、IM 图片/文件素材上传等直连出口；人工调试脚本如确需真实发送或上传，代码必须显式传入禁发 bypass，运行时还必须设置 `CONFIRM_SEND_FEISHU=true`。普通应用进程即使误传 bypass，也会继续被禁发闸拦截。

### 已知框架治理项

- Web 进程中的 `drainNotificationOutboxSoon()` 只提供事务提交后的低延迟、best-effort 触发，不承担可靠调度；项目普通通知的聚合批次还必须等待持久化窗口截止。进程退出、执行失败和积压消息仍由每 5 秒 cron/worker 接管。
- outbox claim 使用查询时的 `status/attempts/lockedUntil` 与可投递时间进行条件更新；收件人外部发送期间定时在同一事务续租父 outbox 与 recipient，所有完成/失败回写继续以最新 `attempts + lockedUntil` fencing，避免旧 worker 覆盖新租约或慢请求触发重复投递。
- channel adapter 必须固化业务 payload 与收件人计划；不要在 outbox 核心或飞书传输层增加业务分支。
- 维护脚本应逐步统一 dry-run/confirm 约定，写操作脚本必须要求显式确认（例如既有 `APPLY_*=true` 或受控 `--apply` 参数）和目标数据库确认；会触达飞书的脚本必须要求 `CONFIRM_SEND_FEISHU=true`，并默认尊重 `NOTIFICATION_DELIVERY_DISABLED=true`。

## 目录结构

```
app/
  actions/          # Server Actions（采购 + 反馈 + 管理）
  api/auth/         # Auth.js 路由
  apply/ orders/    # 采购报销页面
  progress/         # 项目管理总览、Task 工作台、资源时间轴和通知中心
  admin/            # 角色管理
components/         # UI 组件
lib/                # 业务逻辑、权限、飞书、校验
  project-management/ # v2.1 P1-P6 身份、授权、生命周期、资源、通知和审计
prisma/
  schema.prisma     # 数据模型
  seed.ts           # 初始角色 seed
scripts/            # cron、seed/fix 脚本
storage/uploads/    # 私有上传附件（运行时生成）
```

## 认证与统一账号

Auth.js 使用飞书 OAuth。认证配置与完整登录副作用拆分如下：

| 文件 | 用途 |
|------|------|
| `lib/auth.config.ts` | OAuth provider 与 JWT/Session 映射 |
| `lib/auth-edge.ts` | Proxy 使用的轻量 Auth.js 实例 |
| `lib/auth.ts` | 完整 auth；登录时解析统一账号并更新报销 User |

`Account + AccountIdentity` 是两个业务域共同的账号底座；`Person` 承载项目成员资料，`User` 通过唯一、非空 `accountId` 保留采购订单关系。飞书 `unionId` 优先作为 `providerSubject`，无 `unionId` 时使用 `open:<openId>`。身份解析与报销 User 协调在同一事务中按 `accountId → unionId → openId` 查找；`openId` 轮换会更新原 Identity 和 User，候选指向不同账号或重复 Identity 时硬失败并写脱敏审计，不按姓名自动合并。`lib/project-management/identity/index.ts` 保留稳定公共出口；公共身份类型与错误、飞书身份解析、当前 Actor 解析、历史身份回填及共享常量/脱敏 helper 分别位于内部 `identity-types.ts`、`feishu-identity.ts`、`identity-actor.ts`、`identity-backfill.ts` 和 `identity-support.ts`。账号级项目访问禁用字段和 Proxy/Actor gate 已删除；项目可见性与写权限继续由系统角色、TaskMember、`taskReadableWhere` 和各 action 授权规则服务端执行。

订单通过可空的 `PurchaseOrder.reimbursementAccountId` 关联指定报销员的稳定账号；采购人发起报销时必须手动选择有效在职成员，可以选择自己。采购人在待上传凭证或待报销员处理阶段可以更换，服务端以订单版本保护并发，指定结果与领域审计、适用的 outbox 在同一事务写入。附件、上传截图、退回凭证、待办和收件人使用当前指定账号，不按车组角色回退。迁移不自动分配历史订单，历史未指定订单需采购人补选。

`PENDING_APPLICANT_CONFIRM` 表示等待采购人确认款项全部到账。`confirmProcurementByOpenId` 在事务中锁定在职采购人与订单，复核归属、状态、完整凭证及用户确认的金额后，原子写入 `receiptConfirmedAt`、`COMPLETED`、`procurement.receipt.confirmed` 审计及完成通知 outbox。确认结果幂等；采购人可以同时为报销员，其他人（含超管）不能代确认。新迁移不回填历史完成订单的收款时间，详情明确显示历史未记录。

账号与权限后台采用三块职责管理：车组职责、技术组职责以及用户与角色。职责矩阵独立读取全部有效报销角色，不受下方账号列表分页影响；当前成员列表、职责矩阵和管理员账号选择器均只装配 `Person.status=ACTIVE` 的账号，停用人员的历史记录仍可通过既有审计保留。账号列表继续使用服务端筛选和每页 30 条分页。管理员账号选择器及指导老师邮箱更新均使用稳定 `accountId` 定位账号，只允许统一超级管理员调用；邮箱更新和安全审计在同一事务内写入。`REIMBURSEMENT` 范围仅返回已绑定报销 `User` 的账号。空查询使用绑定选择范围的稳定游标，关键词查询在最多 501 个直接/回退候选内按姓名、拼音、`openId`、`unionId` 和邮箱排序并返回前 50 项。页面筛选和选择器共用同一有界模糊匹配实现。

人员与 Task option 查询采用有界两阶段搜索：非空查询在授权 where 内最多读取 501 个直接或回退候选，按 NFKC、前缀、分词前缀、子串、拼音首字母与顺序匹配评分并返回前 50 项；空查询保留绑定 filter hash 的稳定 ID 游标。`option-queries.ts` 保留稳定公共出口和人员查询，Task 查询位于内部 `task-option-queries.ts`，两者共用 `option-query-support.ts` 的候选上限、去重和游标校验。批量 resolver 按输入顺序完整恢复已选 ID 且静默丢弃不可见对象，不再沿用旧 50 项上限。客户端基于 Base UI Combobox，使用 250ms 防抖、scope/filter 缓存和请求序列防止旧响应覆盖。

### 项目／任务／会议匿名名称预览

`proxy.ts` 为匿名普通 GET／HEAD 的 `/progress/projects/[id]`、`/progress/tasks/[id]`、`/progress/meetings/[id]` 设置内部请求标记，Next.js 的 `beforeFiles` 规则将其重写至 `/link-preview/progress/[kind]/[id]`。独立 Node.js Route Handler 返回完整 HTML，不进入进度模块布局、不依赖流式 metadata 或 User-Agent 检测，浏览器保留原地址。列表、`new`、会议模板、编辑、修订、POST／Server Action、RSC／预取及内部预览地址的直接匿名请求继续要求认证；登录态详情仍沿用原页面和服务端权限。

公开查询校验合法 UUID，只选择 Project `name`、Task `title` 或 MeetingRecord `topic`，不加载完整详情。项目／任务要求 `deletedAt: null`，不按状态过滤；会议模型没有软删除字段，所有现存会议均可预览主题。响应提供 title、Open Graph 标签及名称和登录入口，动态文本和属性统一 HTML 转义，回跳仅由原详情路径和查询参数构造；锚点由浏览器脚本补入。响应为 `private, no-store`，携带 `Vary: Cookie` 和 `noindex, nofollow, noarchive`；无效／已删除记录统一 404，查询故障返回中文 503 并记录脱敏结构化错误。预览不写业务记录、不创建通知，无数据库迁移或新增环境变量。

使用框架默认 URL 归一化和相对路径重写，避免 localhost 或 Auth.js 的域名转换引入外部 HTTP 转发。`x-pnx-progress-preview` 标记仅由代理为匿名详情读取请求设置，登录请求会移除客户端携带的标记。Next.js 在代理前隐藏、重写后恢复的 Flight 请求头由预览处理器再次检查，读取名称前即跳转登录；回跳移除框架内部 `_rsc` 参数并保留业务参数。

## 权限

| 模块 | 文件 | 说明 |
|------|------|------|
| 采购 | `lib/permissions.ts` | 服务端角色查询 |
| 采购（客户端） | `lib/permissions-client.ts` | 纯函数，无数据库依赖 |
| 项目管理 | `lib/project-management/authorization` | P1-P6 授权、稳定 action 字符串、状态机操作鉴权和 readableWhere 查询过滤 |
| 统一账号 | `lib/account-authorization.ts` | 统一账号和两个角色域的授权上下文 |
| 账号变更 | `lib/account-management.ts` | 超管复核、事务锁、审计与通知 |

报销配置角色包括 `TEAM_ADMIN`、`TECH_GROUP_ADMIN`、`TEACHER`；`FINANCE` 仅保留历史记录，不再授予或用于订单授权。授权、审批收件人和角色签名回退均通过 `UserRole.accountId` 读取账号当前身份；`UserRole.openId` 仅为只读历史兼容字段。采购逐人审批保存稳定 `accountId` 和审批时 `openId`；订单通过时把所属技术组已通过的组长写入兼容签名字段，验收清单优先按 `accountId` 解析，避免身份轮换后错误回退。车组组长签名继续从当前有效角色读取，不再是采购审批门槛。旧 `UserRole.SUPER_ADMIN` 仅保留撤销历史；统一超级管理员在报销权限 helper 中合成兼容的超管语义。

项目系统角色枚举只包含全局 `SUPER_ADMINISTRATOR` 和全局 `PROJECT_ADMINISTRATOR`，二者在项目业务中统一视为全局管理员。`GROUP_LEADER` 与旧 `SYSTEM_ADMINISTRATOR/TEAM_ADMINISTRATOR/RESOURCE_MANAGER/AUDITOR` 的已撤销事实只保存在 append-only `DomainAuditEvent`，账号历史页仍可查询；运行时表、Prisma 类型、授权与账号管理输入均不再接受旧角色。该退役不影响采购报销独立的 `TEAM_ADMIN/TECH_GROUP_ADMIN`。审批提交和全局角色撤销共用全局事务 advisory lock；存在 Task 数据时，账号后台不得撤销最后一名具有 default tenant 非空飞书 `openId` 的全局管理员，审批提交会在事务内重复校验，否则业务状态与通知全部回滚。数据库永久延迟约束覆盖 Task 首次创建、账号删除、全局角色与飞书身份，防止绕过应用层或部署窗口中的并发写入破坏同一不变量。

Task 成员角色枚举只包含 `OWNER` 和 `PARTICIPANT`。同一 Person 在同一 Task 中最多一个有效角色，一个 Task 可以有多名 Owner；`DRAFT` 可为空或只有 Participant，激活门禁要求至少一名 `Person.status=ACTIVE` 的 Owner。ACTIVE 成员整包替换要求保留至少一个 OWNER 角色；新增成员必须为活跃 Person，但允许保留既有停用成员的历史关系。整包成员替换先锁 Task，并在同一事务维护成员历史、乐观锁、审计和通知。Task 关联 Segment 的所有用户写路径先锁关联 Task、再按稳定顺序锁 Segment，并基于锁后的成员快照复核操作者权限和 Segment 持有人成员关系，避免 Owner 被并发降级后继续使用旧权限。已结束的 `LEAD/MEMBER/REVIEWER/VIEWER` 事实仅保存在 append-only `DomainAuditEvent`，不再参与运行时成员读取或 Composer 恢复。Work Segment 不再保存工作职责，也不关联 Task Node。

所有已登录统一账号都可读取全部未删除 Task、计划、验收、Task 审计和完整 Work Segment；只有 `Person.status=ACTIVE` 的账号可创建合法组织范围的 Task。创建者不会自动写入 `TaskMember`；当且仅当 Task 仍为 `DRAFT` 且 `createdByAccountId` 与当前账号一致时，授权层允许创建者编辑元数据、管理成员、激活和删除草稿，激活后该例外立即失效。账号模型不再提供项目访问启用/禁用状态。非成员只有读取权，Participant 可编辑 Task/计划、提交验收与 Revision 并管理自己的关联 Segment，Owner 另可管理成员、Task 状态、任意未生效 Revision 和该 Task 全部 Segment，全局管理员拥有全部项目写权限。停用账号的 capability 统一降为只读，所有 capability 由服务端计算，终态、关联和状态机校验不因全员可见而放宽。

## 数据模型

### 采购报销

| 模型 | 说明 |
|------|------|
| `User` | 采购报销资料，通过 `accountId` 关联统一账号 |
| `UserRole` | 报销角色分配、范围及授予/撤销历史 |
| `PurchaseOrder` | 采购主单；分别记录采购通过、报销发起/关闭时间和关闭人/原因 |
| `PurchaseApproval` | 每轮采购提交时的全局在职技术组组长快照及逐人通过记录，旧轮次保留 |
| `PurchaseItem` | 明细（含购买链接，以及加工费参考图片路径集合与旧单图兼容字段） |
| `ProcurementBudgetPool` | 采购预算池存储行：项目（description）+兵种组+兼容技术方向+周期唯一；业务读取按兵种组+周期汇总，技术方向仅兼容历史数据 |

提交采购时，订单、明细、本轮全部在职技术组组长快照和通知 outbox 同一事务写入；没有可用组长或其默认租户飞书身份缺失时整单回滚。撤回或退回草稿后重提会增加审批轮次，旧逐人记录保留。组长撤权后不能继续审批原轮次；可退回草稿后重提以更新名单。老师通过只进入 `PURCHASE_APPROVED`，申请人主动发起报销才进入既有 `PENDING_APPLICANT_DOCS` 上传链路。报销关闭是独立终态，不改变采购审批结果。`purchaseApprovedAt` 是一个自然月催办起算点；`lastReminderAt` 记录每日提醒入队时间。

**采购明细 Excel 导入**（`lib/import-procurement-items.ts`）：采购申请页支持从 Excel 导入条目，列包括物品名称、规格、种类、采购链接、加工商、数量、行总价。加工费条目导入后仍需手动上传图片；每条加工费明细最多保留 9 张参考图，单次新增图片总量不超过 50MB。

新建采购申请会先使用预分配的订单 ID 安全写入全部图片；文件准备完成后，订单、明细、最终状态与提交 outbox 才在单一事务中创建。`PurchaseItem.referenceImagePaths` 以 JSON 数组保存有序多图路径，迁移会把非空旧 `referenceImagePath` 回填为单元素数组；读取仍使用旧字段回退，新写入同步首图到旧字段以兼容既有消费者。草稿更新同样先完整暂存新图片，再以页面读取到的 `updatedAt` 做乐观版本校验，并在单一事务替换订单与明细；沿用旧图片时服务端要求每条提交路径来自当前订单现有明细，且对应 `FileAsset` 的 `orderId/kind` 匹配。文件准备阶段不会暴露中间业务状态，同一条目第二张文件失败或数据库事务失败时会清理本次暂存文件，成功后再补偿清理被移除或替换的图片。MIME 内容识别位于 `upload-mime.ts`，原子文件替换、资产登记及失败恢复位于 `upload-asset-writer.ts`，`file-upload.ts` 只保留领域上传包装和稳定公共入口。通用上传补偿会执行两次即时幂等清理；持续失败时在 `FileAsset.cleanupRequestedAt/cleanupNextRunAt` 留下持久化任务，由 cron 每 10 分钟继续重试，避免事务失败、附件替换、管理员删除或生成文档注册失败后静默遗留文件。同一任务还会处理超过一小时的 `.tmp-*`/`.bak-*`：临时文件删除，备份在主文件缺失时恢复、主文件存在时清理。签名等固定路径资产覆盖注册失败时不会复用删除资产任务，而是把失败的新文件隔离为 `.tmp-cleanup-*`，通过绑定原 `FileAsset.writeGeneration` 的 `.restore-bak-*` 标记即时或由 cron 恢复旧文件，并保留原权限元数据；后续成功覆盖会推进写入代次，使旧恢复标记只能清理、不能回滚新文件。

采购订单文件使用 `类型-订单号-三位递增号.扩展名`，类型为 `item-ref`、`item-photo`、`invoice`、`list`、`screenshot`；`ProcurementFileSequence` 以订单 ID 和类型为键原子保留编号，失败写入可能留下编号空缺，但删除或并发上传不会复用旧路径。新建订单在暂存参考图片前取得候选订单号；订单号唯一冲突时清理本次暂存图片，再以新订单号重试。主文件仍存于订单 ID 目录，`FileAsset` 和服务端权限判定保持不变；旧时间戳文件名无需迁移。该计数表允许订单提交前写入，所以不设置订单外键；创建失败和管理员删单会清理计数行。

`20261201100000_close_reimbursement_spend_choice` 增加 `PurchaseOrder.reimbursementClosedCountsAsCompleted`。关闭报销时必须选择是否计入支出。只有选择计入的关闭订单才纳入支出汇总、已完成统计和预算已使用金额。历史关闭订单默认 `false`，保留关闭状态和历史记录。

**预算池**（`lib/procurement-budget.ts`、`lib/procurement-budget-alerts.ts`）：

- 超级管理员在 `/admin/budget-pools` 通过 Excel 导入预算（项目、兵种组、预算、周期默认 2026，兼容旧“车组”表头）；每行一个项目，同一兵种组可有多个项目；仅「项目+兵种组+周期」完全相同才合并预算。新导入行的兼容 `techGroup` 固定为空，单次最多 300 行，支持追加或覆盖同周期数据。导入按周期排序获取事务级 advisory lock，覆盖删除与 upsert 保持在同一事务，防止并发覆盖交错或多周期导入死锁
- 已使用金额按同一兵种组的订单 `totalPrice` 求和，排除草稿、驳回和选择不计支出的关闭订单。预算、使用率和后台列表均按「兵种组+周期」汇总。旧数据中不同技术方向的行仍保留。同一项目出现新空技术方向规范行后，计算只采用规范行，避免追加导入重复累计。其他仅有旧行的项目继续按兵种组合并，项目只作为组内说明列出。

#### 重装车组合并

`20261130100000_merge_heavy_team` 将英雄、工程的全部订单与任务归入重装；订单状态、审批记录和业务时间保留，新增迁移审计记录原车组，任务版本递增以拒绝过期编辑。采购有效角色先保留为已撤销历史，再按账号与角色去重授予重装权限；已撤销记录及项目历史角色不改写。项目当前权限为全局角色，不新增组级角色。预算行保留金额、阈值与技术方向兼容关系，项目名追加原组名避免唯一键冲突和旧预算被覆盖。迁移不创建或改写通知。

### 物资管理

`20260914110000_add_material_pairs` 为 `Material` 增加不可变的可空 `pairKey`；既有物资保持非配套。一次配套登记为每个序号创建两条共享 `pairKey` 的物资记录，两类物资可分别设置名称、单价和技术组。扫码事务按 ID 排序锁定整套记录，再统一检查删除、占用和领用人状态；领用或归还为两件分别写 `MaterialLoan` 与领域审计，并使用相同业务时间。归还上传的一张整套照片保存为两份受保护文件，分别绑定两条领用历史；任一文件或数据库写入失败都会补偿文件并回滚整套状态。删除同样锁定并软删除整套，不允许拆分配套关系。

`20260913220000_add_material_soft_delete` 为 `Material` 增加可空 `deletedAt`，既有记录默认未删除，无数据重写或历史清理。删除事务按 `Person` 行锁、`account-permissions:<accountId>` 权限 advisory lock、`Material` 行锁的顺序执行，取得权限锁后重新读取在职状态和角色，只允许登记人或全局 `SUPER_ADMINISTRATOR`，并拒绝存在活跃领用的物资。删除与 `material.deleted` 审计在同一事务内提交；重复删除不重复写审计。台账与计数只读未删除物资，扫码查询、归还预检和扫码写入均拒绝已删除记录（包括旧幂等请求），历史详情保留但隐藏二维码和打印操作。删除不发通知、不清理历史或照片。部署须先执行迁移再启动新应用；迁移只在官方 runner 的隔离测试库中自动验证，不自动迁移日常开发数据库。

物资详情的 D110 系列打印是纯客户端集成：`@mmote/niimbluelib` 的 `NiimbotSerialClient` 通过 Web Serial 以 115200 波特率连接浏览器所在电脑的 USB 串口，读取并校验型号为 D110 或 D110_M 后，根据设备协商结果选择 `D110`、`B1`（D110_M）或 `D110M_V4` 打印任务，发送由 Canvas 生成的 240×96 单色标签。服务器不代理串口、不保存设备授权，也不需要部署本地打印服务。Web Serial 只在安全上下文开放，因此局域网部署必须使用 HTTPS。

| 模型 | 说明 |
|------|------|
| `Material` | 物资台账；保存名称、精确到分的 `DECIMAL(12,2)` 价格、技术组、登记账号及长期稳定的 UUID 二维码标识 |
| `MaterialLoan` | 一次领用周期；保存领用账号、领用/归还时间、两次操作的幂等键，以及当前仍保留的归还照片路径和清理时间 |

`/materials/scan/[qrToken]` 的 GET 只读取状态并显示确认页，写入由 Server Action 完成。所有写操作先在事务内锁定并复核操作者仍为在职 `Person`；扫码再以 `SELECT ... FOR UPDATE` 锁定 `Material`，根据页面携带的预期活跃领用记录执行 `CHECKOUT` 或 `RETURN`。其他用户占用时拒绝领用，归还只允许当前领用账号，并要求提交通过声明类型、文件头和 8MB 上限校验的现场照片。

`20260908120000_add_material_management` 安装名称、金额和技术组约束、每件物资最多一条活跃领用的部分唯一索引、二维码/登记身份不可变触发器，以及只允许一次“未归还→已归还”更新且禁止删除的领用历史触发器。操作幂等键防止请求重放，预期状态防止双击或多标签页把一次操作解释为反向状态转换；登记、领用和归还分别写入 append-only `DomainAuditEvent`，不创建站内通知、飞书消息或 notification outbox。

`20260910120000_add_material_return_photos` 增加受保护的 `MATERIAL_RETURN_PHOTO` 文件资产和领用记录照片引用，并收窄历史触发器：首次归还必须同时写入照片；记录归还后只允许下一次领用把该照片引用清空并写入 `returnPhotoClearedAt`，其他历史字段仍不可修改。新领用、旧照片解关联和持久化清理标记位于同一事务；提交后立即删除物理文件，失败时复用 `FileAsset` 清理队列重试。清理后的路径立即失去访问权限，历史中的人员和时间不删除。

`20260910130000_enforce_material_return_photo_lifecycle` 以前向 `CHECK` 约束阻止绕过应用写入新的无照片归还记录，并约束照片清理时间只能出现在已归还且照片引用已解除的记录上；第一项约束使用 `NOT VALID` 保留迁移前既有归还历史。

二维码图片由详情页使用固定 `qrToken` 和经过 `APP_ALLOWED_ORIGINS` 校验的当前站点 origin 在浏览器本地生成；数据库标识不随物资状态改变。生产粘贴前应从正式域名访问详情并下载，避免把 localhost 或临时内网地址印入二维码。

### 全局关键时间点

`GlobalTimeMarker` 保存名称、`TIMESTAMPTZ` 时间、软删除时间和更新时间，`20260816120000_add_global_time_markers` 同时安装名称非空、时间有限值约束及活跃时间排序索引。`lib/project-management/global-time-markers.ts` 只允许统一超级管理员保存：输入最多 200 项，名称 1–100 字；事务先获取固定 advisory lock，再复核角色和集合版本，最后原子完成新增、更新、软删除和逐项 `DomainAuditEvent`。相同目标快照可幂等重放，版本冲突不会覆盖其他管理员的修改。该领域不写站内通知、飞书消息或 notification outbox。

所有内容驱动 TimeCanvas DTO 都包含活跃关键时间点。查询把它们并入内容和可导航范围及 `rowPageKey`，但默认中心只依据业务 Segment/Current Plan；Task Composer 由服务端直接注入同一 DTO。逻辑可视窗口统一限制为最多三年，避免极远时间点制造超宽 Canvas。业务画布不创建独立关键点行，即使业务行为空也只在时间内容区显示名称胶囊及对应竖线，精确时间保留在悬浮提示和无障碍文本中；密集点使用可聚焦的计数入口，详情弹层可选择具体点重新显示。管理员画布与业务画布共用同一个 `TimeAxis`、空内容区和全局关键点层，不再渲染管理员专用时间条；管理员内容区保留原有 92px 紧凑高度、底色和左侧固定遮挡，复用 `TimeGrid` 显示上海日期网格及周末底色，`TodayLine` 与日期轴红线对齐并在关键点上方贯穿；共享关键点层继续显示精确时间并支持拖动，拖动按上海自然日吸附并保留时分，精确时间也可由表单编辑。保存 pending 时表单与拖动同时禁用；集合冲突会显式读取最新快照但保留本地草稿，站内链接、浏览器历史和离页均受未保存保护。
- 使用率首次达到 70%、80%、90%、100% 时向对应兵种组组长发送飞书私信；事件键按兵种组+周期+阈值去重。规范预算行直接保存最近阈值；仅有旧技术方向行时，从已持久化的兵种组级 outbox 事件键恢复最近已提醒阈值，避免重复入队
- 采购看板 `/procurement/dashboard` 每个兵种组只展示一栏，在组名后列出项目并汇总当前筛选下的预算池总量；只按兵种组筛选，不再提供技术方向筛选

**状态机：**

```
DRAFT → MANAGEMENT_REVIEW → TEACHER_REVIEW → PURCHASE_APPROVED → PENDING_APPLICANT_DOCS
      → PENDING_FINANCE_REVIEW → PENDING_APPLICANT_CONFIRM（待采购人确认收款）→ COMPLETED
```

`lib/procurement-order-draft.ts` 在事务中复核在职采购人、订单状态及 `updatedAt`，将首次提交凭证前的订单撤回 `DRAFT`，清除本轮审批结果、采购通过时间、报销发起时间、报销员及催办计时，写入 `procurement.order.withdrawn` 审计。`PENDING_APPLICANT_DOCS` 若有退回时间或报销附件则不可整单撤回。草稿不计入支出和预算已用额。重提沿用原单号并增加审批轮次；网页和飞书审批按 `statusEnteredAt` 识别当前环节。

状态变更与审批逻辑在 `app/actions/updateOrderStatus.ts`、`approveManagementReview.ts` 等。

### 项目管理

旧项目管理专用模型和开发数据已通过 migration 删除。新 Project 不是旧模型恢复：它不包含 Project Stage、周报或旧审批角色；当前风险、评论和近期动态使用下述统一账号与领域审计实现，不复用旧表。

当前项目管理数据模型还包括 `Project`、`ProjectMember`、`ProjectEstablishmentRequest` 和 `ProjectEstablishmentRequestedTask`。`Task.projectId` 可空且最多指向一个 Project；有效 Project 成员和单一待审批轮次由 PostgreSQL partial unique index 保证。Project 删除使用 `deletedAt` 软删除，并在同一事务清空关联 Task 的 `projectId`。

Project 结束规则由共享领域策略统一定义。只有 `DRAFT` 和 `ACTIVE` 的未删除关联 Task 会阻止 ACTIVE Project 结束；空 Project 以及仅包含 `COMPLETED/FAILED/CANCELLED/TIMEOUT/ARCHIVED` Task 的 Project 均可结束。详情查询单独返回精确阻塞数量和最多 10 条阻塞明细，不能用“Task 总数减已完成数”推导；详情完成进度的分子只统计 `COMPLETED`，分母为全部未删除 Task 减去 `CANCELLED`，原始 Task 总数的语义不变。结束事务仍同时执行权限、乐观锁、待审批立项校验，并原子写 Project 状态、领域审计、站内通知和通知 outbox。

`RiskRecord` 和 `Comment` 分别是风险与评论的多目标事实表。两表都有可空 `projectId/taskId`，PostgreSQL XOR 检查约束保证恰好一个目标；外键均为 `Restrict`。风险允许同一目标多条 `ACTIVE`，状态只能由 `ACTIVE` 条件更新为 `RESOLVED`，数据库同时约束解决人、说明和时间的一致性。评论不编辑、不恢复，删除只写 `deletedAt/deletedBy*` 软删除字段并由一致性约束保护。Account 外键和姓名快照保留可解释历史，Person 外键允许为空。

风险与评论 mutation 位于 `lib/project-management/application/collaboration-service.ts`：事务内重新读取系统角色、锁定目标或记录、执行状态和成员权限、写业务表与 `DomainAuditEvent`。风险提出/解决和评论发布在同一事务写站内通知及 `channel=project-management` outbox；评论删除不通知。Project/Task 负责人、参与人和两类全局管理员可操作其直接风险；Project 成员不会继承下属 Task 风险权限。所有已登录用户可评论，只有全局管理员可删除。协作查询继续由 `lib/project-management/queries/collaboration-queries.ts` 提供稳定公共出口，风险、评论和近期动态分页分别位于内部 `collaboration-risk-queries.ts`、`collaboration-comment-queries.ts` 和 `collaboration-activity-queries.ts`，并共用 `collaboration-query-support.ts` 的目标可见性与时间游标逻辑。

近期动态只读取 `DomainAuditEvent`。白名单 formatter 返回中文标题和有界字段摘要，不把 raw `before/after` 中的内部 ID、hash、锁版本或未知 action 下发浏览器；DTO 只保留分页去重与安全详情链接需要的记录 ID/路径。筛选、`createdAt + id` 游标和 20 条分页均在服务端执行；Revision、Milestone、Terminal 和人员投入名称通过当前页最多 20 条事件的有界批量查询装配。所有新 Task 审计在统一审计写入函数中固化事件发生时的 `projectId`；Task 加入、移出或移动事件以 `before/after.projectId` 支持两个 Project 查询。既有缺少 `projectId` 的普通 Task 审计不回填，也不进入 Project 动态。客户端每 5 秒查询最新可见审计版本 token，隐藏页面暂停，恢复可见立即检查，并用请求序号防止旧结果覆盖。

Project 详情查询在 Project 可见性校验后，按 `DRAFT`、`ACTIVE`、所有终态三个状态组读取全部未删除 Task，组内使用 `updatedAt desc, id asc`。查询加载这些 Task 的 Current Plan Start、Milestone、Revision 与 Terminal，服务端序列化后由详情页按七种精确状态建立可折叠表格；仅存在数据的状态渲染分组，默认只展开并选择 `ACTIVE`，组级复选框支持全选、全不选和部分选择，表头显示“已展示数量/组内总数”。折叠状态与计划轨道选择相互独立，选择仅是页面内表现状态；显式 `focus` 深链会额外显示并展开目标 Task 的状态组。TimeCanvas 的只读 Task 计划行由当前选择派生，人员行、Segment 查询范围和 Project/Task 成员全集不随选择收窄；客户端仍不能提交任意 Task ID 扩大服务端计划范围。全部计划共同受 5,000 节点上限约束；超限时保留 Project 与 Task 分组、停止向客户端下发节点正文、禁用计划显示控件，并在时间线区显示明确错误，不能静默截断。立项轮次和领域审计继续保存，详情 UI 不恢复历史卡片；`PENDING_APPROVAL` 时根据 `pendingRequestId` 从现有请求 DTO 选择当前轮，展示轮次、提交人、提交时间和有序的请求 Task 及其中文状态，空 Task 请求显示明确空状态。概览上的 `#establishment` 锚点继续承接待办和通知深链。Project 查询继续由 `lib/project-management/queries/project-queries.ts` 提供稳定公共出口；列表、详情/时间线定位与 Project option 查询分别位于内部 `project-list-queries.ts`、`project-detail-queries.ts` 和 `project-option-queries.ts`，列表与详情共用 `project-query-support.ts` 的时间戳游标实现。

Project 写入继续由 `lib/project-management/application/project-service.ts` 提供稳定公共出口。立项提交、重提和审批事务位于内部 `project-establishment-commands.ts`，元数据更新、结束和删除事务位于 `project-maintenance-commands.ts`，Task 归属变更及成员同步位于 `project-task-membership.ts`；共享锁、锁后读取、授权资源和乐观锁守卫集中在 `project-command-context.ts`，头像补偿与成员替换集中在 `project-edit-support.ts`。该拆分不改变事务闭包、跨聚合锁和行锁顺序、幂等键、状态校验、Prisma 写入、审计或通知事件。

P2/P3 已补齐 Task 计划生命周期的服务端闭环。`lib/project-management/application/lifecycle-service.ts` 只保留稳定公共出口，Task 草稿/激活、Revision、Milestone Review 与 Termination 的完整事务分别位于独立命令模块；`revision-commands.ts` 保留五个公开事务编排，审批生效、审批通知撤销、锁后加载及基线/时间/结构守卫位于内部 `revision-command-support.ts`。`termination-commands.ts` 保留提交、审批及结果 DTO 的稳定公共出口，完整的提交事务、审批事务和共用状态校验分别位于内部 `termination-submit-command.ts`、`termination-review-command.ts` 和 `termination-command-support.ts`。共享行锁、锁后可见性、Current Plan 读取、节点推进、计划哈希/审计和通知收件人解析位于内部领域模块。查询侧由 `task-lifecycle-queries.ts` 保留生命周期历史与稳定公共出口，Revision Composer 的候选及编辑记录读取位于内部 `task-revision-queries.ts`。Task 基础查询继续由 `task-queries.ts` 提供稳定公共出口；列表、工作区和公共 DTO 类型分别位于内部 `task-list-queries.ts`、`task-workspace-queries.ts` 和 `task-query-types.ts`。外部入口仍为 `app/actions/project-management/{tasks,plans,revisions,milestones,terminations}.ts` 和 `lib/project-management/queries/task-queries.ts`：

Task 工作台客户端由 `task-workbench.tsx` 统一协调 action 执行、锁版本、审批门禁、全局反馈和编辑状态；`task-detail-timeline.tsx` 独立负责节点导航、Revision 历史按需读取及候选/历史计划的只读 presentation overlay；`task-node-details.tsx` 聚合选中节点、Revision 候选、Milestone 验收及终点审批面板，仍通过父协调器提供的 `runAction` 更新全局状态。Composer 编辑器只编辑 Start 与 Milestone，排序后的最后一个 Milestone 仅在提交映射为后端 Termination，加载时再反向还原为终点 Milestone；终点 Milestone 不显示普通验收要求。工作台与节点面板共用 `task-workbench-fields.tsx` 的基础展示字段，并共享 `lib/project-management/labels.ts` 的 Revision 状态文案，避免 Project 与 Task 时间线各自维护同一映射。

Revision 候选自身及后缀中的 Milestone 与 Termination 必须保持 `PENDING`，且只能归属于当前候选 Plan；基础 Plan 的未完成节点、Historical Plan 中已 `REVISED` 的节点或 ABANDONED 候选中已 `CANCELLED` 的节点即使伪装为 `isCarryForward=false`，Workspace 与批准事务也会按结构异常拒绝。

- Task 草稿创建在事务中写入 `Task(status=DRAFT)`、初始 `TaskPlanVersion(status=CURRENT, activatedAt=null)`、`0–200` 个有序 Milestone、末尾 Termination、显式选择的成员、审计，以及有成员时的站内通知和 `channel=project-management` outbox；Start 固定由 `plannedStartAt` 表示，Terminal 持久化 trim 后 `1–200` 字符的名称（默认 `Terminal`）。Start、每个 Milestone 与 Terminal 时间必须严格递增，不接受同刻。`TaskPlanVersion.idempotencyKey` 与带版本前缀的 `creationRequestHash` 支持同账号请求幂等和 payload 冲突检测；读取无前缀历史 hash 时兼容旧版“创建者归一化为 Owner”语义，但新写入不再隐式增加或改写创建者成员关系。只有绑定活跃 `Person` 的统一账号可以创建，所有显式新增成员也必须是活跃 Person。模板成员只复制 Owner/Participant，人员冲突时 Owner 优先，模板计划继续复制 Terminal 名称并按新时间规则重新校验。
- `activateTask` 锁定 Task 行，校验 Draft 状态、草稿创建者/Owner/全局管理员权限、`expectedLockVersion`、计划开始时间不晚于事务内服务端激活时间、至少一名状态为 `ACTIVE` 的有效 OWNER、合法计划、末尾 Termination 和连续序号后递增 `lockVersion`。该规则只作用于新的 DRAFT → ACTIVE 转换，不追溯历史 Task；激活后草稿创建者特权立即失效。存在 Milestone 时把首个 Milestone 置为 `ACTIVE` 并写入 `activeMilestoneNodeId`；零 Milestone 时直接激活 Terminal，`activeMilestoneNodeId` 保持 `null`，审计、工作台和通知以 Terminal 名称表示实际活动节点。
- `deleteTaskDraft` 允许草稿创建者、Task Owner 或全局管理员对 `DRAFT` 执行，在 Task 行锁内复核权限、未激活状态和 `expectedLockVersion`，递增锁版本并写入 `deletedAt`。删除保留 Task、计划、成员及审计历史，但所有未删除 Task 查询和直达路由不再返回该草稿。
- Revision 只允许基于当前 Current Plan 和匹配的 `RevisionNode.baseTaskLockVersion` 创建。`revisionAt` 由首次成功创建事务在 Task 行锁与幂等重放检查后采样一次服务端时间，供落库、摘要和审计共同使用；创建和重提的输入 schema 均剥离客户端传入的 `revisionAt`，重提及批准保留数据库原值。创建请求哈希不再包含客户端时间；旧版含时间的哈希使用记录中已保存的时间进行兼容核对，其他内容变化仍拒绝幂等重放。既有记录的时间保留，不进行回填；它不形成阶段、不参与 Milestone 严格递增，也不能关联 Segment。目标计划固定沿用 Current Start，自动保留全部已完成 Milestone 和已生效 Revision，并重建全部未完成 Milestone 与 Termination。创建即为 `PENDING_APPROVAL`；被驳回记录保留候选计划，修改时递增 `reviewRound` 并直接重新送审，不存在 `DRAFT` Revision 或单独 submit。每个 Task 只允许一个 `status=DRAFT` 的 Revision 候选计划。Participant 可管理自己创建的未生效 Revision，Owner/全局管理员可管理该 Task 任意未生效 Revision。只有全局管理员批准后才原子历史化旧 Current、启用新 Current 并标记被替换节点为 `REVISED`；Segment 仅关联 Task，因此无需关联失效或重关联流程。Task Workspace 在审批门禁唯一指向 `PENDING_APPROVAL` Revision 时，使用 `taskId + revisionNodeId` 精确读取关联的 `DRAFT` 目标 Plan，并复核基础 Plan、Task 锁版本、目标 Plan 的 Task/Revision/baseVersion 归属、节点 Task 归属、未删除状态及计划结构；通过后才把序列化候选正文下发给已有 `task.view` 读者。查询和批准事务共用纯领域结构校验：Start 必须与基线完全一致；候选前缀必须按顺序且以 `isCarryForward=true` 精确包含基线内全部已完成 Milestone 和已生效 Revision；当前待审批 Revision 必须唯一、非沿用并紧随前缀；其后只允许非沿用 Milestone 和唯一的末尾 Termination，禁止混入其他 Revision。候选以只读、琥珀色状态 anchor 自动插在 Current Plan 后；关联、基线或结构异常只返回有界中文原因，页面不下发候选正文且禁用批准，驳回和取消仍沿用原权限与服务端状态机。批准事务在 Task 行锁内再次校验目标 Plan 的 Task/Revision/baseVersion 及节点归属，直接调用 action 也不能绕过页面门禁。批准、驳回或取消使审批门禁离开待处理后，候选 overlay 立即消失；批准刷新后目标 Plan 成为 Current。该比较完全复用现有 `RevisionNode`、`TaskPlanVersion` 和 `PlanVersionNode`，不修改数据库。Task 工作台对 Current Plan 中的已生效 Revision 提供独立历史开关；专用查询使用 `taskId + revisionNodeId` 复核 `plan.view_history`、Current Plan 节点归属和基础 Plan 的 Task 归属，客户端首次勾选时按需读取 `basePlanVersion` 并缓存。选中的基础 Plan 以带唯一前缀的只读 Plan 行和中性历史状态 anchor 插在候选 Plan 后、人员投入前，不把后来变化的 `TaskNode.status` 表述为 Revision 当时的执行状态，也不复制 Segment。候选与历史行仅作为最终 `TimeCanvas` 的 `presentationOverlay` 合并，权威 `initialModel`、数据块缓存、`rowPageKey`、Inspector 状态及服务端数据查询范围均保持不变；overlay 更新不会关闭已打开的投入详情或覆盖未保存输入。对比范围默认仍以 Current Plan 为中心裁剪到三年窗口；“最早内容 / 最新内容”只在客户端重定位 presentation 窗口，既不把对比中心或缩放写入权威 URL，也不为远期对比端点请求人员投入数据。外部节点聚焦、center 更新、浏览器前进后退或移除对应历史 overlay 会先退出对比窗口，再恢复权威中心。
- Milestone Review 允许 OWNER/PARTICIPANT/全局管理员提交 TEXT/LINK 证据；FILE 证据当前返回中文校验错误。Termination Review 允许相同提交角色送审拟定 outcome、reason 和 summary，不新增证据。只有两类全局管理员可以通过、驳回或要求修订两类 Review，并允许自审。Milestone 通过后推进节点；Terminal 只有通过后才结束 Task。驳回和要求修订均保留历史、释放门禁并允许调用方使用新 `idempotencyKey` 修改后重提。Task Workspace 保持轻量；待审批 `currentOnly` 查询使用既有有序 Evidence DTO，工作台在提交人和时间后渲染本轮材料，并与已完成 Milestone 材料共用安全展示：TEXT 保留换行，LINK 仅允许 HTTP/HTTPS，历史 FILE 和不安全链接降级为不可查看，空证据显示明确提示。用户选中已完成 Milestone 时，会通过重新校验 Task 可见性和 Current Plan 节点归属的详情查询，按需读取 `MilestoneNode.completedAt` 及最终未撤销通过轮次的有序 Evidence；已完成 Terminal 直接使用 Workspace 中的 `confirmedAt/outcome/reason/summary` 展示实际结束事实。历史计划/版本比较 DTO 不扩充材料正文。
- `lib/project-management/task-approval-gate.ts` 统一查询未撤出的 `PENDING` Milestone Review、`PENDING_APPROVAL` Revision 与 `PENDING` Termination Review，并返回空闲、单条占用或多条冲突。创建/重新送审 Revision、提交 Milestone 或 Terminal 都先在事务内通过 `lockTaskTx` 锁定同一 Task 行，处理幂等重放后再检查门禁，因此跨类型并发只会有一个写入成功。审批通过、驳回、要求修订、取消或撤出在原事务内离开待处理状态，自动释放门禁；门禁拒绝不写审计、通知、证据、计划或 Task 锁版本。
- Termination 申请待审批期间 Task、Terminal 和 `lockVersion` 保持不变。批准时在同一事务把申请的 outcome、reason、summary 写入 `TerminationNode`，把审批人写入 `confirmedByAccountId`，完成 Terminal、取消未完成节点、递增 Task `lockVersion` 并写入终态。`SUCCESS` 在提交和批准时都要求所有前置 Milestone 已完成；`FAILED/CANCELLED/TIMEOUT` 可提前申请但必须填写原因。相同申请键幂等重放，新的轮次使用新记录和新键。
- `task-queries.ts` 保留 Task 列表、Workspace 与 Pending Revision 门禁编排，并继续作为稳定查询 facade；计划版本读取模型、完成证据、Revision 基线、历史列表和版本比较集中在内部 `task-plan-queries.ts`。查询 facade 的 `getTaskWorkspace`、`getPlanVersion`、`getRevisionBasePlan`、`listTaskPlanVersions` 和 `comparePlanVersions` 都通过 `taskReadableWhere(actor)` 限定 `deletedAt=null`；所有已登录统一账号共享读取范围，但删除对象仍不能通过显式 ID 枚举。`getRevisionBasePlan` 还要求目标是该 Task Current Plan 中的已生效 Revision，并显式执行 `plan.view_history` 授权。
- Task mutation 公共边界只保留 `updateTaskDraft` 与 `updateActiveTask`。Draft 入口在一个事务内锁定 Task 与节点关联、刷新操作者权限，复核 DRAFT、初始未激活 v1 Current Plan、`planVersionId`、`expectedLockVersion`、组织范围、关联 Task、可选成员和 Segment 引用约束，再整体写入元数据、可选成员和完整计划，重算 `snapshotHash`，只递增一次 Task `lockVersion` 并追加一条 `pm.task.draft.update` 审计。Participant 请求必须省略 `members`，事务保留权威成员；伪造成员字段由服务端拒绝。Active 入口在同一事务差异更新元数据与成员，保持成员通知、审计和 outbox 原子性。旧 metadata/member/plan 独立 action、service 与 validation 已删除。
- Task mutation 的计划记录/差异审计、锁后授权上下文、成员约束与写入、元数据审计与通知、Active 成员通知解析已经独立；各命令模块共用同一 Prisma 审计 JSON 转换。默认飞书租户身份选择和 Task 授权资源构造由项目管理共享模块提供。`task-mutation-service.ts` 仍负责 Draft/Active 两个公共入口及事务协调，各写操作仍只有原来的一层事务，锁顺序、幂等键、审计与 outbox 原子性不变。
- Draft 计划整包写入接受 `0–200` 个 Milestone，只接受当前计划已有 `nodeId`；新节点必须使用稳定 `clientKey`，随机或外部 `nodeId` 统一返回 `ASSOCIATION_INVALID`。计划写入的公开时间边界只接受带 `Z`/offset 的 string，内部解析后才使用 `Date`，新建和草稿计划的 Start/Milestone/Terminal 必须严格递增。计划审计不复制 goal、criteria、reviewRequirements 或 businessDescription 正文，只记录 before/after snapshot hash、planned start、节点数、Terminal 名称变化，以及有界的 retained/added/removed/reordered ID/type 和字段名变化统计。新 Task、激活、新 Revision 目标及 Revision apply 均严格要求固定的 `plannedStartAt` 和合法 chronology；既有只读或 Active Current Plan 的旧同刻/乱序数据不被迁移自动改写，但新 Draft 保存、模板副本或 Revision 目标的可编辑节点必须满足严格时序；已有真实完成记录按下述执行时间承接。Revision 标记时间另行校验为 `[Current Start, Candidate Terminal]`，且不得早于已完成 Milestone 的最大执行时间或上一条已生效 Revision；四类边界均允许相等。候选 Terminal 早于固定的 Revision 发起时间时，返回指向 `termination.plannedAt` 的中文错误，提示调整结束时间。

执行时间由 `domain/node-timeline-time.ts` 统一计算：`COMPLETED` Milestone 使用 `min(expectedCompletedAt, completedAt)`，`COMPLETED` 且 `outcome=SUCCESS` 的 Terminal 使用 `min(plannedAt, confirmedAt)`；缺失或非法实际时间回退计划时间，延期完成不后移。TimeCanvas DTO 保留 `plannedAt`，另返回 `timelineAt`（旧 DTO 缺失时客户端回退 `plannedAt`）；Current/Candidate 轨道、节点导航、内容范围和 focus 定位使用执行时间，历史轨道仍使用原计划字段。阶段带随锚点重新计算，人员投入区间不变。Revision 创建、重提、批准及计划兼容提示使用相同的已完成 Milestone 时间边界；真实完成的历史节点可同刻或早于计划 Start，可编辑后缀仍须晚于 Start 和整个已完成前缀，并严格递增至 Terminal。Revision 自身的 Start/Terminal/上一有效 Revision 边界不变。Composer 的只读承接时间和 Revision 原始 ISO 时间保留完整精度，本地恢复取服务端权威值，不接受客户端改写完成记录。原计划字段、快照哈希算法、审批及审计记录不因前移改写，无需迁移或回填。

`TerminationNode.name` 是 `VARCHAR(200) NOT NULL DEFAULT 'Terminal'` 的计划版本字段，随创建、Draft 替换、Revision、模板复制、查询 DTO、版本差异和有界审计摘要传播。默认名称为 `Terminal` 时计划快照保持旧 canonical 形式；只有自定义名称进入新增 canonical 键，因此既有默认名称计划的 hash 不会全量失效，自定义名称变化会改变快照 hash。

迁移 `20260805120000_single_task_pending_approval` 不改变 Prisma 业务模型。它必须在应用写入和通知 worker 均停止的维护窗口执行，并在单个显式事务中撤出全部当前 Task 待审批：Milestone 保留 `PENDING` 历史并写 `revokedAt/revokeReason`，Revision 转为 `CANCELLED`、候选计划转为 `ABANDONED`、候选计划内非承接且未完成节点转为 `CANCELLED`；Current Plan、正式时间线与 Task `lockVersion` 不变。迁移同时用确定性 ID 写 `source=MIGRATION` 审计，冻结对应可重试 outbox 和未完成 recipient，将相关未读站内通知标记为已读，并在提交前断言待审批总数为零。采购、报销、投入确认和关联复核表不在操作范围内。

迁移 `20260805115000_prepare_work_segment_role_node_removal` 先为历史删除迁移准备已知漂移库：若旧删除迁移尚未成功，它会幂等补齐删除语句依赖的枚举值、字段、索引和约束；若旧删除迁移已记录成功，则保持 no-op，避免低编号迁移后补时重新引入已删除结构。这样从漂移状态直接部署完整 pending migration 链也不会在历史删除迁移处中止。

迁移 `20260805130000_repair_work_segment_schema_drift` 修复迁移历史已记录 P1、但 `WorkSegment` 被外部旧结构覆盖的数据库漂移。它只补齐 `WorkSegmentRole`、`WorkSegmentChangeAction.RELINK`、四个 Segment 字段及对应索引、外键和检查约束；结构已正确的数据库执行时为 no-op。迁移不删除或改写 Segment 数据。后续 `20260805131000_validate_work_segment_schema_repair` 会核对完整枚举集合、字段类型/可空性/default、索引列序和类型、外键目标与动作以及检查约束表达式；`20260805132000_validate_work_segment_index_semantics` 继续验证索引排序/NULLS 选项、默认 operator class 与 collation。若同名对象定义不正确则 fail-fast，不会把未解决的漂移记录为成功迁移。

迁移 `20260805133000_finalize_task_only_work_segments` 在上述历史修复之后收敛最终模型。它兼容旧删除迁移已执行或尚未执行两种路径，再次清理关联失效通知、outbox、重关联和纯关联失效历史，移除历史 JSON 顶层废弃字段，并最终删除职责、TaskNode 关联、关联复核字段、索引、约束、`WorkSegmentRole` 与 `RELINK`。迁移结束前会校验最终枚举、字段和审计 append-only trigger；Task、TaskNode、Milestone、Revision、Termination 以及普通 Segment 数据继续保留。

统一投入记录由 `segment-service.ts`、投入 Server Actions 和 `resource-queries.ts` 提供：

- `WorkSegment` 仅保留人员、起止时间、内容、可选 Task 和创建/修改/软删除元数据。写入口为 `createWorkSegment`、`updateWorkSegment`、`softDeleteWorkSegment`；严格拒绝类型、状态、优先级、输出、来源和旧批量/确认入参。
- 所有写入在事务中记录 `WorkSegmentChange` 和 `DomainAuditEvent`，新动作只有 `CREATE/UPDATE/DELETE`。修改/删除必须提供 `expectedUpdatedAt`，更新时间单调递增，重复删除不重复审计。先锁关联 Task，再锁投入并复核关联/权限，保留任务成员变动的并发保护。
- 全员可读取；本人、任务 Owner、全局超级管理员及项目管理员沿用现有管理权限；停用操作者只读。我的工作、资源计划、人员看板、Task/Project 详情及已保存会议详情共用逐条权限；人员看板和 Project 详情支持拖选新增，会议允许普通参会者新增本人投入、全局管理员为展示的在职人员新增投入。查询能力与写事务通过 `hasValidSegmentTaskMember` 共用关联成员校验，异常关联投入在 UI 中也只读。关联人员须为有效 Owner/Participant，新建或改绑只允许草稿/进行中 Task。编辑已关联终态任务的内容/时间不改变任务关联，重复传相同任务 ID 不视为新关联。
- 逐条历史查询先比较原始白名单字段再格式化，避免长内容截断、相同名称或分钟精度导致修改被遗漏；内容前后值完整返回，UI 对长值折叠并允许展开，时间显示到毫秒。历史包含操作者、操作说明、分页和失败重试，写事务保留前后快照；不新增审计表或必填修改原因。投入 Actions 同步失效人员看板及 Task/Project/会议详情页面缓存，覆盖改绑前后及跨任务展示。
- 输入要求有效时间、结束晚于开始、单条最长 31 天和最多 2,000 字非空内容；允许过去、当前、未来和重叠。没有状态迁移、确认待办、投入通知或容量模型。桌面拖动及调整边界使用同一单条更新接口。
- `20260907120000_unify_work_segments` 将旧三表和专用枚举改名 Legacy，按原默认可见集合回填新表并核对完整字段。归档原值/来源/变更不改写，以只读触发器保护；内部关联保留，外部账号/人员/任务外键解除，避免日常业务改写历史。Prisma 精确映射 `@@ignore` 模型，防止后续迁移误删归档。旧领域审计原样保留，迁移另写 `source=MIGRATION` 汇总审计。
- 迁移在停写及暂停 worker 时取消旧确认消息和未完成收件人、释放投递锁、标记相关站内通知已读。投入状态 cron、到期查询、待办分支及通知偏好入口移除；投递层保留最小退役事件拦截，既不发信也不无限重试旧载荷。

S2 TimeCanvas 查询通过 `app/actions/project-management/canvas.ts` 暴露，并由 strict `POST /api/project-management/canvas` 提供同一可测试边界。五个 operation 都从 Auth.js session 解析当前 actor，再进入 validation、authorization、`ProjectManagementActionResult`、structured logging 和错误脱敏流程；请求不接受 actor、账号、人员或角色注入字段。

TimeCanvas 的请求预算为 Full Segment + Busy 合计 5,000、当前计划非删除 anchor Node 合计 5,000；Task、Person 与 anchor Task 行不设数量分页。`time-canvas-queries.ts` 保留稳定公共出口，固定范围查询、内容驱动查询、页面/自适应分发和 Task anchor 加载分别位于内部 `time-canvas-range-query.ts`、`time-canvas-content-query.ts`、`time-canvas-page-queries.ts` 和 `time-canvas-anchor-loader.ts`。`rowPageKey`、Prisma 选择集、DTO/权限映射、自适应 leaf 预算、scope 授权谓词和 Person/Task 行加载继续由既有查询内部模块负责，页面级查询只编排 scope、行、Segment、Busy 与 Anchor 加载。Busy DTO 只包含 `kind`、`visibility`、`personId`、`startAt` 和 `endAt`，不返回源 Segment、Task、内容、版本、比例或冲突摘要。TimeCanvas 请求不接受 Node 过滤，Segment DTO 不包含职责、Node 关联、关联复核、`allocation` 或 `conflictIds`。

资源计划使用服务端集合展开：`TaskSet = (直接选择 Task ∪ 所选 Project 的未删除 Task) ∩ 所选 Task 状态`，`PersonSet = 直接选择 Person ∪ TaskSet 有效成员 ∪ 所选 Project 有效成员`。状态集合覆盖 `DRAFT/ACTIVE/COMPLETED/FAILED/CANCELLED/TIMEOUT/ARCHIVED`，默认 `DRAFT + ACTIVE`，允许空集合；Task 选项查询使用相同状态条件。状态筛选只影响计划轨道和由 Task 推导的人员，已经由直接选择、Project 成员或焦点进入 `PersonSet` 的人员仍按 Person 范围读取全部可见 Segment，不再按所属 Task 状态过滤。Task 与 Person 一次完整装配、不使用行游标；焦点 Segment 对应 Person 固定置前，焦点 Task 只有符合状态时才进入计划轨道，但始终独立完成可见性校验。Current Plan 轨道只读，人员行保留既有 Segment capability；内容范围两侧增加两个上海日历月，并限制在三年逻辑窗口内按最多 180 天自适应读取，单次自适应查询继续受 20,000 个对象和 16 个 leaf block 预算约束。

人员工作看板 `/progress/kanban` 使用独立 `PERSON_TIMELINE` 页面/自适应查询语义，不能放宽 `PERSONAL` scope。查询严格接收一个 `personId`，复用全局 Task/Segment 可读规则，只装配该 Person 行、该人员有效参与的 ACTIVE Task Current Plan 和其全部可见投入；后续数据块重新解析同一人员与 Task 集合，并通过 `rowPageKey` 检测结构变化。页面把所有行和 Segment capability 投影为只读，不提供任何 mutation 入口。人员选择以复数 URL 参数 `people` 保存唯一 ID，默认规范化为当前 actor，并保留 `center`、`scale` 便于在同一时间视口比较人员。

迁移 `20260811190000_remove_project_management_tags` 删除 `SegmentTag`、`TaskTag` 与 `Tag`。应用同步删除 Tag 路由、查询、Action、Task/Segment 输入和 DTO，不保留兼容入口；既有 `DomainAuditEvent` 继续 append-only 保存，但近期动态不再解释历史 `tagIds`。

`scripts/cron.ts` 已删除投入状态扫描。项目管理提醒设置每分钟检查；保留清理和完整性巡检每日 03:10 在数据库互斥任务中执行。资源冲突的增量与每日全量扫描、checkpoint、运行状态和日志均已删除。定时任务只处理保留的领域状态、审计、站内通知和 `channel=project-management` outbox，不自动生成 Actual，也不自动调整 Segment 排期。

项目管理浏览器入口覆盖 `/progress` 统一“我的工作”、`/progress/kanban` 人员工作看板、Task Composer/工作台、资源计划、Action Inbox 和通知偏好；`/progress/task/:id`、`/progress/my-timeline`、`/progress/resources/conflicts`、`/progress/tags` 与 `/admin/roles` 返回 404。所有页面先解析项目管理 actor；`taskReadableWhere` 和 `segmentReadableWhere` 对所有已登录统一账号返回全部未删除对象，人员列表返回所有活跃 Person，并在所选范围继续展示有历史投入的停用 Person。停用 Person 对应账号仍可进入页面和全局读取历史，但 mutation 在事务内刷新 Actor 时统一返回 `FORBIDDEN`，不能创建 Task、修改业务或新增 Segment。服务端 action 仍执行成员、Person 状态、状态机、权限、关联和版本校验，DTO capability flags 决定只读或可操作 UI。Milestone、Revision、Project 立项和 Terminal 结束审批及对应按钮只对两类有效全局管理员可用；本人投入确认和有效参与 Task 的当前节点按各自成员范围进入 Action Inbox，不因全局读取权限扩大。

Action Inbox 聚合的稳定公共出口位于 `lib/project-management/queries/action-inbox-queries.ts`，查询读取、候选 DTO 装配、游标锚点复核和公共类型分别由同目录的 `action-inbox-query-loader.ts`、`action-inbox-item-builder.ts`、`action-inbox-cursor-validation.ts` 和 `action-inbox-types.ts` 负责；输入仍由 strict Zod 边界限制为 `cursor/limit`。六条数据流分别是投入确认、Task 当前节点、Milestone 验收、Revision 审核、Project 立项和 Terminal 结束审批；旧 `TERMINATION` 结束申请流已移除。Task 当前节点只读取未删除 ACTIVE Task、有效 OWNER/PARTICIPANT 和 Current Plan：Milestone 必须同时等于 `activeMilestoneNodeId` 且为 `ACTIVE`；`activeMilestoneNodeId=null` 时才读取 `ACTIVE` Terminal。相同节点存在未撤出的待处理 Milestone Review 或待处理 Termination Review 时抑制当前节点，Revision 不参与该抑制。停用 actor 直接返回空队列；全局管理员若不是 Task 成员，也不会仅凭管理员身份获得当前节点。

全局队列按严重度、相关时间和稳定业务 ID 合并。首次查询时间固定为 `generatedAt`，后续页沿用该时间计算逾期和严重度；版本化 Base64URL 游标绑定 `accountId/personId/generatedAt`，保存六条流各自的 `(relevantAt,id)` keyset 位置，并使用 `AUTH_SECRET`（兼容 `NEXTAUTH_SECRET`）进行 HMAC 签名，加载前还会复核游标锚点仍属于当前 actor 的队列。完整页每次读取 50 项并通过只读 Server Action `app/actions/project-management/action-inbox.ts` 加载更多，驾驶舱只请求前 8 项。DTO 显式返回 Project、Task、Node 类型/状态、相关时间和操作文案。通用纵向列表样式由 `components/ui/list.tsx` 提供语义化 `List/ListItem/ListContent/ListActions/ListEmpty`；本次仅迁移 Action Inbox，其他业务可逐步复用同一风格。

项目管理浏览器入口统一由 `app/progress/layout.tsx` 渲染全站 `AppHeader`、`PageShell` 和模块 Shell，子页只提供上下文命令栏与业务内容。桌面使用可折叠的 sticky 左侧导航，窄屏使用保留完整入口的模块导航抽屉。模块 Shell 统一读取通知未读数；不可用对象使用脱敏页面。`--pm-*` 语义变量集中在 `app/globals.css`，适配明暗主题和 reduced motion。`kanban`、`taskNew`、`taskEdit`、`taskRevisionNew`、`taskRevisionEdit`、`approvals` 均已有类型安全路由和导航入口；个人时间不再有独立导航项。`/progress/tasks/new`、仅限 DRAFT 的 `/progress/tasks/[id]/edit`、Revision 新建和驳回重提路由共用 Task Composer；权限不足返回脱敏 404，状态变化或已有候选时重定向工作台。DRAFT 工作台只读展示任务概览与 Current Plan，人员投入仍按逐条权限编辑，并在右上角按“编辑 Task → 激活 Task → 删除草稿 → 复制链接”给出能力允许的操作。ACTIVE 工作台右上角“发起 Revision”进入独立新建页；Revision Tab 只保留历史、审批/驳回、取消和三层 Diff，被驳回记录链接到独立编辑页。

采购管理沿用相同的 `PageCommandBar` 上下文命令栏模式，并通过采购模块标签与独立测试标识区分。看板、待办、新建、列表、订单详情和编辑页均不渲染返回按钮；订单状态与可用业务操作统一放在命令栏右侧，页面切换由统一侧栏或窄屏导航抽屉承担。独立工坊加工费入口已下线，旧路径返回 404；普通采购明细中的加工费种类与历史 `isWorkshopFee` 订单保持兼容。

Task Composer 支持 `CREATE`、`EDIT_DRAFT`、`CREATE_REVISION`、`RESUBMIT_REVISION` 四种模式。桌面端按“基本资料 / 计划节点 / 检查保存或送审”分区，补充说明与可选关联按需展开；计划区由画布和节点编辑组成，画布与节点表使用同一受控选择和实时节点状态；Inspector 不设保存/取消，连续编辑按节点合并为一条撤销历史。编辑器只维护 Start 与 Milestone，按排序后的最后一个 Milestone 在提交时映射为后端 Terminal；终点 Milestone 隐藏验收要求，计划至少保留一个 Milestone。桌面 TimeCanvas 另维护瞬时的可编辑锚点集合，支持 Shift 增减、空白矩形框选和整组拖动；集合不属于 `TaskComposerSeed`，不进入提交 payload、v4 本地草稿、数据库、审计或通知。桌面批量移动要求显式选择“当前及后续”或“仅已选节点”，再按正整数天前移或后移；“当前及后续”以当前焦点的移动前时间为边界并跳过只读承接节点，“仅已选节点”只接受完整的可编辑选中组。整组移动先对所有目标应用同一时间差，再校验完整计划，任一节点冲突、越界或违反 Revision 锁定边界时零修改；成功只提交一个历史项。新增 Milestone 立即成为 Composer 专用临时节点，补全后自动转正；Task 编辑保留既有 `nodeId`，新节点的 Composer ID 作为提交 `clientKey`。Revision 模式固定 Start，把已完成 Milestone 和已生效 Revision 作为只读承接节点，仅提交可替换 Milestone、当前 Revision 名称/详细内容和终点 Milestone；当前 Revision 时间只读且排除拖动、键盘移动和批量移动，其名称/详细内容仍可编辑。新建页仅预览当前时间，以成功送审事务记录为准；预览不再被压入计划边界。草稿恢复使用页面权威时间，重提时取已保存的原时间，忽略草稿及旧 Inspector 中的时间和位置覆盖。只读承接节点和当前 Revision 都不会加入桌面多选，Revision Marker 不参与阶段带边界。节点元数据保存临时生命周期和无效时间输入期间的最后合法画布位置，不进入服务端 DTO。Composer 只复用时间坐标与交互，不查询成员 Planned/Actual/Busy。

Composer 的浏览器安全契约位于 `lib/project-management/composer-contract.ts`，服务端 seed 构造器不再依赖客户端组件。计划时间与节点变换、校验和提交指纹、v4 草稿解析、提交 payload、撤销历史、自动保存和离开保护分别由独立模块负责；客户端壳只组合表单、计划编辑器、恢复提示和业务命令。恢复边界只接受 v4 envelope；v1/v2/v3 不读取、不转换也不导出。`task-composer-legacy-draft-tombstone.ts` 只删除旧 localStorage key 与 IndexedDB 正文，首次生产发布满 30 天后删除该 tombstone 与调用点。

创建草稿继续使用账号/环境隔离的 v4 存储；编辑草稿使用 `task-edit-draft:{environment}:{accountId}:{taskId}:v1`，正文额外绑定 `taskId`、`planVersionId` 和基础 `lockVersion`。两者对普通内容使用 `localStorage`，对合法 200 节点长文本草稿使用 IndexedDB 并在 `localStorage` 保存校验指针；临时状态和最后合法位置随正文保存。同账号多标签页通过 Web Locks 串行化完整存储事务，离开前取消待触发防抖并等待已入队写入及清理完成。编辑恢复只接受环境、账号、Task、Plan Version 和锁版本完全匹配的内容；版本不匹配时仅允许导出或放弃并加载最新版本，不做字段合并。失去成员管理权后恢复时以服务端成员覆盖本地成员。保存成功后清理本地编辑草稿并返回工作台；浏览器清理失败不改变已提交事务的成功结果。

TimeCanvas 保持统一 `TimeCanvasProps/TimeCanvasModel` 契约：Desktop 支持周/月/季/年缩放、虚拟行、键盘焦点、刷选、Segment 横移/缩放和节点锚点；同时保留精确表单。资源计划按不超过 180 天的上海时区块自适应加载并缓存，URL 使用 `focus`、`center`、`scale`、`projects`/`tasks`/`people` 和 Task 状态多选 `taskStatuses`；缺失 `taskStatuses` 规范化为默认 `DRAFT,ACTIVE` 并在 URL 中省略，空集合保留为 `taskStatuses=`，非默认集合按固定枚举顺序序列化。`focus` 可定位投入及人员，但不绕过状态筛选增加 Task 计划。`timelineDate`、`timelineFocus`、单值 `personId`/`taskId`、`start`/`end`、`zoom` 以及已退役的 `taskCursor`/`personCursor` 会被忽略并从规范 URL 移除。mutation 后以权威刷新为准。详情 Dialog 只向目标 Segment 注入可编辑 transform；详情与悬浮提示都展示关联 Task 名称，无 Task 时显示“独立投入”，Busy 不泄露 Task。

统一 `TimeCanvas` 通过显式 adapter 消费 S2 安全 DTO，共享时间坐标、半开区间、上海时区 snap/fit、稳定泳道、选择和 mutation 模型。`TASK_COMPOSER` 模式额外支持外部受控选中、锚点选择、空白位置创建请求、锚点拖动/键盘移动回调和带名称/颜色的阶段带；可选的锚点多选交互按可编辑锚点中心点完成矩形命中，并以同一画布时间差预览和移动整组，通用时间数学保证整组仍位于半开区间。Start 与 Milestone 都是可操作锚点，阶段带标注下一节点，业务严格边界、Revision 只读排除和按排序派生终点仍由 Composer 负责。人员投入总览覆盖既有 Segment 的写权限，通过双击、Enter 或显式按钮打开详情；详情 Dialog 才向目标 Segment 注入 transform 回调，同一行其他 Segment 始终只读。所有视口均使用 `@tanstack/react-virtual` 的横向时间画布，窄屏仅在画布容器内滚动。Busy 在 adapter 后仍不恢复源 Segment、Task、Node 或版本标识。受控 fixture 页面继续只对官方随机 `_test` runner 开放。

我的工作、资源计划、人员时间线、Task 和 Project 详情复用 `ResourcePlannerCanvasClient` 的人员行拖选及 `QuickCreatePanel`，创建范围来自服务端人员行能力。没有 Task 筛选时，全局管理员可为没有有效 Task 的在职人员创建独立投入；有 Task 筛选时仍须满足任务状态及成员关联校验。已保存会议允许普通参会者新增本人投入、全局管理员为展示的在职人员新增投入，使用同一拖选表单；会议预览、历史归档和计划对比保持只读。既有投入编辑权限与创建能力分别判定。 创建草稿跨行移动使用挂载在画布滚动容器中的非交互预览层，原按钮保留指针捕获；预览包含纵向位移和滚动补偿，不受来源行裁剪，也不遮挡目标行命中检测。松手前不改变人员归属，取消、失去指针捕获和卸载时清理预览及高亮；边缘调整继续使用原行内预览。草稿最小显示宽度为 12px，手柄各占至多四分之一，避免短时段草稿的移动区域被两侧手柄覆盖；显示下限不改变实际时间。

TimeCanvas 的键盘焦点、刷选与 Segment 变换数学、只读 Inspector、工具栏/Axis/底部滚动条、全局关键时间点层、上海日历网格/阶段轨道/今日线以及共享布局常量已经从主渲染器分离；主渲染器继续只负责编排、虚拟化、视口/选择与 Inspector，行级刷选和创建区间位于 `time-canvas-row.tsx`，Segment/Anchor 对象交互位于 `time-canvas-objects.tsx`，内部依赖保持 `time-canvas → row → objects` 单向；资源计划客户端的分块缓存与 URL 同步、展示骨架也各自拥有独立模块。`resource-planner-panels.tsx` 保留 Quick Create、Segment Inspector、范围格式化和草稿范围计算的稳定公共出口，Quick Create 位于 `resource-planner-quick-create-panel.tsx`，两类面板共用的 DTO、字段容器和上海时间范围校验位于 `resource-planner-panel-support.tsx`；Segment Inspector 与计划确认表单继续内聚。Plan 转 Actual 时，完整确认、部分确认和批量确认都必须提交实际输出；预期输出不要求用户重复填写，由 Actual 继承 Planned 的值。部分确认表单不收集原因，除确认范围和实际输出外仍要求实际投入内容；服务端继续生成系统变更说明。页面继续只依赖稳定的 `TimeCanvasProps`/`TimeCanvasModel`，直接拖动不按屏幕尺寸限制，详情内仍仅目标 Segment 可编辑。

时间画布只查询未软删除的普通投入，不支持投入类型、状态和 includeActual 筛选；归档不进入业务查询。PERSONAL scope 的 Task universe 来自有效 TaskMember；`/progress` 通过 `getMyTimelinePageData` 只接受 `showAll`，服务端派生全部参与 Task，再把全部 Current Plan 与本人可见投入装配到同一画布和 Task 表，客户端没有注入 Task/Person ID 的入口。内容驱动画布在授权过滤后聚合 `min(startAt)/max(endAt)` 与 Current Plan 时间，向外对齐两个上海日历月；可导航范围额外并入今天两侧的上海日历月窗口，使“今天”始终可用，但无显式中心时仍优先定位内容。单次逻辑窗口最多显示三个上海日历年；兼容数据的 `plannedStartAt=null` 仍保留原值，只用 Task `createdAt` 作为只读 Start marker 和范围边界。查询按 180 天块读取，单块超过 5,000 对象时按上海自然日自动二分，并执行 20,000 对象/16 leaf block 双预算；计划锚点继续受总计 5,000 Node 预算约束。常规 DTO 返回稳定 `rowPageKey`；它用于识别结构版本，不代替每次查询的鉴权。Task 详情以全部有效 TaskMember 为人员范围并展示这些人员的全部投入；Project 详情以 ProjectMember 与全部所属 TaskMember 的并集为人员范围，人员投入不再按 Project Task 过滤，但计划锚点只取本 Project 全部 Task；资源计划完整展开 Project/Task/Person 集合，不做 Task/人员行分页。

TimeCanvas 的显示尺度为 `WEEK/MONTH/QUARTER/YEAR`，密度分别为 40/12/4/1.5 px/day。所有 presentation 和业务模式默认 `WEEK`，URL 或调用方显式尺度优先；用户选择后 Resize、数据刷新和 Task 节点聚焦均不覆盖。工具栏只保留尺度选择与“今天”，不提供前后箭头；“今天”使用单次即时居中。视觉尺度不参与业务校验：Segment 与创建草稿变换固定吸附 30 分钟，Composer anchor 固定吸附一个上海自然日。只允许未保存虚线创建草稿横移、调整两端和跨当前可创建 Person 行；同时保留表单操作。详情 Dialog 使用完整上下文画布且只有目标 Segment 可编辑，变更历史返回中文安全 DTO 和游标分页。有效 Planned 创建或更新时间范围后，客户端在权威 `rowPageKey` 刷新后把目标及相邻块加入预加载集合。部分确认在事务锁行后强制覆盖起点等于权威 Planned 起点，要求实际内容和实际输出，Actual 与最多一条尾部 Planned 都继承原 Planned 的预期输出；既有审计、来源和 notification outbox 语义不变。

TimeCanvas 浏览时将横向视口外渲染缓冲限制为 `min(视口宽度 / 2, 96px)`，减少密集投入的屏外 DOM；存在 `creationRange`、`onSegmentTransform`、`onAnchorMove` 或 `onGlobalMarkerMove` 任一创建/变换入口时，仍保留原半屏缓冲，避免指针捕获期间卸载交互对象。该策略只限制挂载范围，不裁减已加载数据、泳道计算或完整键盘焦点集合，也不改变垂直虚拟化、自适应数据块及对象预算。

当“今天”等中心定位的 RSC 导航尚未完成时，切换尺度只更新本地尺度和 URL 中的最新意图，复用在途定位请求读取数据，不再为尺度重复发起 RSC 导航。定位数据返回后继续保留最后选择的尺度，避免排队响应把画布还原到旧时间窗口或旧尺度。

`DomainAuditEvent` 由 append-only trigger 保护，应用代码只能追加审计事件，不能更新或删除既有审计行。

`20260814120000_retire_project_management_legacy_history` 在单一事务中完成最终历史收敛。它先阻断仍有效的旧项目系统角色或旧 Task 成员角色，再以稳定 migration ID 归档已撤销/结束角色和非空 `WorkSegment.completionPercent`，删除对应历史行/列并重建最终角色枚举。迁移不访问通知表；回归以通知全行快照验证既有记录不变，并覆盖迁移期间无关通知并发写入可正常提交，不用易受全库并发影响的行数门禁。重复部署不会产生重复审计。迁移回归还必须验证 append-only 保护、完整 migration chain 与 Prisma schema drift。

### 项目管理 UI 基础规范

全站采用同路由响应式界面：`ManagementShell` 主内容按可用宽度布局，不设置桌面最小宽度；1024px 以下通过 `NavigationDrawer` 提供系统/模块入口，复用桌面导航数据。抽屉只包含导航，不重复挂载业务内容；路由及查询变化后关闭，未保存守卫阻止导航时保留当前页面。画布、采购汇总和宽表只在各自容器内滚动。基础 Dialog 按动态视口限制高度，触摸输入和常用按钮扩大点击区域，时间画布绝对定位对象保持轨道尺寸。

前端版本控件在窄屏置于文档流末尾，避免遮挡长表单；桌面保留固定底栏并预留底部空间。新版本提示计入底部安全区，层级低于业务弹窗。

采购密集表格在 768px 以下、管理员密集表格在 1024px 以下，通过领域 CSS module 重排同一份 table DOM，并显示字段标签；编辑行、文件选择和 mutation 状态不因断点重置。项目/任务列表在窄屏使用卡片布局。反馈用 URL 的 `selected` 控制手机列表/会话呈现，两块区域保持挂载；未发送文字和图片在当前页面按会话 ID 保留，不新增服务器草稿或本地存储。

时间画布触摸事件用于浏览和选择，不进入鼠标拖动/框选修改分支。投入提供显式详情按钮与当前可见时间范围列表，列表分批展示现有安全 DTO 中的记录；Busy 不开放详情。Composer 的节点勾选、按天移动与原有画布共用选择、约束和撤销回调，不改变提交类型或服务端接口。

详情深链中的 `focus` 用于首次定位；用户显式切换分区时消费该参数，保留 `center`、`scale` 及当前页面的节点选择，避免旧定位的服务端规范重定向覆盖新的分区导航。浏览器返回原深链仍重新应用定位；项目范围外定位只发起一次带新 `focus` 的导航。

详情使用 `detail-views.tsx` 的原生链接导航：`section` 选择互斥视图，旧 `#risks` 揭示协作区，项目的 `#establishment` 审批上下文始终保留。首次打开才挂载视图，此后隐藏而不卸载，保留验收材料、评论和投入创建输入。隐藏画布的 ResizeObserver、布局与已排队滚动回调均跳过零宽度容器；分区使用 Next router 导航并从 useSearchParams 读取已提交视图；画布中心沿用原有临时 history 写入，不干扰进行中的页面导航。隐藏分区暂停画布 URL 写回与后台数据块加载。服务端仍装配原详情数据，这不是查询延迟加载优化；每个详情仅保留一个活动版本轮询器。

工作台 `/progress` 仅渲染一个扁平页面，按工作指标、个人画布、待办与参与任务表格、通知排列，不再提供 `view=management` 或 `view=schedule` 分支及子视图导航。旧 `view` 和 `riskCursor` 参数从规范 URL 移除；有效 `focus`、`tasks`、`center`、`scale` 保留，投入定位仍按本人可见权限校验，关闭详情后继续停留在同一工作台。个人紧急待办继续来自原 Action Inbox，不扩展成全员审批列表。管理概览展示组件已移除，底层查询及其授权回归暂保留，不改变任何业务记录或权限。

项目域导航通过 `projectNavigationItems` 提供中文名称和可选 `group`。共享 `ManagementShell` 按连续分组显示标题，折叠时保留可访问的链接名称和未读数；采购不传分组，继续保持原顺序。导航区域独立纵向滚动，短窗口仍可访问末尾入口。

共享 `PageCommandBar` 保留服务端传入的标题、说明和操作区域，客户端仅处理当前位置和标题展开。项目域根据现有导航匹配生成面包屑，长标题默认两行，完整标题通过有 `aria-expanded` / `aria-controls` 的按钮展开；采购沿用其自身模块标签，不生成项目面包屑。字体、间距、边框、状态、焦点和按钮继续复用既有 Tailwind 语义颜色、`--pm-*` 变量与 UI primitives，不引入第二套主题或组件库。

`/progress/notifications?view=settings` 是同一受保护页面的设置视图，并非新增权限或 API。服务端根据规范视图分别加载偏好或通知列表，默认列表不再附带加载与渲染偏好。视图链接仅保留现有合法分类、未读条件和游标，不丢失列表上下文；无效列表游标继续走原恢复规则。偏好保存仍复用原 server action，停用限制、通知强制事件和 outbox 语义均不改变。

第一阶段仅统一入口；当前桌面布局改为行动优先工作台与真正互斥的详情分区。数据库状态、业务记录名称和画布计算语义保持不变。中文文案测试应检查显示标签，不更改用来测试业务数据的原始 Task/Project 名称和内部枚举。

### 当前节点到期展示

`lib/project-management/current-node-deadline.ts` 是到期展示的唯一业务规则入口：从进行中 Task 的当前计划中按 `activeMilestoneNodeId` 解析有效里程碑；只有指针为空时才回退唯一 ACTIVE 结束节点。指针失配、已完成/取消/修订/删除节点和非法时间返回空目标，不推测替代节点。`evaluateDeadline(target, nowMs)` 为纯函数，截止时间早于 now 为 OVERDUE，距离 now 在 `[0,72h]` 为 DUE_SOON，超过 72h 为 NOT_DUE；无有效目标为 NONE。

任务列表、选项、workspace、项目任务、画布 Task anchor 和待办读模型使用可空 `currentNodeDeadline: { nodeId, nodeType, dueAt }`；它是现有授权查询中计算的只读目标，不是新数据库字段，不保存颜色或随时间过期的状态。列表/选项/待办共用当前计划节点 select，不新增逐任务查询。待办仅保留与该事项 nodeId 匹配的目标，不把修订/立项时间当截止日期，不改变 severity、criticalCount、排序或游标。

`ProgressClockProvider` 位于进度模块 layout，服务端时间初始化，每分钟及 focus/visibility 恢复时更新，隐藏页面不更新时间；TimeCanvas 共用此时钟，独立画布保留本地时钟回退。`NodeDeadline`、图例、导航可访问名称及任务选项描述共用状态标签。当前目标只装配到当前计划对应 anchor，历史/候选 overlay 不继承；画布独立呈现到期文字底色，不覆盖原图标、选中环和焦点样式。业务状态变更仍依靠既有刷新流程更新数据，不新增数据库轮询或飞书提醒。

工作台使用全量授权参与任务的副本按风险和截止时间排序后截取 6 项；其他入口继续原有排序、分页及搜索相关性。此到期口径与按日运行的通知调度彼此独立。

### Task 权限迁移与审批通知修复

`20260803120000_task_global_visibility_participants_admin_approval` 是不可逆 migration，不得修改已应用历史。它会：

- 在变更前阻断零 Owner Task 和孤立的 Task 关联 Segment；
- 按 Person 归一化有效成员，保留 Owner，转换 Lead/Member 为 Participant，结束 Reviewer/Viewer，并保留所有历史行；
- 为已有 Task 关联投入的非成员 Person 回填 Participant；
- 撤销所有非全局项目角色，增加有效成员角色、人员唯一和全局角色数据库约束；
- 记录旧 Task 审批策略及每次成员/角色迁移的 `source=MIGRATION` 审计；
- 删除 Task 审批策略列与 enum，且不创建站内通知或 outbox。

`20260803115900_active_global_approval_administrator_preflight` 是排序在上述不可逆 migration 之前的只读数据库门禁，后续兼容迁移安装第一代临时触发器并监听空库首条 Task。`20260803115990_atomic_global_approval_administrator_guard` 安装第二代永久串行延迟约束，紧随其后的 `20260803115995_finalize_atomic_global_approval_administrator_guard` 在显式事务中按固定顺序锁定 Task、Account、AccountIdentity、SystemRoleAssignment 并最终复检，保证任何既有写事务都在不可逆主迁移前被观察。`20260803123000` 继续执行迁移后纵深校验，后续兼容清理迁移只移除第一代触发器和函数，不触碰第二代约束。空库允许先部署并初始化首位管理员，但创建首个 Task 前必须完成初始化。

`npm run db:deploy` 在调用 Prisma 前会由 `scripts/task-access-atomic-deploy.ts` 检查 migration history。若不可逆 `20260803120000` 尚未应用，受控入口会先让 Prisma 只应用其前置 migration，并用首语句安全阻断标记阻止 Prisma 非事务执行主迁移；随后把主 migration SQL 和对应 `_prisma_migrations` 成功记录放入同一 PostgreSQL 事务，最后再交还 Prisma 应用后续 migration。失败会同时回滚 schema、数据和 history；检测到非本工具创建的 legacy enum 或未解决失败记录时拒绝自动猜测。不得绕过该入口直接运行 `prisma migrate deploy`。

发布前在旧 schema 上执行 `npm run pm:task-access-preflight`，检查零 Owner、重复成员、旧角色分布、Segment 回填、活跃 `GROUP_LEADER`、活跃/飞书可达全局管理员、待审批对象和旧通知。迁移后先以 dry-run 执行 `npm run pm:repair-task-approval-notifications`；在 `NOTIFICATION_DELIVERY_DISABLED=true` 的维护窗口以 `npm run pm:repair-task-approval-notifications -- --apply` 重跑，会逐待审批对象事务化冻结旧 Reviewer/组长 outbox，以版本化事件键为活跃全局管理员补建站内通知和 approval outbox，并追加幂等迁移审计。没有活跃全局管理员或所有管理员均无有效飞书 openId 时，脚本会在冻结任何旧 outbox 前阻断。

## 路由一览

### 采购报销

| 路径 | 功能 |
|------|------|
| `/` | 首页导航 |
| `/login` | 飞书登录 |
| `/procurement` | 重定向到采购看板 |
| `/procurement/pending` | 待处理订单与最近订单 |
| `/procurement/new` | 采购申请 |
| `/procurement/list` | 订单列表 |
| `/procurement/[id]` | 订单详情与审批 |
| `/procurement/dashboard` | 采购汇总看板 |
| `/procurement/summary` | 采购明细汇总与 BOM 导出 |
| `/admin` | 超级管理员概览 |
| `/admin/accounts` | 统一账号与两个角色域管理 |
| `/admin/time-markers` | 全局关键时间点管理 |
| `/admin/roles` | 已退役，404 |

### 物资管理

| 路径 | 功能 |
|------|------|
| `/materials` | 物资台账、筛选与当前使用关系 |
| `/materials/new` | 登记物资并生成稳定二维码 |
| `/materials/[id]` | 物资详情、二维码下载与领用历史 |
| `/materials/scan/[qrToken]` | 扫码后的领用/归还确认页；未登录时保留该路径作为登录回跳 |

### 项目管理

| 路径 | 功能 |
|------|------|
| `/progress` | 我的工作总览 |
| `/progress/kanban` | 人员工作看板，按权限拖选新增、编辑及软删除投入 |
| `/progress/tasks` | Task 列表 |
| `/progress/projects` | Project 列表（默认我的 + 进行中；空搜索使用 `updatedAt + id` 稳定游标分页） |
| `/progress/projects/new` | 提交 Project 立项 |
| `/progress/projects/[id]` | Project 详情与立项审批 |
| `/progress/projects/[id]/edit` | 驳回重提或 ACTIVE Project 编辑 |
| `/progress/tasks/new` | Task 创建页（分区 Composer、按需展开补充资料） |
| `/progress/tasks/[id]/revisions/new` | Revision 创建并送审 Composer |
| `/progress/tasks/[id]/revisions/[revisionId]/edit` | 被驳回 Revision 修改并重新送审 Composer |
| `/progress/tasks/[id]` | Task 工作台 |
| `/progress/resources` | 资源计划时间轴 |
| `/progress/notifications` | 站内通知中心 |
| `/progress/task/:id` | 已退役，404 |

## 飞书集成要点

### 项目审批卡片

里程碑验收、计划修订和任务结束复用领域审批服务的事务入口；网页 Action 和飞书指令 worker 共用状态、权限、任务锁、审计和通知规则。新送审事务同时保存通知 outbox 内的不可变业务快照与 `{kind, approvalId, reviewRound}` 引用；旧 payload 不含引用时继续投递链接卡，项目立项保持原流程。

- `ProjectApprovalCard` 按 outbox、收件账号及实际机器人唯一绑定，保存快照、CardKit/消息 ID、发送时间、sequence 和终态结果。传输层支持持久化 CardKit 实例与稳定 IM UUID，失败重试复用同一消息标识；未知发送结果超过 50 分钟后停止自动补发，留待核查。
- `ProjectApprovalCommand` 是持久化指令队列，保存请求键/内容哈希、操作账号、决定、意见、状态、重试次数、租约及 claim token。回调只解析已绑定身份，不创建或改绑账号；跨应用用 union_id，同应用额外核对 open_id。按实际应用匹配回调来源，兼容两个机器人角色共用应用。
- 回调短事务校验卡片收件账号、当前全局审批权限、轮次和意见后入队；cron 使用 `FOR UPDATE SKIP LOCKED` 领取指令并恢复过期租约。业务写入、`source=FEISHU` 审计、结果通知、卡片同步 outbox 和指令成功状态在同一事务提交；审计 requestId 关联指令 ID。临时失败按通知退避策略重试，最多 8 次，权限或状态冲突不重放业务操作。
- 审批完成或修订取消会冻结该轮未送达的请求、标记对应站内待办已读，并保存所有已跟踪卡片的最终结果。`project-management-card-sync` adapter 通过 outbox 更新原卡片，按卡片 advisory lock 串行递增 sequence，总是读取最新状态；网络失败独立重试，不回滚已完成审批。飞书调用不持有任务或卡片行锁；请求途中完成的审批由后续同步任务更新，旧请求不会覆盖数据库里的终态结果。

卡片迁移增表和 `AuditSource.FEISHU`，不改写历史审批或创建历史通知。后续 `20261031020000_notification_delivery_priority` 为 `NotificationOutbox` 增加默认 0 的 `priority` 及通道/状态/优先级/创建时间索引，保留既有投递历史。审批卡片同步通过独立的每秒任务领取，每个 worker 最多并发 4 条；操作者反馈优先级为 20，其他卡片同步为 10，普通通知为 0。同一张卡片仍由 advisory lock 串行更新，普通 outbox 继续提供兜底领取。卡片和指令独立保留审计关联，不随普通通知 outbox 保留清理级联删除。网页修订批准/驳回携带 `expectedReviewRound`；省略时仅兼容首轮，防止旧页面操作后续轮次。

`20261031030000_revision_approval_timeline` 为卡片增加页码、视图版本和意见草稿，新增 `ProjectApprovalTimelineAsset` 持久化图片 key、尝试次数、领取 token、租约与退避时间。送审事务校验计划关联和候选结构，并冻结完整的 before/after 时间线；不补写历史快照。渲染采用已有 sharp 将受控 SVG 转为 PNG（宽 960px、限制 400 万输入像素及 8MB 上传），名称换行／跨页保留。时间轴复用提前完成规则，详情仍保存原计划时间。历史计划缺少开始日期时明确显示未记录，不猜测日期。

图片缓存以应用 ID、冻结快照、渲染版本和页码的 SHA-256 为键，120 秒租约避免重复上传并支持崩溃恢复。`project-management-timeline` 由通用 outbox worker 处理；`project-management-card-sync` 只读取缓存，图片网络请求不会占用快速结果 worker。翻页采用视图版本 CAS，图片完成后仅对仍匹配的页面排入卡片同步，所有远程更新继续读取最新审批结果。Docker runner 安装 `fonts-noto-cjk`；非容器部署须安装 Noto Sans CJK SC 字体，Web／cron 使用相同字体与渲染版本。

### 通用集成

- **OAuth 回调**：`/api/auth/callback/feishu`，须在飞书后台为每个允许入口分别配置完整 URL
- **Webhook 签名**：`HmacSHA256("", timestamp + "\n" + secret)` 后 Base64
- **统一私信传输层**：`lib/feishu-message.ts` 导出 `FeishuMessage`、`FeishuMessagePurpose`、`FeishuSendResult` 和 `sendFeishuDirectMessage()`。调用方传入系统用户 `openId`、明确的 `botKind`、用途和 text/交互卡片/CardKit 消息；传输层统一完成收件人身份解析、机器人凭据、token、HTTP 请求、CardKit 创建、禁发闸、allowlist、结构化日志和错误脱敏。
- **机器人边界**：普通通知只能使用通知机器人，审批请求才可声明审批用途。审批机器人未独立配置时使用通知机器人凭据；独立审批应用通过 `User.unionId` 使用 `receive_id_type=union_id`，缺少 `union_id` 时失败并由 outbox 重试。保留既有的“用户对审批应用不可用时回退通知机器人”行为，发送结果会标明实际机器人和是否 fallback。
- **Outbox adapter**：采购、反馈和项目管理业务只能通过 `lib/notification-channels/` adapter 进入统一私信传输边界。adapter 校验 payload 与持久化元数据、计算收件人和构造业务内容；outbox 核心及传输层不包含业务角色查询或状态分支。adapter 的收件人计划可区分真实私信与 Webhook 等独立传输，采购审批必须至少有一个真实私信审批人。项目管理 adapter 会对 `recipientOpenIds` 去重，按 payload purpose 校验 botKind，构造包含操作人、项目、任务、通知内容、中文事项名称、时间和中文业务上下文的交互卡，再交给 `sendFeishuDirectMessage()`；实体类名、枚举值和未知 context 键只保留在内部契约，不进入用户可见卡片。项目管理 Server Action 和领域 service 仍不得直接导入飞书传输层。
- **即时触发与兜底**：项目管理 mutation 在领域事务内只写站内通知和 durable outbox；对应 Server Action 在事务提交后调用非阻塞即时 drain。独立 cron 每 5 秒扫描 notification outbox，依靠 claim 和事件键承担即时任务未执行、进程退出及失败积压的兜底；缩短扫描间隔不代替生产事务入队。
- **私信防误发**：`FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES / OPEN_IDS / UNION_IDS` 为空时不限制；配置后只允许匹配收件人，其他私信会被记录并拦截。Playwright 启动的应用服务默认只允许 `李棋轩`。Docker Compose 默认 `NOTIFICATION_DELIVERY_DISABLED=true` 且 allowlist 为 `李棋轩`；生产真实投递需要显式设置 `NOTIFICATION_DELIVERY_DISABLED=false`，并按需配置或清空 allowlist。
- **CardKit 回调**：采购审批卡若由审批机器人发送，需要运行审批机器人长连接；生产 `./service/install.sh` 默认安装并启动 `pnx-management-feishu-approval-ws.service`。通知机器人长连接仍可通过 `ENABLE_FEISHU_WS=true` 单独启用。审批机器人回调中的操作人也会通过 `union_id` 映射回系统 `openId` 后再校验权限。
- **群 Webhook**：采购群通知和日报仍使用 Webhook，独立于统一私信接口
- **通讯录同步**：手动入口 `app/actions/syncFeishuUsers.ts`，定时入口 `scripts/cron.ts`，共用 `lib/feishu-user-sync.ts`；需 `contact:*` 只读权限。拉取端通过 `/contact/v3/scopes` 确认根部门授权，并对部门和人员分页缺失/重复 token fail closed；同步事务使用 15 分钟显式 timeout 和固定 advisory lock。同步把飞书结果视为在职成员全量快照：在职成员 upsert 采购 `User` 和统一 Account/Person，快照缺席或明确离职的成员标记为 `Person.INACTIVE`，返岗后恢复 `ACTIVE`。停用不物理删除历史关系；普通身份解析不恢复状态，项目/采购 mutation、权限、管理员候选、人员选择与通知收件人只接受在职 Person。项目、采购、采购历史删除、全局关键时间点和账号角色等业务 mutation 在实际写事务内以 `SELECT ... FOR UPDATE` 锁定并复核操作者 Person，使同步停用与并发写线性化。通讯录同步与任何可能同时锁多个 Person 的账号权限或老师邮箱事务统一先取通讯录同步 advisory lock；其中读取/变更全局管理员集合的事务再取全局管理员 advisory lock、超级管理员 mutation lock（如适用），最后按稳定顺序取 Person 行锁。Project 立项提交/重提/审批、Revision 创建/重提、Milestone 验收提交、Terminal 结束提交和全局角色授予/撤销也保持“管理员集合锁→Person”顺序，避免形成反向等待。反馈状态、预算覆盖导入和老师邮箱配置在写事务内再次复核操作者仍是在职超级管理员，撤权先提交后旧请求不得继续写入。同步开始时已有活跃飞书账号至少 10 个且单次拟停用超过 30% 时默认整批回滚并返回二次确认令牌；比例分母固定使用本轮新增或返岗前的活跃账号数，不能被快照中的大量新人稀释。令牌由排序后的稳定飞书身份（优先 `unionId`，否则 `openId`）、待停用既有账号和同步前活跃计数生成，不依赖首次回滚事务中新建账号的 UUID。超级管理员确认授权完整后可继续；每次手动同步都会在持有通讯录同步锁与管理员集合锁后锁定发起人的 Person，并在任何身份或 Person 写入前复核其仍为 `ACTIVE` 且仍有有效 `SUPER_ADMINISTRATOR`；高比例停用还会独立复核确认人，确认与停用随后在同一事务写入审计。定时同步没有人工发起人，继续按系统同步路径执行。快照变化或确认人被停用、撤权都会使确认失败。会移除最后一名有效全局管理员或发生身份冲突时仍无条件整批回滚，冲突在回滚后另写脱敏审计。手动 Server Action 不抛出可预期同步异常到客户端，而是返回白名单化的结构化失败；飞书原始响应、内部身份和数据库错误只进入脱敏结构化日志，避免生产构建把异常替换为无法处理的 Server Components 通用错误。
- **停用账号界面**：项目管理和采购详情仍允许读取授权范围内的历史事实，capability 与操作区统一只读。采购模块侧栏不为停用账号展示“新建申请”；直接访问新建页会重定向看板，编辑页返回脱敏 404。已下线的工坊加工费路径对所有账号返回 404。

“全部成员”授权会在 `/contact/v3/scopes` 中返回根部门下的一级部门和直属用户，但不会返回虚拟根 ID `0`；飞书官方接口约束规定应用身份只有在通讯录范围为“全部成员”时才能读取根部门，因此同步会直接读取 `/contact/v3/departments/0` 作为完整授权证明，根部门不可读仍会在读取任何成员前失败关闭。没有一级部门的租户允许授权部门列表为空，根部门直属成员仍从根部门枚举；最终在职成员快照为空时继续拒绝写库。

## Prisma 与数据库

本地开发使用 **PostgreSQL**。推荐只启动 compose 中的 `postgres` 服务，应用在宿主机 3000 端口运行：

```bash
docker compose up -d postgres
npm run db:deploy
```

- 连接串：`DATABASE_URL=postgresql://postgres:<密码>@localhost:5432/management_system`（见 `.env.example`）
- Prisma 7 通过 `prisma.config.ts` 读取 `DATABASE_URL`；客户端使用 `@prisma/adapter-pg` + `pg` Pool（`lib/prisma.ts`）
- `SHADOW_DATABASE_URL` 用于 `prisma migrate diff`，库名建议以 `_shadow` 结尾，并与业务库分离
- 官方 Playwright runner 优先把显式 `PLAYWRIGHT_DATABASE_URL` 作为本机 PostgreSQL 凭据/authority 模板；未设置时只把 `.env` 的 `DATABASE_URL` 当同类模板。两种来源都必须通过 loopback、协议、账号和查询参数校验，URL 路径始终被忽略，绝不作为 target、shadow 或 source 使用；显式 Playwright URL 无效时不会降级到 `DATABASE_URL`。runner 每次用 12 个密码学随机字节生成 ownership token，构造 `pw_<token>_target_test` 与 `pw_<token>_shadow_test`，再生成不出现在库名中的 32-byte secret 和 token 唯一、`O_EXCL` 创建的 marker。marker 创建不使用 recursive mkdir：写前逐层核对 canonical worktree、repo `.tmp` 和精确 `0700` ownership leaf，文件必须为同 UID、regular/non-symlink、精确 `0600`、`nlink=1`、大小受限；解析及删除携带 dev/inode 身份并在 unlink 后核对 link count。直接 setup/cleanup 还须验证 secret hash、连接摘要、token、精确名称和确认值。该机制防错误 run、cross-run 和只拿到公开 token/错误 secret 的调用，不是同 UID 恶意进程或已拥有工作树/进程写权限主体之间的认证边界；后者能够读取或篡改同 UID 文件和进程状态，不在 harness 可建立的安全隔离内
- 官方 runner 仅支持可用 POSIX process group 的平台，Windows 会在 marker/child 创建前 fail closed。`npm run test:e2e` 的 script 先以空 `NODE_OPTIONS` 启动 `tsx`，runner 再为 Playwright/Next 后代严格重建受控值；已控制父 npm 进程的同 UID 主体属于前述非认证边界。runner 覆盖四个数据库 URL、强制 `recreate`、官方 `playwright.config.ts`、单 worker和 `127.0.0.1:3003`；调用方所有 short option（包括 Commander cluster）以及 `--config`、`--workers`、`--fully-parallel`、`--reporter`、`--ui*`、`--browser` 覆盖都会在 marker/port/child 前拒绝。按已安装 Playwright 1.61.1 的环境命名空间，任何非空 `PWDEBUG*`、`PWPAUSE`、`PWTEST_*`、`PWMCP_*`、`PW_*`（包括 `PWDEBUG`、`PWTEST_WATCH`、`PW_TEST_CONNECT_WS_ENDPOINT/HEADERS/EXPOSE_NETWORK`）及不在仓库受控 allowlist 的 `PLAYWRIGHT_*` 都在端口检查前 fail closed；空值也会在受控 server/CLI 后代环境中删除。runner 自己以独立 POSIX 进程组启动 `start-playwright-server.ts`，完成 DB setup/deploy/seed 并通过受控 HTTP readiness 后，才以另一独立组启动已关闭 built-in `webServer` 的 Playwright CLI。子进程只得到受控 sentinel 与 cwd 绑定官方 guard 的绝对 import；继承的 guard probe output/role 被清空，仅 runner 拥有的 server 组写固定 repo `.tmp` probe。source clone 脚本在加载数据库代码前 hard reject，普通 `SHADOW_DATABASE_URL` 只是 runner 写给 Prisma 的输出。连接后只读核对 TCP、current user 与 maintenance database；Docker 转发下 PostgreSQL 报告容器侧地址/端口是正常现象，安全边界是连接前限定的 loopback URL
- direct setup 的 target/shadow 任一创建失败会尝试精确补偿两个名称，数据库补偿全部成功后才删除 marker；direct cleanup 同样只在两个 DROP 和 connection close 全成功后删除同一 inode marker。runner 只调用这一共享 lifecycle 一次；若 setup 已补偿并移除 marker，runner 会只读确认两个精确库均不存在。任何 drop、close 或 unlink 失败均非零并保留可重试证据。runner 在创建 marker 前先拒绝已占用或状态无法确认的 3003；正常完成、CLI 自发 exit/error、server 自发 exit/error 或中断后，都会分别收束 server 与 CLI 两个独立进程组。只有两组均被进程组检查证明不再存活，才进入数据库 cleanup。3003 availability/readiness 只是辅助门禁和诊断，不替代进程组静默证明；任一组无法证明 quiescent 时会 fail closed、跳过 DB cleanup 并保留 marker，避免活动后代继续访问正在删除的数据库
- runner 对 `SIGINT`、`SIGTERM`、`SIGHUP` 第一次同时转发给当时已存在的 server/CLI 组，5 秒未退出或累计第二个信号时分别升级 `SIGKILL`，再有界确认两组退出；任一 child 可用前到达的信号会累计并在 observer 建立后立即执行 graceful/force 意图。server 在 readiness 前或测试执行中异常退出会终止 CLI，并经过同一双组静默门禁。数据库 cleanup 后入口先设置 canonical exit code（129/130/143），记录递归展开且经 logger redaction 的聚合叶子原因，再尝试重新触发原信号；若启动器忽略信号或 `process.kill` 失败也不会自然返回 0。直接杀死 runner 的 `SIGKILL`、进程崩溃、操作系统故障或断电无法保证执行 cleanup，遗留库只能由 DBA 在只读确认精确名称后处理
- Playwright spec 以文件首行 `// @playwright-project node-db|ui` 声明执行拓扑。共享分类器递归发现 `.spec.ts`、拒绝缺失/重复声明，并在配置生成任何 project `testMatch` 前扫描 Playwright 1.61.1 默认的 `**/*.@(spec|test).?(c|m)[jt]s?(x)` 文件名；除 `.spec.ts` 外的默认匹配形式会显式失败，不能被 topology 静默排除。TypeScript AST 只静态追踪 spec 直接从 `@playwright/test` 导入的 `test` binding（允许 import alias）：该 binding 的每次引用都必须是已批准 direct `test...()` API 的 root，所有 test/suite/hook 注册 callback 必须 inline；本地/容器/factory alias、computed/间接 test API 和 `test.extend` 都会拒绝。已批准 path 与仓库安装的 Playwright 1.61.1 `TestType` 保持一致，包括 `test.describe.fixme`、`test.describe.serial.only`、`test.describe.parallel.only` 及 `test.expect` 的 `soft`/`poll`/`configure`/`extend`/asymmetric matcher 入口；`test.info()`、configured/extended Expect 与 matcher 是明确的返回值边界，后续合法读取或调用不会被误判为 test binding alias。`test.skip`/`fixme`/`fail`/`slow` 的 conditional callback 必须 inline，并与 test/hook callback 一样参与 fixture 分类；fixture key 使用 AST 解码值，Unicode escape 不能隐藏浏览器 fixture，computed key 会 fail closed。模块或 suite 注册阶段只允许官方 test API、未被局部绑定遮蔽且参数中不含可调用本地绑定的 Node 内建调用及少量确定性全局调用；能接收 callback 的 safe-global path、Promise 或未解析构造器、本地注册 helper、非 Node 导入、namespace 解构、callback 型 factory、getter/解构/对象展开及 custom iterator 等隐式执行都 fail closed。此策略不声称跨模块分析 custom fixture，只是在无法证明绑定安全时拒绝，Stage 3A 再统一 UI fixture。分类器据此拒绝 node-db 中出现 `page`/`browser`/`context` fixture 或 UI 文件完全不使用浏览器 fixture。`node-db` project 无设备配置且每个 spec 只收集一次；UI spec 进入 `desktop`（1440×1000）。默认 reporter 对 Playwright 实际 suite 始终复核分类和 project；校验失败时先把已收集 suite 全部标为 skipped，阻止测试体副作用，再由 `onEnd` 返回失败。`--project` 与 Playwright 1.61.1 一致按大小写不敏感的精确名称或 `*` wildcard 选择，parser 与 reporter 共享同一 project selection helper。只有文件/行号、grep、grep-invert、shard、last-failed、only-changed、test-list/test-list-invert 会进入 partial，其他受支持参数仍逐一要求所有与所选 project 相交的 topology 文件完整出现，未知长参数直接拒绝。`.node.ts` 不在 Playwright testMatch 中，只由受控 Node runner 执行一次
- topology 实现按职责拆分：`playwright-cli-selection.ts` 解析 project/全集与局部选择，`playwright-spec-binding-facts.ts` 收集保守 AST binding facts，`playwright-spec-policy.ts` 执行注册期与 fixture 策略；`playwright-test-topology.ts` 只保留文件发现、声明聚合和兼容 re-export。依赖保持单向，config、runner 与 reporter 继续只依赖 facade
- dev 热更新可能导致 client 缓存过期；`lib/prisma.ts` 中 `isPrismaClientStale()` 会在缺少新 model delegate 时重建 client
- schema 变更后执行 `npx prisma generate` 并重启 dev server
- 旧 SQLite 数据不迁移；首次部署从空 PostgreSQL 库开始
- `20260803190000_remove_project_access_status` 会删除账号项目访问状态列与枚举，和仍读取旧列的进程不兼容。生产发布必须使用维护窗口：先构建新版本并备份数据库，停止旧 Web/cron/ws 进程，执行 `npm run db:deploy`，再启动新版本并验证账号登录、项目授权和人员/Task 搜索主流程。
- `20260804120000_add_termination_node_name` 为 `TerminationNode` 增加非空 `name` 并用数据库默认值 `Terminal` 回填既有行；迁移不修改历史计划时间、节点状态、审计或通知。部署后需验证默认/自定义名称的查询、模板和 Revision 传播，以及旧同刻计划仍可读取但不能作为新写入提交。
- `20260804150000_revision_time_marker_refactor` 在确认 `RevisionNode` 为空后增加 `revisionAt/reviewRound`、删除草稿提交字段与 `DRAFT` Revision 状态，并安装每 Task 单 Revision 候选 partial unique index。若发现任意旧 Revision，migration 会在破坏性 DDL 前失败，必须停止部署并人工决定转换方案。

### 常用命令

```bash
npm run db:deploy              # prisma migrate deploy（等待 PG 就绪）
npm run db:seed -- --super-admin-open-id=<openId> # 初始化首位统一超级管理员
npm run accounts:preflight    # 旧 schema 统一账号迁移只读预检
npm run accounts:validate     # 新 schema 统一账号迁移只读核对
npm run db:roles:validate      # 只读校验报销角色作用域；异常数据需受控修复
npm run db:studio              # Prisma Studio
npm run cron                   # 启动定时任务（独立进程）
```

## 文件上传

- 实现：`lib/file-upload.ts`，采购附件元数据：`lib/order-attachments.ts`
- 存储：`storage/uploads/<订单ID>/`
- 单文件 20MB；反馈图片单次合计 50MB；仍使用 Server Actions 的入口总上限 100MB（`next.config.ts` 中 `serverActions.bodySizeLimit`）
- 访问：浏览器 URL 保持 `/uploads/...`，由 `app/uploads/[...path]/route.ts` 校验登录和 FileAsset 权限后读取

报销发票、实物照片和报销截图使用 `app/api/uploads/staging/route.ts` 的单文件原始流上传。前端用 `XMLHttpRequest.upload.onprogress` 显示单文件和总进度，默认最多两个文件并发；临时文件写入 `storage/uploads/.staging/`，对应 `FileAsset.kind=TEMP_UPLOAD`，拥有者、订单、用途、客户端上传 ID 和 24 小时过期时间写入元数据。临时资产禁止通过附件读取路由访问，最终报销提交重新校验权限、订单归属、用途、MIME 和过期状态，再复制到正式订单附件并在原业务事务中推进状态；事务失败清理已转正文件，临时资产由 cron 兜底清理。

公网反向代理需要对 `/api/uploads/staging` 设置 `proxy_request_buffering off`，并将 `proxy_read_timeout` / `proxy_send_timeout` 设置为至少 900 秒；配置示例见 `service/reverse-proxy.conf.example`。

报销凭证保存通过 `removedInvoicePaths` 接收待删除发票路径数组（FormData JSON 字符串，省略视为空数组），服务端只允许在职申请人在 `PENDING_APPLICANT_DOCS` / `PENDING_FINANCE_REVIEW` 删除本订单有效发票。最终列表按旧发票减去删除项、再追加新上传计算，同时写入 `invoicePaths` 与兼容字段 `invoicePath`。所有凭证保存先以读取时的状态和 `updatedAt` 条件更新订单，再写明细，冲突整体回滚。

删除引用、`FileAsset` 清理标记和 `procurement.invoices.remove` 领域审计在同一事务提交；历史单字段发票缺少资产时补登记待清理记录。审计记录操作账号/人员、前后状态及发票路径的 SHA-256 引用，不保存下载路径。提交后复用文件清理和 cron 重试，待清理订单附件在管理员/所有者快捷授权前即拒绝访问。订单附件响应使用 `private, no-store, max-age=0`，避免后续浏览器缓存绕过删除检查；部署前已经缓存或下载的副本无法追溯撤回。单独删除不发送通知，初次提交仍沿用原 outbox 流程。

### 验收清单自动生成

采购人上传凭证时，系统根据 `templates/material-acceptance-list-base.docx`（由学校官方模板转换）自动填充表格、**电子签名图片**与日期，并按明细行数扩表；有实物照片时嵌入清单末尾照片区。

- 签名来源：用户在「个人设置」上传的 PNG/JPG（`User.signaturePath`）
- 验收人 1/2：对应车组、技术组组长；领用人：采购发起人
- 正式提交凭证前校验三方均已上传签名；预览可不含签名

- 实现：`lib/generate-reimbursement-docx.ts`（docxtemplater + image module）
- 模板源文件：`templates/material-acceptance-list-source.docx`
- 生成用 base 模板：`templates/material-acceptance-list-base.docx`（`npm run prepare:template` 产出）
- 更新官方模板后运行：`npm run prepare:template`
- Excel 导入、订单校验和验收清单共用 200 行上限，Word 表格按实际明细自动扩行。
- 报销实物照片通过“选择对应行号”批量勾选或输入行号范围，按当前保留的明细 ID 复用；选择其他照片组中的行会整组加入，防止引用断开；服务端拒绝不存在或循环的来源。每行或共用组支持 1～9 张，`PurchaseItem.photoPaths` 以 JSON 字符串保存完整集合，共用行保存同一集合，旧 `photoPath` 保留首张以兼容既有读取；读取空集合时回退旧单图。迁移 `20261108010000_add_reimbursement_photos` 回填历史单图，部署时先执行迁移再更新应用。重新选择文件会替换整组；所有图片沿用既有类型、大小、附件权限及失败补偿校验。Word 按每张照片路径合并展示，在图片下方标注对应行号；替换或删除明细后，只清理不再被保留明细引用的照片。

## 定时任务

`scripts/cron.ts` 使用 `node-cron`：

| 调度 | 内容 |
|------|------|
| 默认每日 08:30 | 从飞书通讯录扫描并同步本地人员（可用 `FEISHU_CONTACT_SYNC_CRON` 调整） |
| 每日 09:00 | 采购日报与采购停留催办分别调度；日报查询或发送失败不会阻断催办扫描，各自记录失败日志 |
| 每 10 分钟 | 上传清理队列与残留上传文件协调 |
| 每 10 分钟 | 采购预算阈值扫描 |
| 每 5 秒 | drain `NotificationOutbox`（进程内防重入） |
| 每秒 | 处理 `ProjectApprovalCommand`（进程内防重入，数据库租约与 claim token 防止重复执行） |
| 每分钟 | 检查项目管理提醒设置；每个业务日期与时间点由审计和事件键去重 |
| 每日 03:10 | 项目管理通知保留清理与完整性巡检 |

与 Next.js 主进程分离，生产环境用 PM2、systemd 或下文 **Docker** 中的 `cron` 服务单独拉起。

项目管理 cron 不只依赖进程内 boolean；每类保留任务先用 PostgreSQL transaction advisory lock 做跨实例互斥。Task、WorkSegment、站内通知和 outbox 的 S9 查询索引继续保留，原扫描 checkpoint 表已删除。

## Docker 部署

### 本地开发

```bash
docker compose up -d postgres
# 无 docker 组权限：./scripts/docker-compose-sudo.sh up -d postgres
```

应用在宿主机运行，`DATABASE_URL` 指向 `localhost:5432`。

### 全栈（app + cron + 审批长连接）

仓库提供 `Dockerfile` + `docker-compose.yml`，包含 **postgres**、**app**（Web）、**cron**（定时任务）与 **feishu-approval-ws**（审批卡片回调长连接）四个服务：

```bash
docker compose up -d --build
```

当前用户没有 Docker socket 权限时，可在 `.env` 或当前 shell 设置 `SUDO_PASSWORD` 后执行：

```bash
./scripts/docker-compose-sudo.sh up -d --build
```

`SUDO_PASSWORD` 仅在宿主机侧供 `sudo -S docker compose ...` 使用，不会注入容器运行时环境。

### 镜像说明

- 基础镜像 `node:20-bookworm-slim`
- 构建阶段：`prisma generate` + `next build`（构建时 `DATABASE_URL` 为占位 PostgreSQL 串）
- 启动入口 `docker/entrypoint.sh`：创建数据目录 → `npm run db:deploy` → 可选 seed → 启动进程

### 持久化（全栈 Compose）

| 挂载点 | 用途 |
|--------|------|
| `app-uploads` → `/app/storage/uploads` | 私有上传附件 |
| `../management_system_data/postgres` → `/var/lib/postgresql/data` | PostgreSQL 数据目录（宿主机 bind mount） |

### 环境变量

全栈 Compose 会为 app、cron 和审批长连接注入容器内 PostgreSQL 连接串。应用所需变量通过 `${VAR}` 从宿主机 `.env` 读取后显式注入容器（见 `.env.example`）；宿主机辅助变量如 `SUDO_PASSWORD` 不会传入容器。

| 变量 | 说明 |
|------|------|
| `APP_PORT` | 宿主机映射端口，默认 `3000` |

### 注意

- 双入口访问时不要设置 `AUTH_URL` / `NEXTAUTH_URL`；使用 `APP_ALLOWED_ORIGINS` 允许域名、内网 IP 和本机调试入口
- `NEXT_PUBLIC_APP_URL` 仅作为后台任务/cron 无请求上下文时的默认系统地址
- 更新代码：`docker compose up -d --build`

## 已知限制

- 采购订单支持审批终止、退回草稿及报销资料退回重新提交；相关操作由当前状态和角色权限限制
- 数据库和附件需按 README 的同一恢复点流程备份并定期隔离恢复演练；PostgreSQL 数据使用宿主机目录 `../management_system_data/postgres`
- `UserRole` 不会随首次登录自动分配，须 seed 或 `/admin` 配置
- Serverless 部署需将 cron 迁出

## 环境变量

完整列表见 [`.env.example`](../.env.example)。局域网调试可设置 `LAN_HOST` 或 `ALLOWED_DEV_ORIGINS`。

## 独立 Agent

`lib/agent/` 提供独立 runtime、受限业务 gateway、签名消息契约、模型适配器及 PostgreSQL 队列/草稿存储；进程分别由 `scripts/agent-runtime.ts` 和 `scripts/agent-gateway.ts` 启动。内部版本化 POST 接口为 `/internal/agent/v1/events` 和 `/internal/agent/v1/gateway`，后者仅允许 authorize/read/validate/reply，需服务鉴权和原始消息签名。模型只获得查询与本人草稿工具，不获得凭据、授权主体或通用执行能力。

业务 gateway 在导入现有 Prisma 查询模块前配置专用只读连接，并检查数据库角色没有写权限；身份解析只读已有 AccountIdentity，复用项目 readableWhere 和采购可见性/待办权限。runtime 使用现有 `pg` 依赖连接完全独立的 PostgreSQL；Agent SQL 迁移位于 `prisma/agent-migrations/`，按校验和记录，独立命令部署，不加入主 Prisma 迁移链。事件/回复去重、草稿乐观版本、账号串行与全局执行上限在该数据库实现。接收卡片创建和最终更新分别记录为 `agent_reply` 的 `RECEIPT`/`FINAL`；`agent_event.reply_target` 保存 gateway 签名的消息目标，与接收卡片成功状态同事务提交。最终答复仅更新该目标，无目标或更新失败不会创建新消息。完整部署和保留策略见 [AGENT.md](AGENT.md)。

`/admin/agent` 与 `/api/agent/settings` 通过现有超级管理员鉴权连接独立的 `/internal/agent/v1/admin` 管理服务（3013）。主应用仅持有管理服务地址及专用密钥，不持有 Agent 数据库或模型凭据；管理密钥与消息服务密钥分离。`agent_settings` 保存多套助手配置、模型列表、全局选择及乐观版本；API 密钥使用 AES-256-GCM 加密并绑定助手 ID。新增或修改配置会清除连接测试状态，修改当前助手还会暂停聊天；改变 API 地址必须重填密钥，防止旧密钥被带到另一个服务。切换或暂停递增配置 epoch，隔离历史、失效旧队列和待发送回复，草稿完成事务也检查 epoch。
