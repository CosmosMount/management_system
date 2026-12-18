# 消息发送与投递规则

## 会议投入填写提醒

- `meeting_work_segment_reminder` 由在职参会者手动发起，仅发送给选中的在职且绑定账号的本会议参会者，不附加管理员。未填写指没有与会议工作区间相交的未删除投入记录，不按自然周或填写次数判定。
- 使用现有 TASK 分类的强制站内通知与通知机器人 Outbox，不受该分类飞书偏好关闭影响，但保留全部禁发、允许名单和投递保护；无飞书身份者仍有站内通知。消息纯文本展示会议主题、北京时间工作区间、提醒人、行动说明和会议详情入口，不使用审批机器人。
- 审计、站内通知、Outbox 事务提交；会议级锁与请求标识保证同一请求重试不重复发送，新请求允许再次提醒。会议版本变化要求重新打开弹窗。历史保存实际选中对象和区间，投递结果由既有 Outbox 跟踪。

## 管理员全局进度总结

- 所有进度提醒卡片的“立即执行”均在开关左侧；只运行选中类别，不改启用状态或下一次定时时间。手动请求按操作账号、类别和 UUID 去重，失败重试复用原请求；再次独立执行使用新请求。原有提醒保持其收件规则，不因管理员发起而仅发给该管理员。
- 两类总结每个 Task 只列当前计划顺序中的第一个 ACTIVE 节点；没有进行中节点时明确标注，不展示后续 PENDING 节点。待审批事项独立汇总，不随节点展示筛选而遗漏。

- `project_management_global_summary_daily` 专供有效、无团队/技术组限制的 `SUPER_ADMINISTRATOR` 与 `PROJECT_ADMINISTRATOR`，不发普通成员或局部管理员。管理员执行入口与历史读取实时校验角色；飞书投递再次检查角色/人员状态，撤权后也无法读取原站内总结。
- 内容为项目、Task、当前计划待办节点、负责人、计划启动/节点截止、逾期/未激活风险和里程碑验收、计划修订、任务结束三类待审批的 Markdown 表格，无事项时明确提示。完整快照保存在执行记录；每次仅投递一条不超过 6000 字符的摘要，超长内容保留完整表格行并明确提示到执行记录查看全文，避免大量分段消息。飞书端参照报销明细使用 CardKit JSON 2.0：正文使用 markdown 元素，管道表格解析为原生 table 的 columns/rows，单元格使用 text 类型，最多展示 20 行、每页 10 行，超出明确提示查看全文；不再把表格源码交给 Markdown 渲染，也不截成普通通知的 180 字摘要。两类总结均走现有 CardKit 创建与发送链路，仍使用通知机器人、Outbox、收件权限和禁发保护。
- 使用通知机器人及现有 Outbox/投递保护；遵循普通 PROJECT 通知偏好，站内记录保留。自动事件键含上海业务日期、配置时间点；手动含操作人、requestId，通知保留固定 `part:1` 后缀。多个时间点分别汇总，重试相同请求不重复通知；不同手动请求可以再次发送。
- 管理入口：`/progress/notifications?view=settings` 的“管理员全局进度总结”。启用/禁用只影响自动调度，禁用时手动执行需确认；入队成功不等于送达成功，实际重试/送达状态由 Outbox 管理。
- 通知全文链接为 `/progress/notifications/summaries/<执行记录ID>`，可访问不在最近 20 条列表中的原始快照；详情查询将有效全局管理员条件与记录查询放在同一 SQL 中，撤权后不再返回正文。

## 个人进度总结

- `project_management_personal_summary_daily` 按每个在职且绑定账号的人员分别生成，不把所有人的总结群发给管理员。包含本人创建或仍参与的有效 Task；有效全局管理员另包含其待审批 Task。没有待办时发送明确的空状态总结。
- 复用普通 PROJECT 通知偏好、站内通知和通知机器人 Outbox，不追加超级管理员，也不使用审批机器人。每个人独立通知与全文记录，自动按上海日期/时间点去重，手动按独立请求去重。
- 每个 Task 只列首个进行中节点，审批独立汇总。全文仅对应在职账号可读取；包含管理员待审批信息时，撤权后禁止读取和后续飞书投递。完整 Markdown 存档，飞书仅发送有界摘要与本人专属详情入口。

本文档描述当前通知基础设施、采购、反馈和项目管理通知接入。项目管理使用 `channel=project-management` 的 payload 契约、站内通知、Task 生命周期事件和飞书 adapter。资源冲突通知事件已下线。

## 架构与边界

```text
业务事务
  └─ NotificationOutbox（eventKey 幂等）
       ├─ 普通逐条事件 → NotificationDeliveryBatch（可选短时聚合）
       └─ channel adapter（payload 校验、收件人、消息内容、用途）
            ├─ sendFeishuDirectMessage（身份、机器人、禁发闸、HTTP/CardKit）
            └─ email adapter → sendEmail（SMTP 禁发闸、邮箱 allowlist）
                 └─ NotificationOutboxRecipient（逐收件人结果与重试）
```

- `NotificationOutbox` 表示业务事件，`NotificationOutboxRecipient` 表示单个收件人的投递状态。成功收件人不会因其他人失败而重复发送。
- `lib/notification-outbox.ts` 是稳定 façade；通用入队/重试、claim/heartbeat、逐收件人协调和状态汇总分别位于 `lib/notification-outbox/` 下，不解析采购或反馈 payload，也不查询业务角色。`lib/notification-delivery.ts` 是投递组合入口，把通用 outbox 与 channel registry 连接起来。
- `lib/notification-channel-adapter.ts` 定义 adapter 契约，`lib/notification-channel-registry.ts` 只注册明确列出的 adapter；`procurement.ts`、`feedback.ts`、`project-management.ts` 与 `email.ts` 分别校验持久化 payload、`type`、`botKind`，计算并去重收件人、构造完整消息和声明消息用途。采购与反馈业务入队 helper 分别位于 `lib/notification-producers/`，不进入通用 outbox 核心。老师审核邮件使用独立 `channel=email` 逐收件人投递，不再用预写 `SENT` 的哨兵代替真实结果。
- `lib/feishu-message.ts` 是飞书 IM 私信统一传输层，导出 `FeishuMessage`、`FeishuMessagePurpose`、`FeishuSendResult` 和 `sendFeishuDirectMessage()`。它不理解业务状态或业务角色。
- 采购群 Webhook 由独立模块发送，不接入私信接口。SMTP 老师邮件也不属于飞书传输层。
- 采购 CardKit 快照、卡片 sequence 和后续更新仍由采购领域维护；统一传输层负责创建并发送卡片，成功结果返回 `cardId`。
- 采购通知持久化契约、订单明细映射和预算预警 payload 位于纯 `procurement-notification-contract`；采购收件人解析、订单消息、预算预警和每日汇总各自独立，`feishu.ts` 仅保留旧导入路径的兼容 re-export。

项目管理必须在业务事务中使用稳定 `eventKey` 写入 outbox，由自己的 channel adapter 处理。项目管理 Server Action 和领域 service 不得直接导入飞书传输层。Task 生命周期只允许入队站内通知和 `channel=project-management` outbox；真实飞书消息只能由 `lib/notification-channels/project-management.ts` 通过统一传输层发送。

Task、Project、Revision、风险和评论 mutation 的 Server Action 会在业务事务成功提交后调用非阻塞即时 drain，尽快 claim 新 outbox；`NOTIFICATION_DELIVERY_DISABLED`、allowlist 和 adapter 校验仍在原投递边界生效。独立 cron 每 5 秒扫描一次，继续作为进程提前退出、即时 drain 失败和积压消息的兜底；降低 cron 间隔不能替代业务生产者入队。

### 项目管理普通通知短时聚合

- 只有 `channel=project-management`、`purpose=notification`、`mandatory=false` 的普通飞书私信参与聚合；审批请求、强制通知、全局/个人每日总结、采购、反馈、邮件和群 Webhook 保持逐条投递。站内通知始终逐条保存，原始 `NotificationOutbox` 与 `eventKey` 也不合并。
- 聚合键为“通知机器人 + 单个飞书收件人 + `payload.category`”。首条事件打开固定窗口，后续同类别事件只在窗口截止前加入，不延长截止时间；每个收件人的事件集合和投递结果独立。
- `PROJECT_MANAGEMENT_NOTIFICATION_AGGREGATION_WINDOW_SECONDS` 默认为 `30`，允许 `0-300` 的整数；`0` 关闭聚合。批次截止后由下一次 drain 投递，因此正常存在最多约 5 秒 cron 扫描抖动；已经打开的批次保留创建时的截止时间。
- 单事件批次继续使用原卡片。多事件批次按时间列出最多 10 条标题、摘要、项目/任务和通知时间，超出部分显示数量并链接站内通知中心；所有用户文本使用纯文本元素。卡片发送成功后，批次内每条 recipient 与源 outbox 分别记录成功，失败则以整个未发送批次重试，不把批次拆成逐条消息。
- `NotificationDeliveryBatch` 使用独立 claim、heartbeat、退避和 fencing；发送前 adapter 再校验 payload、类别、用途和收件人在职状态。批次与源 recipient 的成功、失败或取消状态在同一事务回写，禁发开关、allowlist 和通知机器人边界不变。该功能只作用于部署后新建且明确标记为聚合投递的 outbox，不改写历史积压。

## 项目管理 P1-P6 通知接入

项目管理通知 payload 位于 `lib/project-management/notifications/contract.ts`，固定包含：

- `payloadVersion=1`
- `purpose=notification|approval_request`
- `category=PROJECT|TASK|MILESTONE|REVIEW|REVISION|WORK_SEGMENT|ACCOUNT_SECURITY`
- `title`、`summary`、`actorName`
- `entityType/entityId`、可选 `taskId/taskTitle`、`linkPath`
- `recipientOpenIds` 和 `mandatory`

入队 helper 位于 `lib/project-management/notifications/events.ts`：

- `createInAppNotificationTx()` 在业务事务内创建站内通知，`eventKey` 幂等。
- `enqueueProjectManagementNotificationTx()` 和非事务版本只写 `NotificationOutbox`，channel 固定为 `project-management`。
- `approval_request` 自动使用审批机器人；普通通知使用通知机器人。`milestone_review_submitted`、`revision_pending_review`、`termination_review_submitted` 和 `project_establishment_submitted` 可以声明 `approval_request`，其他事件不得持久化为审批机器人通知。

项目与 Task 生命周期服务会在同一业务事务中写站内通知和 `channel=project-management` outbox，事件包括：

下表列出原业务收件人；现行项目/任务运营事件会统一追加有效的全局超级管理员（`SUPER_ADMINISTRATOR`，全局范围、角色未撤销、关联 Person 为 ACTIVE），按账号去重。成员专属的任务分配/成员变化与项目成员加入通知只发送给实际受影响成员，不追加超级管理员；其他追加范围包括项目立项、信息更新、任务归属变化、结束/删除，任务更新、激活、删除/结束，里程碑今日到期/逾期及验收，计划修订待审批/结果/生效/取消，结束申请及结果，以及风险提出/解决和评论发布。仅有项目管理员角色的账号不因此新增订阅；原业务收件人不减少。新增超级管理员同样遵守普通飞书分类偏好，原强制事件仍强制，站内通知始终保留；缺少飞书身份不影响站内通知。普通事件没有有效超级管理员时不阻断业务，审批可用管理员校验保持不变。

该规则只作用于新产生的事件，不补发历史或改写已送达的站内/飞书记录；尚未投递的成员专属 outbox 会在投递前重新校验实际成员资格并取消错误收件人。账号安全仍仅通知被操作账号；零成员草稿创建仍不产生任务分配通知；普通投入增删改、评论删除及已退役事件不新增通知。成员变更等事件仍逐条创建站内记录和 outbox，符合上述条件时仅在飞书外发层按收件人与类别合成卡片；成员本人如果同时具备超级管理员身份仍只按同一账号去重接收一次。

| 场景 | outbox type | 用途 | 收件人 |
|------|-------------|------|--------|
| Task 草稿创建或成员变化 | `task_assigned` | 强制普通通知 | 本次涉及的有效 OWNER/PARTICIPANT |
| Task 基本信息更新 | `task_updated` | 非 mandatory 普通通知 | 操作人和更新前后有效 OWNER/PARTICIPANT，按账号去重 |
| Task 手动催促 | `task_urged` | 强制普通通知 | 当前有效 OWNER/PARTICIPANT、两类全局管理员及催促人，按账号去重；不扩大到所属 Project 全体成员 |
| Task 激活 | `task_activated` | 普通通知 | 有效 OWNER/PARTICIPANT |
| Task 草稿删除 | `task_deleted` | 强制普通通知 | 有效 OWNER/PARTICIPANT |
| Milestone 提交验收 | `milestone_review_submitted` | 审批请求 | 所有活跃全局管理员，按账号去重 |
| Milestone 验收结果 | `milestone_review_result` | 普通通知 | 提交人 + 所有 OWNER |
| Revision 待审批 | `revision_pending_review` | 审批请求 | 所有活跃全局管理员，按账号去重 |
| Revision 驳回 | `revision_result` | 普通通知 | 创建人 + 所有 OWNER |
| Revision 生效 | `revision_applied` | 普通通知 | 创建人 + 所有 OWNER |
| Revision 取消 | `revision_cancelled` | 强制普通通知 | 创建人、当前 OWNER、操作人和活跃全局管理员，按账号去重 |
| Terminal 结束申请 | `termination_review_submitted` | 审批请求 | 所有活跃全局管理员，按账号去重 |
| Terminal 驳回/要求修订 | `termination_review_result` | 普通通知 | 提交人 + 所有 OWNER |
| Task 结束申请通过 | `task_terminated` | 普通通知 | 有效 OWNER/PARTICIPANT |
| 账号角色变更 | `account_security` | 强制普通通知 | 仅被操作账号 |
| Project 提交/重提立项 | `project_establishment_submitted` | 审批请求 | 两类全局管理员 |
| Project 立项结果 | `project_establishment_result` | 普通通知 | 申请人、提交人和 Project 成员 |
| Project 结束/删除 | `project_completed` / `project_deleted` | 普通通知 | 申请人和 Project 成员 |
| Project 信息更新 | `project_updated` | 非 mandatory 普通通知 | 申请人、操作人和更新前后有效成员，按账号去重 |
| Project/Task 提出风险 | `risk_created` | 非 mandatory 普通通知 | 直接目标负责人、参与人、两类全局管理员和操作人，按账号去重 |
| Project/Task 解决风险 | `risk_resolved` | 非 mandatory 普通通知 | 直接目标负责人、参与人、两类全局管理员和操作人，按账号去重 |
| Project/Task 发布评论 | `comment_created` | 非 mandatory 普通通知 | 直接目标负责人、参与人、两类全局管理员和操作人，按账号去重 |

风险提出、风险解决和评论发布由 collaboration service 在业务记录与领域审计的同一事务内创建站内通知和 outbox。操作人作为普通候选收件人与其他人使用相同的偏好、活跃状态和飞书身份规则；非成员评论者也会收到自己的站内通知，关闭对应飞书偏好时不会获得特殊强制投递。Project 事件使用 `PROJECT` 偏好，Task 事件使用 `TASK` 偏好；FEISHU 关闭只过滤普通飞书候选，站内通知仍保留。除本次操作人外，Task 事件不会额外通知仅属于其 Project、但不是 Task 成员的人员。停用 Person 和没有 Account 的成员不会成为收件人，账号按 `accountId` 去重，飞书 `openId` 只在投递边界解析。评论软删除仅写 `pm.project.comment.delete` / `pm.task.comment.delete` 审计并进入近期动态，不创建站内通知或 outbox。

`updateTaskDraft` 与 `updateActiveTask` 在名称、内容、车组、技术组、优先级或关联 Task 实际变化时产生一条 `task_updated`；成员专属变化继续使用 `task_assigned`，所属 Project 变化继续使用 `project_task_changed`，仅发生这些专属变化时不重复创建 `task_updated`。`updateProject` 对名称、内容、头像和成员的一次组合保存只产生一条 `project_updated`，覆盖更新前后成员并停止在该入口额外产生逐人 `project_member_added`；立项重提和 Task 成员自动同步等其他来源仍保留原成员加入事件。两类更新事件都只记录中文变更项，不把完整描述、内部人员 ID 或头像路径写入消息。

Revision 创建和被驳回后的修改都会直接产生 `revision_pending_review`。事件键包含 `revisionId + reviewRound`；驳回结果键也包含对应 round，因此每轮送审和结果各自 exactly once，不会被上一轮幂等记录吞掉。Revision 不再产生独立 submit 通知或审计事件。

Revision 从 `PENDING_APPROVAL` 或 `REJECTED` 取消时，会在状态、候选计划、审计与新 `revision_cancelled` 通知的同一事务中，把该 Revision 所有轮次仍为 `PENDING/PROCESSING/FAILED` 的审批 outbox 和未完成 recipient 置为 `CANCELED`，并将旧站内审批请求标为已读。冻结时与 worker 一致按 outbox→recipient 加锁，避免处理中取消与 claim heartbeat 形成反向锁序。已发送 recipient 和历史卡片保留。adapter 在收件人规划和真正发送前都会校验 Revision 当前状态与审批轮次，失效轮次不会继续投递；不含 round 的早期 outbox 只按首轮兼容，Revision 已重提时会取消。已经进入飞书网络请求的消息无法撤回。

同一 Task 同时只允许一个未撤出的 `PENDING` Milestone Review、`PENDING_APPROVAL` Revision 或 `PENDING` Termination Review。门禁在 Task 行锁事务内、幂等重放之后检查：原 Review 使用相同请求键时返回原结果，不生成第二份审计或通知；不同请求键以及被其他审批占用的 Revision/Milestone/Terminal 请求均返回状态冲突，且不创建站内通知、outbox 或任何业务写入。审批通过、驳回、要求修订、取消或撤出后才释放门禁。Terminal 申请使用审批机器人；驳回和要求修订使用通知机器人；批准时不重复发送结果通知，而是用既有 `task_terminated` 通知全体有效成员。

Task 激活与结束通知使用持久化的 Terminal 名称表示结束节点，不再以结束条件充当节点名称。零 Milestone Task 激活时，`task_activated` 摘要会明确当前 Terminal 名称；`termination_review_submitted` 包含拟定结束结果、原因和总结，`termination_review_result` 与 `task_terminated` 都包含 Terminal 名称、拟定或批准后的结束结果、原因、总结和审批意见。所有事件继续经过站内通知和 durable outbox，不得直发。

Task 草稿创建时只通知请求中明确提交的成员；零成员草稿不创建 `task_assigned` 站内通知或 outbox，创建者也不会作为隐式负责人收到该事件。`updateTaskDraft` 与 `updateActiveTask` 的成员新增、移除或角色变化沿用同一强制成员变化语义：站内 + `mandatory=true` 的 `project-management` outbox，`purpose=notification`、`botKind=notification`，只使用通知机器人，不得路由到 approval bot。

账号安全变更由 `lib/account-management.ts` 在角色事务中写入。事件只通知被操作人，站内分类固定为 `ACCOUNT_SECURITY`，outbox 固定 `mandatory=true`、`purpose=notification` 和通知机器人。摘要包含操作人、角色授予/撤销、组织范围和时间。事件键以 `account-security:<action>:<稳定实体或变更 ID>` 开头，站内和飞书后缀分别保证幂等。报销角色通知也通过 `accountId` 解析当前 Identity；历史 `UserRole.openId` 不作为投递目标。删除项目访问禁用机制的 migration 只写 `source=MIGRATION` 审计，不创建站内通知或飞书 outbox。

Task 成员强制事件不得因缺少飞书 identity 或尚无 Account 而消失；已绑定活跃 Account 仍写按 Account 的站内记录。停用 Person 不创建新的站内通知或飞书候选。飞书候选只允许 `provider=FEISHU`、`tenantId=default` 且 trim 后非空的 `openId`，不会回退其他 tenant，也不会因最早一条 identity 为空而漏掉同一默认 tenant 的后续合法 identity。无法安全解析飞书目标时仍写 `mandatory=true` durable outbox，并在 payload `context.recipientResolution` 记录 `DEFAULT_FEISHU_IDENTITY_MISSING`、`FEISHU_OPEN_ID_MISSING` 或 `ACCOUNT_MISSING`；outbox 保留空候选而不猜测、替代或直发任何真实收件人。成员业务审计、站内记录和 outbox 与成员差异处于同一事务，任一晚失败全部回滚。新建和激活 Task 的常规成员收件人只读取有效 OWNER/PARTICIPANT；历史 LEAD/MEMBER/REVIEWER/VIEWER 不再取得成员通知。所有项目和采购 adapter 会在每次 outbox 重算及真正私信发送前再次校验 Person 为 `ACTIVE`，因此收件人离职后旧重试会取消而不会发送。

Revision 生效事务先把目标 `TaskPlanVersion` 切换为 `CURRENT` 并更新 `Task.currentPlanVersionId`，随后以更新后的 Task 上下文写 `revision_applied`。Work Segment 仅关联 Task，不再产生节点关联失效通知。

入队 helper 和 adapter 会拒绝 `type/payload.kind` 不一致、payload 结构错误、错误机器人类型和越界审批用途，并对 `recipientOpenIds` 去重。项目管理飞书卡片包含操作人、项目、任务、通知内容、相关事项、通知时间和最多 6 项中文业务上下文；审批请求按钮显示“查看并审批”，普通通知按钮显示“查看详情”。项目管理链接在入队前统一解析，同一结果同时写入飞书 payload 和站内通知：有 Task 目标时进入 `/progress/tasks/<taskId>`，即使 payload 同时包含 `projectId` 也以 Task 为准；只有 Project 目标时进入 `/progress/projects/<projectId>`。既有合法深链继续保留，包括 Terminal 的 `focus`、Project 立项的 `#establishment` 锚点和 Segment 到期确认的 `/progress?focus=<segmentId>`。Task 或 Project 已删除时分别进入 `/progress/tasks` 或 `/progress/projects` 列表，避免详情页 404；只有账号安全等没有 Project/Task 业务目标的通知才允许使用 `/progress` 或其既有入口。adapter 在投递前还会为 `linkPath` 为空或仍为旧 `/progress` 的未发送 outbox 按 `taskId/projectId` 重新推导目标，不修改、不撤回也不重发已发送的历史卡片。

用户可见内容统一使用“项目、任务、里程碑、计划修订、投入记录、结束节点”等中文名称；数据库实体名、枚举值、上下文字段名、收件人解析状态和策略版本不得展示。未知对象统一显示“相关事项”，未知上下文直接省略；旧 outbox 与旧站内通知中能够按完整系统模板识别的内部术语会在投递或读取时转换为中文，模板中的项目名、任务名和正文按原值重建。里程碑验收结果会在 payload 中明确记录摘要来自系统默认文案还是审批人意见；只有系统默认摘要允许做状态中文化，用户意见始终按原文展示。缺少来源标记的早期歧义摘要不做猜测性改写。`approval_request` 使用审批机器人用途；所有普通项目管理事件使用通知机器人，不能把审批机器人作为普通通知 fallback。里程碑、Terminal 提交以及计划修订创建/重新送审前会在全局审批人事务锁内重新查询收件人；没有有效全局管理员角色，或所有管理员都缺少 default tenant 非空飞书 openId 时，审批状态、审计、站内通知和 outbox 全部回滚，不生成无人可处理或确定无法投递的待审批记录。

资源冲突下线 migration 会删除 `RESOURCE_CONFLICT` 偏好与站内通知，以及 `resource_conflict_opened`、`resource_conflict_resolved` outbox；收件人投递行随 outbox 级联删除。已经送达飞书的历史消息无法撤回。

已退役的投入确认历史使用 `pm:segment:confirmation_due:<segmentId>:<endAt>` 和 `/progress?focus=<segmentId>`；旧链接不再提供确认操作，迁移保留的记录仍可定位，仅归档或已删除记录显示不可定位提示。站内通知在业务事件键后追加 `:inapp:<accountId>`，飞书 outbox 追加 `:feishu`；重复提交依赖唯一事件键保持 exactly once，逐收件人失败只重试失败者。`scanSegmentTransitions` 会把到期 Planned 推到 `PENDING_CONFIRMATION`、把进行中的 Planned 置为 `IN_PROGRESS`，但不会自动生成 Actual。

统一账号和 Task 成员/角色数据库迁移只追加 `source=MIGRATION` 的 `DomainAuditEvent`，不创建站内通知或 outbox，不会在上线时批量触达真实用户。单一 Task 审批门禁迁移同样不新建通知：它保留已发送历史，冻结被撤出审批对应仍可重试的 outbox 与未完成 recipient，并把相关未读站内审批通知标记为已读。

### 项目机器人交互审批

新产生的 `milestone_review_submitted`、`revision_pending_review`、`termination_review_submitted` payload 带版本化审批引用和送审快照。通过审批用途发送 CardKit 2.0 卡片；收件人仍为在职且具备全局权限的超级管理员、项目管理员，投递和执行时重新检查资格。里程碑、结束申请提供“通过／驳回／要求修订”，计划修订提供“通过／驳回”；后两种决定必须填写意见。卡片包含提交人、项目、任务、轮次，以及验收条件和证据、计划前后对照或结束影响。用户内容使用纯文本并限制展示长度，附详情链接。

卡片沿用报销卡片的紧凑摘要、加粗字段标签和自动换行按钮组，审批意见为两行输入框；“通过”“驳回”“查看详情”位于同一操作区。新送审的计划修订直接展示完整时间线图片，采用相同时间刻度列出修订前与拟定修订后的计划开始、全部里程碑、历史与本次修订、结束节点及计划／实际完成时间；长计划和长名称分页保留，图片可点击放大。不按位置推断节点对应关系。翻页只改变当前收件人的卡片，保存审批意见草稿；回调校验账号、机器人应用、在职审批权限和视图版本，重复或迟到回调不会回退页面。审批完成后仍可翻阅本轮快照，但不能再次审批。缺少时间线快照的旧卡片继续使用原有表格。摘要及文字降级内容转义，图片文本进行 XML 转义。

飞书卡片内的审批意见最多 1000 字，遵循 CardKit 输入组件上限；网页审批仍保留 2000 字上限。将卡片输入框的 `max_length` 配置得更高会被飞书以 `11310` 拒绝创建卡片。

点击按钮持久化指令后快速提示“已受理”，由 cron 异步执行。重复请求键和相同内容只执行一次，变更意见后复用请求键会拒绝；旧轮次、他人卡片、错误应用、撤权或停用账号均不能审批。网页审批与机器人审批共享事务入口；完成、驳回、要求修订或修订取消后，本轮未送达请求进入 `CANCELED`，对应站内审批待办已读，所有已跟踪卡片通过独立 `project-management-card-sync` outbox 更新为只读结果。卡片刷新沿用原发送机器人，普通结果消息仍使用通知机器人。

审批卡片同步有独立的每秒调度，每次最多领取并处理 4 条，每个 worker 最多并发 4 条，批次完成后由后续调度重新按优先级选择，普通通知失败或积压不会阻塞这条调度。outbox 持久化 `priority`：普通通知为 0，卡片同步为 10，实际审批人的结果卡片及操作失败提示为 20；同优先级按创建时间和 ID 排序。原有 claim、续租、按卡片串行化、禁发和 allowlist 校验继续生效；通用通知 worker 也可领取卡片同步作为兜底。

时间线数据在送审事务中冻结；后续编辑不修改这一轮快照。同一应用的收件人共享按快照、渲染版本和页码缓存的图片，不跨应用复用 image key。首次投递准备首页；翻页与失败恢复由独立 `project-management-timeline` outbox 通道处理，通用 worker 领取，审批结果的每秒 worker 不领取图片任务。图片渲染／上传不进入回调、业务审批事务或卡片更新锁；图片就绪后再排入快速卡片同步。图片失败时展示本页完整文字和重试入口，恢复遵循租约及退避，单个 outbox 请求最多 8 次；显式重新请求可继续恢复。禁发、allowlist 和收件人资格在准备图片前再次检查。

发送前持久化 CardKit ID，IM 请求使用稳定 UUID；重试复用已创建的卡片。独立审批应用不可用时按既有规则回退通知机器人，并记录实际机器人供回调和更新使用。未知发送结果超过 50 分钟后停止自动重发，错误记录提示核查飞书送达情况；不能盲目重置后补发。卡片更新按卡片串行化并读取最新结果，失败由 outbox 重试，遵循禁发开关、allowlist 和当前有效收件人校验。

项目立项及无审批引用的历史 payload 继续显示“查看并审批”链接。新迁移不补建卡片、不批量发送历史审批。回调必须由对应飞书应用的长连接接收；启用独立审批应用 fallback 时同时运行通知应用的长连接。两个机器人角色共用应用时，任一对应 worker 可接收回调。

### Task 手动催促

`task_urged` 仅允许有效且有任务查看权限的账号对 ACTIVE Task 发起，不要求编辑权限，也不受待审批事项门禁限制。可选信息最多 500 字；空白使用中性跟进提醒。同一 Task 通过任务行锁串行校验，所有人共享 5 分钟冷却；同一账号、任务和请求 ID 的相同正文重试返回原结果，不重复入队，变更正文则拒绝复用请求 ID。

催促服务在一个事务中写 `pm.task.urge` 领域审计、站内通知和 project-management outbox，审计时间作为冷却依据，不修改任务状态。收件人沿用评论范围，缺少飞书身份时仍保留站内通知；`mandatory=true` 绕过 TASK 飞书分类偏好，但不绕过通知机器人、禁发开关、allowlist、有效账号检查及逐收件人重试保护。提交成功仅表示投递已入队。

飞书卡片正文使用 `plain_text`，保留用户输入为文字，不将其解释为提及、Markdown 或操作链接。展示服务端快照中的催促人、任务、所属项目（独立任务显示“未关联项目”）、催促时状态、有效负责人、完整催促信息和时间，附任务详情按钮；不推断逾期或改变审批文案。自动提醒设置及其他通知事件的语义保持不变。

### 单一 Task 审批门禁迁移

`20260805120000_single_task_pending_approval` 必须在应用写入和通知 worker 都停止、`NOTIFICATION_DELIVERY_DISABLED=true` 的维护窗口执行。迁移撤出全部当前 Task Milestone/Revision 待审批并写确定性 `source=MIGRATION` 审计；对应 outbox 的 `PENDING/PROCESSING/FAILED` 状态会永久冻结为不可重试失败，未完成 recipient 同步冻结。只有本轮 `milestone_review_submitted` / `revision_pending_review` 站内审批请求会标记已读，复用同一 Revision ID 的上一轮 `revision_result` 等结果通知保持原读状态。已发送的飞书消息、站内通知、证据和投递历史不会删除，也不会发送额外撤出通知。迁移不选择或修改采购、报销、投入确认和关联复核通知。

### 旧待审批通知修复

早期全局管理员审批收件人切换不会删除已发送给旧 Task Reviewer 或项目 `GROUP_LEADER` 的历史站内/飞书记录，这些记录继续作为审计证据，但旧收件人不再拥有审批能力。在单一审批门禁迁移之前部署该历史版本时，需在通知 worker 保持禁发时运行幂等修复；当前版本会直接撤出仍待处理的 Task 审批，不应再为这些对象补建审批通知：

```bash
# 默认 dry-run，只报告待处理数量、管理员收件人和旧 outbox
npm run pm:repair-task-approval-notifications

# 写入修复；仍只写站内通知/outbox，不直接发送飞书
NOTIFICATION_DELIVERY_DISABLED=true \
npm run pm:repair-task-approval-notifications -- --apply
```

修复脚本只选择持有有效全局 `SUPER_ADMINISTRATOR` 或 `PROJECT_ADMINISTRATOR` 角色的账号，并按账号去重。没有可用全局管理员，或全部管理员都缺少 default tenant 非空飞书 openId 时，APPLY 会在冻结任何旧 outbox 前阻断。对每个仍为 `PENDING` 的 Milestone Review 或 `PENDING_APPROVAL` Revision，脚本在单独事务中冻结对应旧 `:feishu` outbox，以 `global-admin:v2` 版本化事件键创建管理员站内通知和 approval outbox，并写稳定 ID 的 `source=MIGRATION` 审计；任一对象失败只回滚该对象。全部待审批对象成功后，其他可重试的旧审批 outbox 也会被标记为冻结并写入明确原因。重复运行依赖事件键和审计 ID 保持幂等。

该脚本不会调用飞书传输层，也不会绕过 `NOTIFICATION_DELIVERY_DISABLED`、收件人 allowlist、outbox claim 或逐收件人重试。修复完成并核对无真实外发后，才可恢复正常 worker。

项目管理通知偏好按 Task、Milestone、Review、Revision 和 Work Segment 分类。站内通知是审计/待办兜底，始终写入且 UI 不提供关闭；`NotificationPreference(channel=FEISHU, enabled=false)` 只过滤普通飞书候选。`mandatory=true` 的关键状态与安全事件忽略普通关闭偏好，但仍经过 durable outbox、禁发开关、allowlist 和逐收件人重试，不能直发。停用 Person 仍可查看历史偏好，但页面开关为只读；服务端保存事务会重新锁定并复核 Person，停用后直接调用 Action 也返回 `FORBIDDEN` 且不写偏好或审计。

Milestone deadline scanner 使用 Asia/Shanghai 业务日期，事件键为 `pm:milestone:<milestoneId>:milestone_due|milestone_overdue:<YYYY-MM-DD>`；同一天重跑保持 exactly once。每日保留任务分批删除 90 天前已读站内通知、30 天前已发送项目管理 outbox 和 180 天前失败 outbox；未读站内通知不因该规则删除。所有测试继续设置 `NOTIFICATION_DELIVERY_DISABLED=true`。

## 飞书统一私信传输层

`sendFeishuDirectMessage()` 的调用方必须提供：

- 系统中的收件人 `openId`；传输层按实际机器人解析为 `open_id` 或 `union_id`。
- 明确的 `botKind`；用途校验会拒绝普通通知使用审批机器人。
- 明确的消息用途；普通通知不能选择审批机器人，只有审批请求可使用审批用途。
- `text`、普通交互卡片或 CardKit 三种消息之一。
- 只含事件键、实体类型等非敏感字段的日志上下文。

返回值明确区分 `sent` 和 `skipped`：成功结果报告实际机器人、`receiveIdType`、是否发生 fallback，以及 CardKit 的可选 `cardId`；跳过结果报告禁发或收件人不在 allowlist 的原因。调用方不得根据原始飞书响应自行拼接业务成功状态。

机器人路由：

- 通知机器人使用 `FEISHU_NOTIFICATION_APP_ID / FEISHU_NOTIFICATION_APP_SECRET`，未配置时回退 OAuth 主应用凭据。
- 审批机器人使用 `FEISHU_APPROVAL_APP_ID / FEISHU_APPROVAL_APP_SECRET`；未配置独立审批机器人时沿用通知机器人凭据。
- 独立审批机器人优先通过 `User.unionId` 以 `receive_id_type=union_id` 发送。缺少 `union_id` 属于投递失败，由 outbox 重试，不能静默跳过。
- 保留既有的“用户对独立审批应用不可用时改用通知机器人”fallback；结果和结构化日志必须标明实际机器人及 fallback。
- 普通通知没有审批机器人 fallback，也不能通过伪造 `botKind` 使用审批机器人。

## 投递安全与错误处理

- `NOTIFICATION_DELIVERY_DISABLED=true` 时，outbox drain 和即时 drain 触发不会真实投递；飞书私信、群 Webhook、IM 素材上传也必须在出口处跳过网络请求。
- SMTP 最终出口同样强制检查 `NOTIFICATION_DELIVERY_DISABLED`；配置 `EMAIL_DELIVERY_ALLOWED_ADDRESSES` 时，只允许列表内的规范化邮箱。自动化测试不得绕过该出口保护。
- `FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES / OPEN_IDS / UNION_IDS` 是真实投递 allowlist。业务 payload 和 outbox 保留完整候选人，统一传输层在最后出口拦截不允许的收件人。
- 自动化测试始终启用禁发开关，不得发送真实飞书消息。人工调试脚本还必须显式满足 `CONFIRM_SEND_FEISHU=true`，并继续通过禁发与 allowlist 检查。
- token、凭据、完整卡片 payload、用户敏感数据和飞书原始错误响应不得写入日志或 outbox `lastError`；token、IM 与 CardKit 失败只保留安全的 code/status 和少量已知错误分类。
- 单个收件人失败不回滚业务事务，也不改变其他收件人的成功状态。网络失败、缺少 `union_id` 和临时收件人查询失败按 outbox 退避策略处理；未知 channel、非法 payload、`type/payload.kind` 不一致或非法机器人用途属于终止配置错误，直接冻结为最大重试次数，等待人工修正后重置。
- 审批事件必须至少解析出一个真实私信审批人；群 Webhook 成功不能代替审批待办私信，也不能令只有 Webhook 目标的审批 outbox 标记为 `SENT`。
- 业务状态变化与 outbox 记录应在同一事务中提交；重复入队依赖稳定 `eventKey` 幂等。
- outbox 与 recipient claim 必须比较扫描时的 `status/attempts/lockedUntil` 和可投递时间；外部 SMTP/飞书发送期间会持续在同一事务续租父子 claim，完成与失败回写以最新租约 fencing，慢请求不得被另一 worker 重复发送。
- adapter 每次重试都会重新计算当前合法收件人；尚未发送且已撤权的 recipient 会标为 `CANCELED`，不会继续投递。协调过程不会抢占租约仍有效的 `PROCESSING` recipient；该次投递完成或租约过期后再按最新资格收敛。已成功记录保留为历史审计，不会回滚或伪装成未发送。
- 老师审核邮件同时绑定订单 ID 与本轮 `statusEnteredAt`。订单离开该轮老师审核，或退回后重新进入新一轮老师审核时，旧邮件 outbox 与未完成 recipient 会进入 `CANCELED`，不会恢复投递；`CANCELED` 父 outbox 不允许通过现有人工重试入口恢复。当前通用保留任务不清理采购/邮件 outbox，因此这些记录按审计历史保留，后续如增加保留周期必须单独评审。

## 采购消息

订单状态变化通过现有 `enqueueOrderNotification*` façade 入队，内部由 procurement adapter 投递。`orderNotificationEventKey(order)` 继续使用订单 ID、状态和 `statusEnteredAt` 区分审批轮次。

采购卡片标题按当前环节明确区分技术组组长审核、老师审核、采购通过待发起报销、凭证上传、报销资料处理、申请人确认、完成、关闭和驳回。卡片正文只显示中文状态、申请人、车组/技术组、单号、金额、操作人、操作提示和必要的业务说明；内部订单状态枚举和回调 action 不得出现在用户可见内容中。

### 订单状态

| 场景/状态 | 用途 | 渠道 | 收件人 |
|---|---|---|---|
| `MANAGEMENT_REVIEW` 技术组组长审核 | 审批 | outbox 私信 + 采购群 Webhook | 本轮快照中尚未通过的全部技术组组长；群内发摘要 |
| `TEACHER_REVIEW` 老师审核 | 审批 | outbox 私信 + Webhook + 邮件 | 匹配技术组指导老师 |
| `PURCHASE_APPROVED` 采购已通过 | 通知 | outbox 私信 | 采购申请人，可从同一订单发起报销 |
| `PENDING_APPLICANT_DOCS` 待申请人上传凭证 | 通知 | outbox 私信 | 采购申请人 |
| `PENDING_FINANCE_REVIEW` 待报销员处理 | 审批 | outbox 私信 + Webhook | 采购人在订单指定的在职报销员 |
| `PENDING_APPLICANT_CONFIRM` 待采购人确认收款 | 审批 | outbox 私信 | 采购申请人 |
| `COMPLETED` 已完成 | 通知 | outbox 触发 Webhook | 采购群摘要，通常无角色私信 |
| `REIMBURSEMENT_CLOSED` 报销已关闭 | 通知 | outbox 私信 | 采购申请人，包含关闭人和原因 |

采购人撤回原单不另发消息。原环节待发送的状态通知、定时催办在投递前按状态及进入时间失效，已跟踪的审批卡片在撤回后异步刷新为只读。审批与催办卡片的通过、退回按钮绑定本轮环节进入时间；撤回过的订单不再接受未携带该时间的旧审批卡片。

关闭报销通知注明管理员选择的“计入已完成支出”或“不计入支出”。订单仍为报销已关闭，不发送确认到账或完成通知。选择、关闭状态、审计及通知 outbox 同事务写入。

报销员上传截图后，确认卡片明确要求采购人在全部款项实际到账后确认收款；新回调为 `procurement_confirm_receipt`，旧 `procurement_confirm_reimbursement` 回调仅提示打开订单，不能完成订单。收款确认与时间戳、审计、完成通知 outbox 同事务提交；重复确认不追加事件。完成通知使用通知机器人并沿用采购群摘要路由。

每次提交采购时，全部在职技术组组长按账号去重并固定为该轮名单，逐人通过后才进入订单所属技术组的老师审核。只有本轮尚未处理且仍有权限的组长能驳回，超级管理员保留原有驳回权限。已撤权或停用的组长不会继续收到私信，也不能审批旧轮次；管理员可退回草稿后让申请人重提以生成新名单。催办只通知本轮仍未通过且角色有效的组长。老师通过后写入采购完成时间并通知申请人；申请人主动发起报销才进入凭证上传环节。采购未通过、报销关闭或已发起时均不会发送待发起报销提醒。
待报销员处理时，通知和定时催办只解析订单 `reimbursementAccountId` 对应的当前有效身份，不使用历史 `FINANCE` 角色回退。采购人在此阶段更换报销员会在同一事务记录审计并入队新处理通知；采购状态通知保存指定账号快照，投递前复核快照及当前收件人，取消发给旧报销员的待发送记录。指定人停用或未指定时不向其他车组人员转发。

订单进入 `TEACHER_REVIEW` 时，采购私信 outbox 与 `channel=email/type=teacher_review_email` 邮件 outbox 在同一业务事务创建；邮件正文包含操作人、提交动作和订单状态。邮件成功后才标记对应 recipient 为 `SENT`，临时 SMTP 失败按 outbox 退避重试。
所有声明为审批用途的订单状态都要求至少一个真实私信收件人。角色配置为空时，本轮不会发送群 Webhook，outbox 保持可重试失败，避免群摘要成功掩盖无人可审批。

### 结果、运营与催办

| 场景 | outbox type | 用途/渠道 | 收件人 |
|---|---|---|---|
| 采购被驳回 | `procurement_rejected` | 通知；Webhook + 私信 | 群摘要 + 采购申请人 |
| 审批退回草稿 | `procurement_return_draft` | 通知；Webhook + 私信 | 群摘要 + 采购申请人 |
| 要求重新提交凭证 | `applicant_resubmit` | 通知；Webhook + 私信 | 群摘要 + 采购申请人 |
| 预算阈值预警 | `budget_threshold` | 通知；私信 | 对应兵种组组长；按兵种组+周期+阈值生成稳定事件键，不再通知技术方向组长；仅有旧技术方向预算行时，已入队的组级事件键也是恢复最近提醒阈值的持久化事实 |
| 采购日报 | 无 outbox | Webhook | 采购群 |
| 在途订单停留催办 | `scheduled_reminder` | outbox 逐收件人私信 | 当前处理人 |
| 采购通过满一个自然月未发起报销 | `scheduled_reminder` | 通知机器人 outbox 私信，每个北京时间日期最多一次 | 采购申请人 |
| 采购人手动催促 | `manual_reminder` 仅作限流哨兵 | 当前状态决定的私信；老师环节可附加邮件 | 当前处理人 |

采购日报与定时催办在每日 09:00 分别调度；日报查询或 Webhook 发送失败不会阻断催办扫描，各自记录失败日志。确认收款催办从进入 `PENDING_APPLICANT_CONFIRM` 起算一个北京时间自然月，届满后每日提醒，确认收款后停止；进入该状态时的首次通知保持不变。其他在途催办在当前环节停留满 24 小时后开始。确认收款催办按北京时间日期每天最多入队一次，其他在途催办距上次入队须满 24 小时。未发起报销催办从 `purchaseApprovedAt` 起算一个北京时间自然月，此后每天扫描一次。两类扫描均分批读取候选 ID，订单锁内复核状态、审批方和收件人，以轮次及日期槽生成稳定事件键，并在同一事务更新 `lastReminderAt`。该时间表示入队，不代表送达。outbox 按收件人保留成功和失败历史，只重试失败者；投递前重查订单状态、轮次和当前角色，过期或撤权后取消未发消息。采购日报和手动催促仍通过统一飞书传输层或独立 Webhook 模块，继续受禁发开关、allowlist、机器人用途和日志脱敏约束，不能自行获取 token 或直接调用 IM API。

### CardKit 与回调

| 场景 | 规则 |
|---|---|
| 审批/确认私信卡片 | 使用统一传输层发送 CardKit，采购领域保存返回的 `cardId`、快照和 sequence |
| 卡片状态刷新 | `lib/feishu-procurement-card-sync.ts` 按订单状态刷新已有卡片，防止展示过期按钮 |
| 卡片按钮回调 | `scripts/feishu-ws.ts` 按 `FEISHU_WS_BOT_KIND=notification|approval` 接收；发送审批卡的机器人必须有对应 WS worker |
| 回调鉴权 | 操作人映射回系统用户后复用服务端采购权限和状态校验 |

## 反馈消息

反馈事件通过现有 enqueue façade 写入 `channel=feedback` 的 outbox，由 feedback adapter 校验 payload、解析收件人并构造普通通知消息。

| 场景 | outbox type | 用途 | 收件人 |
|---|---|---|---|
| 新反馈提交 | `created` | 通知 | 所有统一超级管理员 |
| 管理员回复反馈 | `reply` | 通知 | 反馈提交人 |
| 普通用户补充反馈 | `reply` | 通知 | 所有统一超级管理员 |
| 反馈状态更新 | `status` | 通知 | 反馈提交人 |

## 维护门禁与测试

- 飞书 IM 消息 API 只能由 `lib/feishu-message.ts` 调用；CardKit API 只能由 CardKit 模块调用；Webhook URL 只能由 Webhook 模块调用。
- adapter 测试覆盖 payload/元数据校验、真实与独立传输收件人、机器人用途、未知 channel、eventKey 幂等、首次解析恢复、锁恢复和逐收件人重试。
- 传输层使用 mock HTTP 覆盖禁发、allowlist、`open_id`/`union_id`、双机器人凭据、fallback、text/交互卡片/CardKit 和错误脱敏。
- 采购、反馈回归必须验证收件人、消息信息完整性、机器人用途以及 CardKit 跟踪；测试不得联系真实收件人。
- 项目管理测试必须验证 outbox 入队、payloadVersion、机器人用途、生命周期事件、收件人去重、完整卡片内容、recipient 级重试和禁发回归；普通通知聚合还要覆盖同收件人/同类别合并、跨类别隔离、固定窗口、单条原卡片、10 条展示上限、批次失败重试和源 outbox 状态汇总。测试还必须解析卡片按钮并断言由受信任应用域名与规范 `linkPath` 组成的完整绝对 URL，覆盖旧 `/progress` payload 的投递时推导。自动化测试必须 mock 飞书 HTTP，不能联系真实收件人。

## Agent 私聊回复

可选 Agent 默认关闭，只处理通知应用中的私聊文本。现有事件接收器增加可选的消息转发回调，卡片处理器保持原路径；同通知/审批应用 ID 复用同一 WS worker。Agent 的“思考中”接收提示与最终答复保存在独立数据库的 `agent_reply`，以 `(id, kind)` 区分，前者创建飞书 Markdown 卡片，后者通过 IM 消息 PATCH 接口原位替换同一卡片；提示展示处理流程，不输出模型内部推理。模型异常和执行过期也会生成安全失败答复。不向业务 NotificationOutbox 或站内通知写入聊天记录。

创建通过 `sendFeishuDirectMessage`，固定通知机器人和 notification 用途，只投递给签名原始事件对应的对话人，使用稳定幂等键。更新由独立 `lib/agent/reply-update.ts` 执行，仍只使用通知机器人；gateway 验证消息目标与原始事件、账号的签名绑定，不能替换其他会话的卡片。所有已绑定、在职用户均可使用；发送前重新验证账号状态、角色快照和业务来源，运行时还检查当前助手配置 epoch；继续遵守 `NOTIFICATION_DELIVERY_DISABLED` 与既有收件人 allowlist。投递前故障有限重试；gateway 回复并发与查询分离，只有明确确认未开始处理的拥塞拒绝可以退避并重新排队，重新领取仍检查权限、epoch、三次尝试和三分钟期限。普通 429/503、创建或更新结果不确定时不能据此重发，不确定投递留作 `UNCERTAIN`。缺少已确认的消息目标时取消最终更新，更新失败不另发第二条消息，原卡片可能停留在“思考中”。管理员切换助手或暂停聊天会取消旧的未发送回复；已经开始发送的请求仍可能完成。暂停 Agent 不改变全局通知开关，详见 [AGENT.md](AGENT.md)。

## 投入确认事件退役

普通投入的新增、修改、软删除只记录审计，不产生站内或飞书通知。`segment_confirmation_due` 已停止生产，专属状态扫描 cron 和提醒偏好入口移除，历史消息仍可安全读取。

`20260907120000_unify_work_segments` 在停写并暂停 worker 后，只取消 `channel=project-management`、`type=segment_confirmation_due` 的 `PENDING/PROCESSING/FAILED` outbox 与未完成收件人，清除锁并记录退役原因；对应未读站内通知标记已读，已发送历史及其他事件不变。投递层拦截退役事件，不发信、不因旧载荷无限重试。禁发、allowlist、两类机器人及统一 outbox 保护不变。

## 项目管理审批催促

- `approval_urged` 用于里程碑验收、计划修订和任务结束申请的人工催促，不改变审批状态、顺序或截止时间。
- 发起人可在任务工作台选择当前有效审批人，默认全选；服务端提交时重新校验审批仍为待处理、目标仍在职且具备全局审批权限，客户端选择结果不作为授权依据。
- 催促通过站内通知和通知机器人发送，不使用审批机器人；继续遵循 Outbox、禁发保护、收件人状态校验和投递重试规则。
- 审批催促不设时间间隔限制，每次独立请求均可再次发送；保留相同 `requestId` 的重复请求检查。审计事件保存发起人、审批类型、审批记录和实际收件人快照。普通任务催促的 5 分钟冷却不变。
