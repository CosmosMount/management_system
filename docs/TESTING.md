# 测试手册

个人总结及所有进度提醒的独立执行涉及个人收件隔离、禁用手动执行、同请求重试、每日多时间点补执行、首次初始化不复活已删除配置，以及每 Task 仅首个 ACTIVE 节点。本轮按用户要求未运行测试或完整门禁；已有相关断言随接口更新不代表验证通过，发布前仍需按本手册在隔离环境验收。

会议投入提醒定向验证使用 `npm run test:e2e -- tests/meeting-records.spec.ts tests/meeting-records-ui.spec.ts`，覆盖参会者权限、区间边界、停用/无账号、重复请求与独立重发、站内/通知机器人队列以及桌面和窄窗口弹窗操作。只通过官方隔离数据库和飞书禁发保护执行；完成门禁为 `npm run check` 与完整 `npm run test:e2e`。

管理员全局总结定向验证：`npm run test:e2e -- tests/admin-global-summary.spec.ts`；Markdown/通知契约使用 `npm run test:node`。覆盖有效与撤权管理员、普通/局部/停用拒绝、手动/自动幂等、Outbox 失败回滚与安全失败记录、配置与立即执行 UI。本功能按需求仅验收桌面 `1440×1000`，不做窄屏专项。测试仅通过官方 runner 使用隔离 PostgreSQL、受控服务和飞书禁发保护，不使用开发库。此通知/数据库改动仍要求 `npm run check`、完整 `npm run test:e2e` 和隔离库迁移兼容性/schema drift 验证，定向结果不能代替完整门禁。

本文档用于人工测试、Playwright 仿真测试和 subagent 测试执行。执行测试时不要提交本地 cookie、截图、HTML 快照、数据库文件或 `.tmp/` 内容。

本文档同时定义全功能回归范围；页面 smoke 只覆盖主要入口和少量浅交互，不能等同于全功能通过。完整结论必须覆盖下述静态、业务闭环、并发和迁移层级。

浏览器测试统一使用 `desktop` project。窄窗口检查在同一测试中调整窗口宽度，沿用同一权限和业务功能；窄屏导航使用抽屉，普通表格可重排为字段卡片，比较型表格和画布保持局部滚动。`project-management-s3-shell.spec.ts` 覆盖窄窗口导航与会议入口，`functional-panels.spec.ts` 覆盖职责和账号表格，`project-management-ui-routes-responsive.spec.ts` 覆盖投入创建范围操作与网络失败重试；仍须通过官方 runner 使用隔离数据库和通知禁发保护。

## 项目／任务／会议匿名名称预览

定向入口：`npm run test:e2e -- tests/project-management-link-preview.spec.ts tests/project-management-link-preview-query.spec.ts tests/project-management-notification-link-path.spec.ts`。仅通过官方 runner 使用隔离 PostgreSQL、受控服务和飞书禁发保护。

覆盖原始 HTML head 的 title／Open Graph、普通和抓取器 UA、无 JavaScript 访问、GET／HEAD、所有业务状态、名称实时更新、软删除／非法 UUID 的统一 404、数据库故障的脱敏 503、最小公开返回字段、私有内容不泄露及无审计／outbox 写入。登录按钮保留时间线参数和浏览器锚点；登录后访问完整详情。会议同样覆盖主题预览、内容与参会人保密、改名、无效 ID 和登录回跳。检查列表／会议模板／新建／编辑／修订／附件／API／内部处理器和非文档请求仍需认证，并在桌面 `1440×1000`、窄窗口 `393×851`、`360px` 验证长名称、HTML 注入转义、键盘焦点和无横向溢出。

认证入口及路由改动的完成门禁为 `npm run check`、完整 `npm run test:e2e` 和 `npm run build`。上线后由用户粘贴项目／任务／会议链接至飞书，验收名称预览和登录回跳；自动化不发送真实飞书消息，标准元数据验证不代表第三方卡片缓存已刷新。

## 手机界面与视觉审查

定向入口：`npm run test:e2e -- tests/mobile-shell.spec.ts tests/mobile-procurement.spec.ts tests/mobile-project-management.spec.ts tests/mobile-auxiliary.spec.ts`。覆盖桌面 1440×1000、393×851 和 360px 窄屏，以及共享导航的 768/1024px 断点两侧。真实触摸事件在官方 runner 内创建的触摸上下文中执行，不另开不受控数据库或浏览器测试入口。

- 壳层：完整导航、角色入口、同路径查询切换、抽屉关闭/焦点、旋转后状态和主内容实际宽度。
- 采购：长明细及完整操作、Excel 错误弹层、草稿编辑表单在主内容区水平居中、同一表单/文件跨宽度保留、草稿持久化、报销校验和 BOM 下载。
- 项目：列表/详情/审批/会议/通知截图、Composer 节点勾选/批量移动/边界/撤销、触摸滑动不写业务数据、投入编辑保存。
- 其他：反馈各会话草稿/图片/返回与创建回复、物资登记/二维码下载/领用/照片归还、管理员角色和历史/拒绝访问、签名上传。

用例通过 `testInfo.outputPath` 保存截图，关闭截图时的动画，布局截图先回到页面顶部。人工逐张查看手机与桌面截图，记录发现、修正和复查，不能只用“无页面横向溢出”代替视觉审查。截图、trace、cookie 和报告仍只保存在被忽略的产物目录。完整验收还需 `npm run check`、完整 `npm run test:e2e` 和 `npm run build`。

真机 OAuth、软键盘、相册、文件下载、剪贴板与 Web Serial 能力需另在对应设备/浏览器实际检查；自动化结果不声称完成真机认证。实施进度与本轮证据见 [手机界面实施清单](MOBILE_INTERFACE_PLAN.md)。

## 采购明细导入与共用实物照片

定向入口：`npm run test:e2e -- tests/procurement-shared-photos.spec.ts tests/procurement-list-docx.spec.ts tests/procurement-invoice-removal.spec.ts tests/procurement-upload-atomicity.spec.ts`。使用官方 runner 的随机隔离 PostgreSQL、受控服务和飞书禁发保护。纯导入及复用关系校验纳入 `npm run test:node`。

覆盖 Excel 200/201 行、追加总数上限与保存，桌面 1440×1000 和 393/360px 窄屏，按图片勾选行号、区间批量选择、全选/取消、跨组选择、多行共用新照片和已有照片、解除共用、替换/删除后的资产保留、非法来源与循环拒绝；解析生成的 Word 验证单图合并及图片下方的全部对应行号。生成器依赖附件存储模块，因此 Word 用例在 node-db project 执行。上传行为的完成门禁仍为 `npm run check` 与完整 `npm run test:e2e`。

## 全功能回归分层

配套物资复用物资管理定向命令，并由 `material-soft-delete-migration.spec.ts` 覆盖新增 `pairKey` 的前向兼容和不可变约束。业务回归覆盖两类名称、价格和技术组，相同序号成套，重复登记幂等，扫描任一件整套领用归还，相同时间与领用人，其他用户拒绝，第二件写入失败整套回滚，一张照片分别绑定两条历史，详情及台账配套提示和整套删除。数据库测试只通过官方 runner 的随机隔离 PostgreSQL 执行，不向真实飞书收件人发送消息。

物资批量登记定向验证使用 `npm run test:e2e -- tests/material-management-concurrency.spec.ts tests/material-management-ui.spec.ts`，仅通过官方隔离数据库、受控服务和飞书禁发保护运行。覆盖名称与数量、逐件二维码/单价/审计、并发幂等重试、批量中途失败回滚、100 件上限与名称长度边界、停用人员拒绝，以及 Desktop `1440x1000` 和同一界面的窄窗口操作。

物资软删除在上述两个 spec 中覆盖登记人/超级管理员允许、普通人/项目管理员/停用/撤权拒绝、权限锁并发撤权、领用竞争、审计失败回滚、重复删除、台账计数、历史和照片保留、旧二维码及请求重放拒绝，以及桌面和窄窗口的确认/取消/冲突错误/已删除只读状态。新增 `material-soft-delete-migration.spec.ts` 从真实前置迁移链构造既有物资、领用及审计，在额外随机本机 `_test`/shadow 数据库显式运行 `npm run db:deploy` 两次和两种 Prisma schema drift 检查。定向命令为 `npm run test:e2e -- tests/material-management-concurrency.spec.ts tests/material-management-ui.spec.ts tests/material-soft-delete-migration.spec.ts`；仅使用官方 runner 和飞书禁发保护。

- **L0 静态与构建**：`npm run check`、migration drift 和 `npm run build` 全部通过；warning 必须记录并分级。
- **L1 页面与权限冒烟**：匿名与登录状态访问首页、采购、反馈、项目管理、物资管理、管理员和附件入口；Desktop `1440x1000` 与 Pixel 5 均无 500、Next error overlay 或横向溢出。
- **L2 单账号浅交互**：反馈筛选与 `selected`、采购列表与详情、项目管理规范 URL/筛选/画布、物资台账/二维码、管理员筛选均可刷新复现，且控制台无未处理错误。
- **L3 业务闭环**：在独立 PostgreSQL 测试库中完成采购申请至报销、反馈创建/回复/关闭、Task/Project/Segment/审批、物资登记/领用/归还以及管理员角色和预算流程；同时核对数据库、审计、outbox 和文件补偿。
- **L4 并发与一致性**：覆盖订单号、审批、Task/Segment 锁竞争、物资并发领用与扫码重放、outbox claim/heartbeat/逐收件人重试、event key 幂等和飞书禁发/allowlist/机器人边界。

全功能环境至少准备申请人、车组组长、技术组组长、超管和报销员五类账号；采购各状态、待处理/处理中/已关闭反馈、多个 Task 状态及投入时间区间、部分失败 outbox 与迁移前 fixture。所有写入场景必须使用 runner 创建的随机 `_test` PostgreSQL 和测试上传目录。

### 自动化测试定义清单

按钮配色回归由 `ui-classnames.node.ts` 验证自定义 13px 字号与前景色独立合并；`procurement-receipt-ui.spec.ts` 在 `1440x1000`、`393x851` 和 `360x851` 检查蓝底白字、悬停、焦点，并通过受控请求检查提交中的禁用配色。分别使用 `npm run test:node` 和 `npm run test:e2e -- tests/procurement-receipt-ui.spec.ts`，后者沿用官方隔离数据库和飞书禁发保护。

前端发布版本由 `frontend-version.node.ts` 覆盖标识验证、保留 URL 参数及锚点、刷新限流；`frontend-version.spec.ts` 在 desktop 验证公开版本接口的 no-store 响应、同源清缓存入口、自动整页更新、Cookie／草稿存储保留、旧资源防循环、编辑保护及异常响应／断网不导航。定向运行 `npm run test:e2e -- tests/frontend-version.spec.ts tests/project-management-ui-project-list.spec.ts`，仍由官方 runner 管理隔离数据库及禁发保护。该功能涉及根布局、代理边界和 Next.js 配置，完成时还需 `npm run check`、完整 `npm run test:e2e` 和 `npm run build`；本机普通开发服务仅作公开版本及静态 CSS 的只读检查，不承载数据库测试。

项目总览行内 Task 摘要由 `project-task-summary.node.ts` 覆盖取消任务排除、其他终态计数、紧急排序和时钟更新；`project-management-project-list.spec.ts` 验证草稿／进行中摘要、最小 DTO、可见范围、软删除及项目游标分页，`current-node-deadline.spec.ts` 同时校验列表摘要的当前计划期限口径。`project-management-ui-project-list.spec.ts` 在 desktop 验证两行上限、`+N` 弹层、长名称与多人提示、键盘操作、期限刷新、项目／任务导航、空概览和完成进度。定向命令为 `npm run test:e2e -- tests/project-management-project-list.spec.ts tests/project-management-ui-project-list.spec.ts tests/current-node-deadline.spec.ts`，必须通过官方 runner 使用随机隔离数据库及飞书禁发保护；Node 用例使用 `npm run test:node`。这些定向结果不能替代跨层改动所需的 `npm run check` 和完整 `npm run test:e2e`。

当前节点到期展示由 `current-node-deadline.node.ts` 覆盖准确截止时刻、72 小时边界、里程碑指针优先/结束节点回退、终态与非法数据排除和预览排序；`current-node-deadline.spec.ts` 核对各授权读模型及画布适配的一致性、历史/候选计划隔离、等待审批的当前节点和非当前审批排除；`current-node-deadline-ui.spec.ts` 在 desktop 覆盖超过六项的完整任务表与版本列、风险排序、分钟更新与 focus 恢复、任务/项目/待办/选择器/各种画布、人员时间线、终态与无横向溢出。定向验证使用 `npm run test:e2e -- tests/current-node-deadline.spec.ts tests/current-node-deadline-ui.spec.ts`，由官方 runner 创建隔离数据库并保留飞书禁发保护；Node 用例通过 `npm run test:node` 执行。跨模块交付仍需本节既有完整门禁，定向通过不代表完整 E2E 通过。

`tests/` 的可执行定义由受控 Node runner 和 Playwright topology 自动发现；本节列出按领域查找测试的示例，不维护容易过期的文件或用例总数。当前数量可用下方的文件清单命令及官方 runner 收集结果核对。Playwright 文件名省略统一的 `tests/` 前缀和 `.spec.ts` 后缀。

- **Node / 调度与领域契约**：`cron-schedule-wiring.node.ts`、`project-management-recent-activity-formatter.node.ts`、`task-composer-plan-state.node.ts`。
- **Node / runner 安全**：`playwright-test-topology.node.ts`、`playwright-spec-policy.node.ts`、`playwright-cli-selection.node.ts`、`playwright-topology-reporter.node.ts`。
- **Playwright / 跨领域与基础设施**：`business-flows`、`functional-panels`、`security-and-lifecycle`、`smoke`。
- **Playwright / 采购、报销与通知**：`procurement-budget-pool-dashboard`、`procurement-upload-atomicity`、`feishu-delivery-guard`、`notification-outbox-adapters`。
- **Playwright / 项目管理、迁移与发布**：`project-management-query-pagination`、`project-management-ui-pagination`、`project-management-person-kanban`、`unified-work-segments-migration`。

每个 Playwright spec 必须使用 `.spec.ts` 文件名，在首行声明 `// @playwright-project node-db` 或 `// @playwright-project ui`，并在该 spec 内直接从 `@playwright/test` 导入 `test`（允许 import alias）。分类器会先扫描 Playwright 1.61.1 默认的 `**/*.@(spec|test).?(c|m)[jt]s?(x)` 名称；`.test.ts`、`.spec.tsx`、`.test.tsx` 和相应 JS/MJS/CJS/JSX/MTS/CTS 形式都会显式拒绝，不能在项目 `testMatch` 生成前被静默遗漏。共享 AST 分类器只静态追踪官方本地 binding：每次引用都必须是已批准 direct `test...()` API 的 root，test/suite/hook 注册 callback 必须 inline；本地/容器/factory alias、computed/间接 test API 和 `test.extend` 都会 fail closed。Playwright 1.61.1 的 `test.describe.fixme`、`test.describe.serial.only`、`test.describe.parallel.only` 及 `test.expect` 的 `soft`/`poll`/`configure`/`extend`/asymmetric matcher 入口均受支持；`test.info()`、configured/extended Expect 和 matcher 返回值可正常读取或调用。`test.skip`/`fixme`/`fail`/`slow` conditional callback 必须 inline，其中的 fixture 会参与分类；fixture key 使用 AST 解码后的标识符或字符串值，Unicode escape 不能隐藏 `page`/`browser`/`context`，computed key 会 fail closed。模块或 suite 注册阶段只允许官方 test API、未被局部绑定遮蔽且参数中不含可调用本地绑定的 Node 内建调用及少量确定性全局调用；能接收 callback 的 safe-global path、Promise 或未解析构造器、本地注册 helper、非 Node 导入、namespace 解构、callback 型 factory，以及 getter/解构/对象展开/custom iterator 等隐式注册期执行一律拒绝。它不虚称能跨模块追踪 custom fixture，只在无法证明绑定安全时 fail closed；Stage 3A 再统一 UI fixture。因此无需在配置或文档维护第二份文件 topology 清单。分类器还会拒绝声明缺失/重复、node-db 文件使用浏览器 fixture、或 UI 文件完全不使用 `page`/`browser`/`context`。`node-db` project 将非浏览器 DB/API/领域 spec 收集一次；UI spec 由 `desktop`（Desktop Chrome，`1440x1000`）收集一次。默认 reporter 始终拒绝实际收集中的跨项目或未分类文件，并在校验失败时先把整套已收集测试标记为 skipped、阻止测试体副作用，再由 `onEnd` 返回失败；默认、`--list`、纯 `--project` 以及 timeout/headed/retry/trace/output/quiet 等不缩小收集集的参数属于全集选择，会逐文件验证与所选 project 相交的全部 spec 完整出现。`--project` 的 exact、大小写不敏感和 `*` wildcard 行为由 runner/reporter 共用 helper，并以真实 Playwright CLI 回归锁定 `Desktop`、`d*`、`*`、split/equal 形式及错误状态。只有文件/行号、grep、grep-invert、shard、last-failed、only-changed、test-list/test-list-invert 属于局部选择，只放宽未选择文件和每个文件的完整 project 集合要求；未知长参数直接拒绝，不能借 partial 绕过全集校验。`.node.ts` 只由 `test:node` 收集。

Playwright 数据库 harness 另有两个独立验证入口：`npm run test:playwright-db-lifecycle` 负责不连接数据库的 runner 生命周期回归，`npm run test:playwright-db-safety` 负责真实随机 PostgreSQL target/shadow 的安全演练；二者不属于上述 Playwright spec，也不会由 `test:node` 重复执行。执行拓扑调整后以官方 runner 的实际收集和执行结果为准，不沿用旧 project-test 数量。测试收集成功不代表用例已经执行通过。

用以下命令复核文件层基线和 Playwright 实际收集结果；Playwright 列表仍必须走官方 runner 和随机隔离数据库，不能直接调用 `playwright test` 绕过安全门禁：

```bash
rg --files tests | sort | rg '\.(node|spec)\.ts$'
npm run test:node
npm run test:e2e -- --list
```

采购撤回使用 `npm run test:e2e -- tests/business-flows.spec.ts tests/procurement-reimburser.spec.ts tests/inactive-person-procurement-safety.spec.ts`，由官方 runner 隔离数据库并禁用真实投递。覆盖列表、详情撤回及取消、原单编辑重提、历史审批保留、旧卡片失效、越权与停用拒绝、并发撤回、提交凭证及退回重传后禁止撤回。

项目/任务通知追加超级管理员的数据库回归使用 `npm run test:e2e -- tests/project-management-super-administrator-notifications.spec.ts tests/project-management-project-updates.spec.ts`。官方 runner 使用随机隔离数据库并禁用真实投递；用例覆盖现行事件矩阵、账号去重、角色有效性、普通飞书偏好与强制事件、缺少飞书身份、账号安全排除，以及真实项目更新入口。该变更不新增浏览器交互，核心收件人规则由 node-db 集成用例验证；通知变更完成时仍需完整 E2E 门禁。

Task 手动催促回归使用 `npm run test:e2e -- tests/task-urge.spec.ts`，仅通过官方隔离数据库与受控服务执行。覆盖无编辑权限用户、桌面与窄屏表单、有效收件人及强制飞书偏好、纯文本卡片、共享冷却和并发幂等、待审批任务、非法状态，以及 outbox 受控失败后的事务回滚；测试不发送真实飞书消息。通知变更的完成门禁仍为 `npm run check` 和完整 `npm run test:e2e`。

报销多图定向回归使用 `npm run test:e2e -- tests/procurement-shared-photos.spec.ts tests/procurement-list-docx.spec.ts tests/procurement-item-images-migration.spec.ts tests/procurement-invoice-removal.spec.ts tests/procurement-upload-atomicity.spec.ts`。覆盖单行多图、整组共用、保存后回显与预览、替换/删除来源行后的全部图片保留、非法文件的整次补偿，以及既有单图共用操作；UI 在 `1440x1000`、`393x851`、`360px` 验证无页面横向溢出。迁移用例仅在官方 runner 的本机隔离 PostgreSQL 中部署旧链、写入历史单图/共用图/空记录，再执行两次 `npm run db:deploy` 并检查 schema drift；不迁移开发或生产数据库。照片集合的旧字段兼容随 `npm run test:node` 执行。完成门禁仍为 `npm run check` 和完整 `npm run test:e2e`。

### 性能优化回归

性能路径的定向回归统一走隔离数据库和受控服务：

```bash
npm run test:e2e -- tests/upload-thumbnails.spec.ts tests/procurement-summary-pagination.spec.ts tests/performance-read-paths.spec.ts tests/live-auto-refresh.spec.ts tests/procurement-dashboard-spend.spec.ts tests/project-management-project-list.spec.ts tests/project-management-ui-pagination.spec.ts tests/frontend-version.spec.ts
```

覆盖私有预览的授权、热缓存拒绝、替换/删除、原图按需加载与键盘操作；采购完整合计/跨页/完整 BOM；稳定身份无 GET 写入、首次绑定/冲突/停用/撤权、角色范围及预算告警历史；隐藏/离线轮询暂停和恢复；项目排序和后续页可达。图片及汇总 UI 在 `1440x1000`、`393x851`、`360px` 检查无页面横向溢出。缩略图转换边界、发布号跨进程一致性和并发轮询去重随 `npm run test:node` 执行。共享权限、附件和部署改动完成时仍需 `npm run check`、完整 `npm run test:e2e` 与 `npm run build`。

画布横向浏览缓冲另由 `npm run test:e2e -- tests/project-management-s3-time-canvas.spec.ts` 回归：`393x851` 下键盘焦点须跨越未挂载边界并自动滚入视口，循环返回后继续正确裁剪；原创建/编辑交互与焦点集合不裁减。密集初始读取及屏内投入完整性由下述 S9 规模用例验证，不能仅凭 DOM 变少判定优化通过。

计划编辑器视图稳定性使用 `npm run test:e2e -- tests/project-management-composer-viewport.spec.ts`，通过官方隔离数据库、受控服务和通知禁发保护运行。在 `1440x1000`、`393x851`、`360x851` 下覆盖新建与修订的日期输入、开始／结束节点和普通里程碑拖动、松开后的日期与位置、撤销／重做；逐帧检查视图不跳回计划中点，向内移动起止节点不因可浏览范围缩短而挤回视图。另覆盖只读修订开始节点、范围内及超过三年的节点主动定位、“今天”、缩放、恢复本地草稿后按恢复计划定位、无页面横向溢出和浏览器异常。该定向回归不能替代合并／发布要求的完整 E2E。

`tests/project-management-ui-workbench.spec.ts` 的既有 Today 回归先取得并暂缓交付真实 RSC 响应，在定位请求未完成时切换季→月，再释放响应，核对当前时间窗口已加载且画布与 URL 保留最新月尺度；同时覆盖历史节点定位及浏览器前进/后退，防止旧响应覆盖最新导航意图。此处描述回归范围，完整门禁结果以实际运行记录为准。

匿名性能采集默认关闭；开启分支使用 `PERFORMANCE_SAMPLE_RATE=1 npm run test:e2e -- tests/performance-metrics.spec.ts tests/frontend-version.spec.ts tests/next-image-config.spec.ts`。该定向运行验证只上报脱敏模板、无 Cookie/Referer、单指标去重和版本一致性；默认关闭、字段白名单、流式大小限制及速率限制另由 Node 套件覆盖。

性能对照应使用独立的同一数据快照、同一角色及生产模式构建；保留工具版本和设备/网络参数，关键移动页面至少 3 次并报告中位数和范围。分别记录单 HTTP 的 SQL 与完整浏览器采集窗口，区分 Lighthouse 模拟指标和 observed 时序；TBT 不能替代 INP。公网只做低频只读探针，规模/阶梯负载只能运行在明确隔离的测试服务，通知禁发和出站保护必须保持开启。报告、截图、登录态、数据库快照和原始业务审计不提交仓库。

### 自动化门禁分层

会议列表筛选定向回归使用 `npm run test:e2e -- tests/meeting-filters.spec.ts tests/meeting-filters-ui.spec.ts`，仅通过官方随机隔离数据库、受控服务和禁发保护运行。覆盖组合条件、停用参会人员、北京时间区间交集、最近 7/30/90 天、直接关联与未关联、创建人身份、稳定排序分页、URL 保留与重置、非法参数、加载状态及 Desktop `1440x1000`/窄窗口。同一变更的完成门禁仍需 `npm run check` 和完整 `npm run test:e2e`；筛选输入纯校验纳入受控 Node 套件。

验证政策以根目录 `AGENTS.md` 为准。本节区分日常任务完成与合并/发布验收，不要求每次局部迭代都重跑完整回归：

| 本次变更 | 日常任务完成前的最低验证 |
| --- | --- |
| 纯文档或注释，无可执行行为变化 | 本次差异的 `git diff --check`、受影响链接/路径/命令及规则一致性核对；不默认启动应用测试 |
| 局部、非高风险代码或测试 | `npm run check` 和受影响测试 |
| 新增或修改 UI 行为 | 代码门槛加相关 UI spec，在 Desktop `1440x1000` 都验证适用的正常、异常和极端状态 |
| 权限、状态流转、数据库、通知、上传、共享基础设施或跨模块行为 | `npm run check` 和完整 `npm run test:e2e`，保留相关并发、持久化及副作用断言 |

类别叠加时取更严格要求；影响范围无法确认时升级验证。合并/发布验收仍要求 `npm run check`、完整 E2E 和适用的构建、迁移及专项检查，不能把局部通过或文档任务完成表述为全功能/可发布通过。安全规则、验证门槛和审查政策即使只修改文档也需要独立审查，但无可执行变更时不因此触发应用测试。

开发中可通过 `npm run test:e2e -- <相关 spec 路径>` 定向执行，UI 保留 `desktop` project；Node 测试使用 `npm run test:node` 的受控入口。新增浏览器功能仍须覆盖主要工作流，bug 修复在可行时补充修复前失败、修复后通过的回归；浏览器不适用时使用可靠的 Node 或集成测试并说明原因。权限变更覆盖允许/拒绝，状态流转核对适用的 UI 和持久化结果，通知测试只核对 outbox/guard，不联系真实收件人。

先跑定向测试，变更稳定后执行一次适用的完成门禁。只有相关源码、测试、依赖、配置和环境未变化时才复用已有成功结果；修复后重跑受影响检查。不并发执行争用同一端口、数据库或共享 fixture 的测试，不绕过官方 runner、隔离库、禁发或出站保护，包括仅收集测试时。

三层 Playwright 命令都必须经过同一个官方 runner，不允许直接调用 `playwright test`：

```bash
npm run test:e2e:smoke
npm run test:e2e:full
npm run test:e2e:nightly
```

- `test:e2e:smoke` 使用 Playwright 原生 `@smoke` tag，覆盖：1 个匿名/保护路由 suite、采购与项目管理导航、短标题窄屏截断、通知视图与长内容、单人只读看板、附件允许/拒绝、采购提交、反馈闭环、Project 入口、Task 创建/激活、飞书禁发和 outbox 幂等。UI 在 Desktop 执行，且不依赖本地 storage state。该命令使用 `--grep`，属于局部选择，不能用它证明完整 topology 或全量回归通过。
- `test:e2e:full` 与兼容入口 `test:e2e` 都执行当前发现的全部 spec，并保留 reporter 对全文件、全 project 收集完整性的严格校验。PR 合并前以及共享测试基础设施变更后使用这一层。
- `test:e2e:nightly` 执行同一完整集合，并设置 `PM_RUN_SCALE_TESTS=true` 打开既有 10k/100k 规模用例。聚合门禁 `npm run test:nightly` 还会依次执行 `check`、runner lifecycle、真实 PostgreSQL safety、nightly E2E 和 `build`。`.github/workflows/validate.yml` 在 push/PR 上使用隔离 PostgreSQL 运行 `check`、两项 runner 安全检查、完整 E2E、迁移部署和构建；nightly 规模门禁仍由外部调度触发。

`tests/` 不使用 `page.waitForTimeout`。普通加载、导航、保存、竞态完成和数据库传播必须使用可观察状态、受控 fixture 事件、`expect.poll`、URL/locator 或持久化状态同步；“完整时间窗内没有迟到副作用”改用 Playwright 虚拟时钟，“连续渲染帧内不漂移”改用 animation-frame 采样，避免真实时间睡眠造成慢测和偶发失败。

下列 `serial` suite 依赖进程级或跨用例共享状态，不能在未隔离这些依赖前机械并行：`business-flows` 与 `functional-panels` 复用 `beforeAll` 创建的业务主体和连续状态；`feishu-message` 复用全局网络 mock；`notification-outbox-adapters` 复用 adapter/时钟 mock 与 outbox 清理；`feishu-user-sync`、`account-management`、`inactive-person-procurement-safety` 验证并发锁、停用和权限状态；`procurement-upload-atomicity` 验证共享文件存储及补偿清理；`agent-isolation` 复用独立 Agent 数据库、只读测试角色与账号权限夹具。后续解除 `serial` 时，必须先把对应全局 mock、数据库状态或文件目录改为逐用例隔离。

## 独立 Agent 验证

`npm run test:e2e -- tests/agent-isolation.spec.ts tests/agent-admin-ui.spec.ts tests/feishu-message.spec.ts tests/feishu-boundaries.spec.ts` 覆盖独立迁移、数据库只读账号、真实业务零写入、所有有效账号开放、身份绑定、权限范围、跨账号草稿、重复消息、角色撤销、来源删除、执行过期、投递租约与不确定结果。node-db 还验证配置加密、密钥不回显、更换地址重填密钥、并发编辑冲突、连接测试失败、配置切换隔离历史及暂停后的事务提交拒绝。

管理员配置页在 desktop project 检查 1440×1000、393×851 和 360px 下的保存、测试、助手/模型切换、暂停、密钥留空与删除，以及服务故障重试、字段定位和页面溢出。UI 操作用例 mock 独立配置服务的 HTTP 返回；真实 API 的登录/超级管理员/同源鉴权另行请求实际 Next.js 路由，真实存储和模型契约由 node-db 和受控 Node 用例验证。不会用浏览器模拟外部飞书 UI，也不会在自动化测试中调用真实模型网关。

测试仅从官方 runner 的本机隔离库取得测试集群连接，再创建随机命名的独立 Agent 测试库和只读测试角色，并在结束时清理；不连接正常开发/生产数据库。模型使用协议 mock，飞书发送保持禁用或显式 mock。Node 契约、签名、接入熔断和模型协议测试随 `npm run test:node` 执行。Node/Playwright runner 清除继承的 `AGENT_*` 并设置 `AGENT_ENABLED=false`；同时将 `AGENT_ADMIN_URL` 和 `AGENT_ADMIN_SECRET` 显式置空，防止 Next.js/dotenv 从根 `.env` 恢复 dev 的管理连接。测试仅显式注入合成配置。

完成门禁为 `npm run check`、完整 `npm run test:e2e`、`npm run build`；本次 runner 环境保护变更还需 `npm run test:playwright-db-lifecycle` 和 `npm run test:playwright-db-safety`。Agent 独立迁移在专项测试中执行两次验证幂等和业务库拒绝；正式发布前需按 [AGENT.md](AGENT.md) 使用真实目标网关的批准配置做隔离契约与容量演练，不向真实收件人发送自动化测试消息。

## 测试前准备

会议模板定向回归：`npm run test:e2e -- tests/meeting-templates.spec.ts tests/meeting-templates-ui.spec.ts tests/meeting-records-migration.spec.ts tests/meeting-records-ui.spec.ts tests/meeting-filters.spec.ts`。覆盖超管共享 CRUD、直接服务拒绝越权和过期身份、幂等、版本并发、软删除审计、不可用引用、无通知副作用，以及两种填充入口、保留时间、空值覆盖、取消覆盖、关闭提示、删除后的草稿、会议与模板独立修改、分页、故障重试和键盘操作。UI 使用现有 desktop project 检查 `1440x1000` 和 `393x851`，复核页面无横向溢出。纯字段约束和深复制回归在 `tests/meeting-templates.node.ts`，通过 `npm run test:node` 执行。

模板迁移兼容性纳入现有会议迁移 spec：仅在官方 runner 的隔离本机 PostgreSQL 内创建随机迁移目标／影子库，向旧链写入历史会议后，通过显式隔离连接运行 `npm run db:deploy` 两次，检查旧数据保留、模板默认值、无时间字段／会议外键及两种 schema drift 校验。测试结束清理自身随机库，不使用正常开发或生产数据库；保持通知禁发和官方出站保护。模板变更的完整验收仍需 `npm run check`、完整 `npm run test:e2e`、`npm run build`，定向通过不替代全量验收。

会议纪要导出定向回归：`npm run test:e2e -- tests/meeting-records.spec.ts tests/meeting-records-ui.spec.ts`，通过官方隔离数据库和受控服务运行，不连接真实飞书。覆盖指定进行中任务去重、项目/任务独立链接、参会人完整区间投入及边界、删除对象过滤、身份拒绝、上限拒绝、普通查看者复制、最新内容、剪贴板拒绝/不可用后的手动回退、请求失败与加载状态；UI 在现有 desktop project 内检查 `1440x1000` 和 Pixel 5 尺寸 `393x851`。模板纯格式化回归纳入 `tests/meeting-records.node.ts`，由 `npm run test:node` 运行。任务完成仍需代码门禁及完整 E2E，不以定向结果代替全量验收。

### 环境

1. 安装依赖：

   ```bash
   npm install
   ```

2. 准备 `.env`：

   ```bash
   cp .env.example .env
   ```

   至少配置 `AUTH_SECRET`、`FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`NEXT_PUBLIC_APP_URL`、`APP_ALLOWED_ORIGINS`、`DATABASE_URL`。本地调试通常使用 `http://127.0.0.1:3000` 或 `http://localhost:3000`，Playwright 测试必须使用独立端口。

   **在 3005 端口开发**（与默认 3000 隔离，适合并行调试）：

   ```bash
   npm run dev -- -p 3005
   ```

   在 `.env` 的 `APP_ALLOWED_ORIGINS` 中追加 `http://localhost:3005` 与 `http://127.0.0.1:3005`（局域网则加 `http://<LAN_HOST>:3005`）。飞书开放平台需注册重定向 URL：`http://localhost:3005/api/auth/callback/feishu` 等。登录 cookie 按 `host:port` 隔离，3000 上已登录不能自动用于 3005，需在该端口重新飞书登录，或将 Playwright `storageState` 保存为 `.tmp/playwright-*-3005.json` 并针对 `http://127.0.0.1:3005` 加载。

3. 启动 PostgreSQL 并同步数据库：

   ```bash
   docker compose up -d postgres
   createdb management_system_shadow 2>/dev/null || true
   npx prisma generate
   npm run db:deploy
   npm run db:seed
   ```

   本项目不再支持 SQLite，也不迁移旧 SQLite 数据；首次部署从空 PostgreSQL 库开始。

4. 启动 Web：

   ```bash
   npm run dev
   ```

   如果测试的是 `next start` 或 3000 端口上的生产构建，源码变更不会热更新，需要先 `npm run build` 并重启服务。自动化 Playwright 不允许默认访问 3000。

5. 如需测试定时提醒，单独启动 cron：

   ```bash
   npm run cron
   ```

### Playwright 登录态

- 项目已安装 `@playwright/test`，固定配置文件为 `playwright.config.ts`。
- 推荐把登录态保存到 `.tmp/playwright-liqixuan-storage.json`、`.tmp/playwright-admin-storage.json` 等本地文件。
- `.tmp/` 已被 git 忽略，不要把 cookie、storage state 或请求头写入仓库。
- 默认测试地址为 `http://127.0.0.1:3003`。配置中包含端口保护，禁止默认打到 3000。
- Playwright 启动的应用服务强制 `NOTIFICATION_DELIVERY_DISABLED=true`，并默认设置 `FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES="李棋轩"`，防止测试期间误发给其他人；业务 outbox 仍保留完整候选收件人，投递层负责拦截。
- `npm run test:e2e` 的 POSIX script 先以空 `NODE_OPTIONS` 启动 `tsx`，runner 再无条件为测试 worker、受控 Next.js 服务及所有 Node/Prisma 后代注入 `CHECKPOINT_DISABLE=1`。调用方 `NODE_OPTIONS`（其中的 `--require`/`--import` 会在 guard 前执行）不会传给 runner 后代，而是严格重建为受控 sentinel 与 cwd 绑定官方 guard 的绝对 import；继承 probe output/role 同样清空，仅 runner 直接拥有的 server 进程组可写固定 repo `.tmp` probe。已能控制父 npm 进程的同 UID 主体不属于此 harness 的认证边界。guard 会在标准 `fetch` 及 `node:http` / `node:https` 的 `request`、`get` 入口拦截 `*.feishu.cn` / `*.larksuite.com` / `*.larksuite.cn`，未显式 mock 的测试必须立即失败，且 guard 自测只能使用预取消 signal 或建连前失败的本地 agent，禁止把 DNS、socket 等真实网络错误充当阴性证据。该入口级 guard 是测试禁发的补充防线，不能覆盖先访问非飞书地址后由底层自动重定向、绕过标准入口的 custom transport、原始 socket 或非 Node 外部进程，因此测试仍须保持 `NOTIFICATION_DELIVERY_DISABLED=true` 并显式 mock 外部调用。禁发开关与 guard 不改变生产 callback 的身份读取语义；callback 身份测试必须提供隔离库中的可信假 `union_id`（包括 approval bot 与登录 bot 的跨应用映射）或显式 mock 通讯录查询。
- 默认从 `.env` 的 `DATABASE_URL` 只提取本机 PostgreSQL 的凭据/authority，URL 路径不会被访问，也不会成为测试库名。需要覆盖账号或端口时可显式设置 `PLAYWRIGHT_DATABASE_URL`，它优先于 `DATABASE_URL`；显式值无效会直接失败，不会静默回退：

  ```bash
  npm run test:e2e

  # 可选的显式凭据来源覆盖
  PLAYWRIGHT_DATABASE_URL="postgresql://postgres:<密码>@127.0.0.1:5432/credential_template" \
    npm run test:e2e
  ```

  `npm run test:e2e` 是 POSIX-only 官方入口；Windows 因无法在当前实现中可靠保证整个进程树终止，会在 marker/child 创建前拒绝。每次执行会生成新的密码学随机 token 和独立 secret，以 token 构造一对不同、以 `_test` 结尾的 target/shadow，并用 token 唯一 `O_EXCL` marker 绑定精确 pair 与连接摘要。继承的静态路径/shadow/source/clone/reuse/skip/确认变量均被覆盖。runner 强制官方 config、reporter、单 worker、`recreate`、`127.0.0.1:3003`、禁通知/checkpoint 和 guard；所有调用方 short option（包括 `-xcalternate...`、`-xc alternate...`、`-xj4`、`-xj 4` 等 Commander cluster）都会拒绝，`--config`、`--workers`、`--fully-parallel`、`--reporter`、`--ui*`、`--browser` 的分离值/等号形式也全部拒绝。按安装版 1.61.1 使用的 namespace，非空 `PWDEBUG*`、`PWPAUSE`、`PWTEST_*`、`PWMCP_*`、`PW_*` 以及仓库 allowlist 外的 `PLAYWRIGHT_*` 环境都会在 port/marker/server/CLI/cleanup 前失败；这包括 `PWDEBUG`、`PWTEST_WATCH` 和远程浏览器的 `PW_TEST_CONNECT_WS_ENDPOINT/HEADERS/EXPOSE_NETWORK`，空值也不会传入受控后代。clone 脚本在加载数据库代码前 hard reject。

  `scripts/setup-playwright-db.ts` 与 `scripts/cleanup-playwright-db.ts` 的直接调用同样 fail-closed：公开 token/确认值不够，仍须匹配当前 marker、secret hash、连接摘要及精确 pair；路径逐层拒绝 symlink/不安全 owner 或 mode，leaf/file 必须精确 `0700`/`0600`，file 还须 single-link、regular、大小受限且 inode 稳定。setup 部分创建失败会补偿两个精确名称；cleanup/补偿仅在全部数据库操作成功后删除 marker，任何 drop/unlink 失败均非零且 marker 保留。普通 `SHADOW_DATABASE_URL` 从不作为输入。marker 防误用、cross-run 和公开 token 单独删除，但同 UID 或已有工作树写权限的恶意主体可读取/篡改文件与进程，不是此机制声称抵御的认证边界。

  runner 不再让 Playwright 通过 built-in `webServer` 创建 runner 看不见的 detached 组：它先在 marker 创建前确认 3003 未被占用，再独立启动并拥有 server 组，确认受控 HTTP readiness 后，启动无 built-in server 的 CLI 组。`SIGINT`、`SIGTERM`、`SIGHUP` 第一次同时转发给已存在的两组，第二次（同/不同信号）或 5 秒超时分别升级 `SIGKILL`；正常结束、CLI/server 自发 exit/error 和 pre-child signal 都必须先确认 server 与 CLI 两组退出。端口检查只辅助 availability/readiness/诊断，不能替代进程组静默证明。任一组无法 quiesce 时，runner 跳过 DB cleanup、非零退出并保留 marker，而不会删除仍被活动后代使用的库。cleanup 错误递归展开叶子原因并经统一 redaction 逐条记录；入口先设置 129/130/143 fallback 再尝试重触发原信号，因此 `tsx`/handler 忽略信号或 kill 抛错也不会返回 0。直接 runner `SIGKILL`、崩溃、OS 故障或断电仍可能跳过 cleanup；此时禁止前缀删除，只能由 DBA 只读确认精确名称后处理。

  修改 Playwright 数据库 harness 后，先运行不连接数据库的 runner/lifecycle 回归，再用同一本机凭据运行 PostgreSQL 安全演练：

  ```bash
  npm run test:playwright-db-lifecycle

  PLAYWRIGHT_DATABASE_URL="postgresql://postgres:<密码>@127.0.0.1:5432/credential_template" \
    NOTIFICATION_DELIVERY_DISABLED=true \
    CHECKPOINT_DISABLE=1 \
    npm run test:playwright-db-safety
  ```

  lifecycle 命令真实启动 `scripts/run-playwright.ts` 验证危险 CLI/short cluster 和上述 hostile Playwright 环境在端口检查及 marker/child 前失败，并断言 server、CLI、cleanup 和 marker 目录完全未触及；它也证明历史 self-test 环境名不能绕过 runner 且不会传给受控后代，正式入口没有 caller 可选择的测试分支。独立的 `verify-playwright-runner-finalizer-entry.ts` 只验证共享 production finalizer 的三种信号内核终止或 129/130/143 fallback、原信号日志、嵌套 cleanup 根因展开与凭据/secret redaction，不宣称它执行了正式 runner 数据库生命周期；clone 是另一个真实 hard-reject 子进程。lifecycle 会真实创建两个独立 POSIX 进程组，以占用 3003 的 detached server 分别覆盖 CLI 自然失败、首次信号超时升级和第二信号强杀，并在 server 尚未静默时断言 cleanup 未调用、marker 与注入的精确 pair 所有权仍保留，静默后才允许清理；另有 parent 自发退出、同组 descendant 继续占端口的回归。marker 的 symlink、mode、owner policy、hardlink、oversize/content、inode swap以及 direct setup 部分补偿、drop/unlink failure 使用 deterministic 文件/注入 seam，不冒充真实数据库故障。PostgreSQL 演练除随机双 pair、相似 sentinel、非法 setup/cleanup、并发 recreate、direct cleanup、pair 隔离外，还用真实随机 target/shadow 重跑上述三种 detached 双组场景，逐次证明活动 server 期间 DB/marker 保留，双组静默后 cleanup 恰好一次且 DB/marker/3003/进程组残留为 0；命令不会访问 source 或发送飞书。

  如需执行登录后的功能冒烟，额外指定本地登录态：

  ```bash
  export PLAYWRIGHT_STORAGE_STATE=".tmp/playwright-liqixuan-storage.json"
  npm run test:e2e
  ```

可用临时脚本加载登录态，例如放在 `.tmp/check.mjs`：

```js
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({
  storageState: ".tmp/playwright-liqixuan-storage.json",
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage();
page.on("console", (message) => {
  if (["error", "warning"].includes(message.type())) {
    console.log(`[console:${message.type()}] ${message.text()}`);
  }
});
await page.goto("http://127.0.0.1:3100", { waitUntil: "networkidle" });
await page.screenshot({ path: ".tmp/home.png", fullPage: true });
await browser.close();
```

## 独立会议验证

- 展示配置回归覆盖 ID 规范化及上限、幂等创建、实时项目展开、直接任务移动后保留、按逐条权限编辑他人投入及无权限只读、计划空记录、删除兼容和配置清除；UI 在 desktop 项目的桌面和窄窗口覆盖选择、预览计划及编辑移除。迁移用例验证已有纪要和版本保留且配置默认为空。
- 会议横轴回归检查工作台公共组件、默认周尺度、周／月／季／年可见刻度、区间外节点、长区间滑块及双击投入详情；已保存详情按每条投入权限开放编辑和软删除，超管或项目管理员即使未参会也可代改他人合法投入，Task Owner 可管理该任务的成员投入；新增支持普通参会者本人及全局管理员代录，覆盖多人员行拖选后归属正确、非参会管理员代录和普通人员拒绝；表单预览仍只读。检查保存后刷新和编辑期间的未保存内容保护；跨年最早／最新定位不改变表单 URL 或未保存纪要。另覆盖加载失败重试、原任务刷新和软删除过滤。范围公共函数纳入 Node 回归，抽取逻辑同时运行既有 `project-management-canvas-adaptive-loading.spec.ts`，确认工作台及其他动态画布范围行为不变。

通过官方隔离 runner 执行：

```bash
npm run test:e2e -- tests/meeting-records.spec.ts tests/meeting-records-ui.spec.ts tests/meeting-records-migration.spec.ts
```

- `meeting-records.node.ts` 纳入受控 Node 套件，验证仅全局超管可写、字段／时间范围及输入边界。
- `meeting-records.spec.ts` 验证项目管理员与普通用户拒绝写、角色撤销、停用人员保留、幂等创建、并发版本冲突、事务审计、无通知、列表游标和跨项目时间线全员一致；包含半开区间、空人员行、软删除过滤、实时更新、伪造人员范围及 5000 条容量边界。
- `meeting-records-ui.spec.ts` 在 Desktop 1440×1000 验证匿名访问、创建／预览／编辑、非参与人查看、真实 Server Action 重放拒绝、只读工作详情、长主题／纪要、50 位参与人、空工作记录及刷新，另验证完整工作范围内第 31 天以后的记录可通过现有滑块访问且不再出现查看区间控件，检查页面健康和横向溢出。
- `meeting-records-migration.spec.ts` 只在官方 runner 环境创建随机专属 PostgreSQL 及 shadow 库，验证前置迁移链升级、旧会议表哨兵数据保留、重复部署、数据库约束，以及真实结构和完整迁移链的 schema drift；结束后只清理本用例创建的资源。普通开发库里的旧实验迁移差异不由测试自动修复。
- 此功能涉及权限、数据库和路由，交付还需 `npm run check`、完整 `npm run test:e2e` 和 `npm run build`；定向结果不能替代完整门禁，测试不得向真实飞书发送消息。

## 基础代码测试

Node 测试定向开发时可单独执行：

```bash
npm run test:node
```

代码或测试变更在任务完成前执行统一入口；纯文档任务按前述静态核对门槛执行。统一入口已包含一次 Node 测试、类型检查和 ESLint，不需要在相同未变化状态上重复执行：

```bash
npm run check
```

`npm run test:node` 会先运行纯 synthetic 安全 verifier，再自动发现、排序并只执行一次当前全部 `tests/*.node.ts`；任一验证失败、用例失败或没有匹配文件都会非零退出。Node runner 会清除数据库、通知和邮件等危险继承变量，重建飞书出口 guard，并强制关闭真实投递。Node 用例不启动浏览器、不连接测试数据库：topology 回归覆盖文件分类、AST/spec policy、仅单一类别时的 fail-closed 行为、CLI selection 与 reporter 归属，cron wiring 回归锁定当前 schedule→handler 映射、`Asia/Shanghai` 时区和错误路由，Composer 回归覆盖存储清理和计划移动边界。`npm run check` 还依次执行 Prisma validate、应用与脚本 TypeScript、源码依赖门禁、全量 ESLint 和 `git diff --check`。数据库或生产构建相关改动再额外执行：

schema/migration 变更只在已确认的隔离 PostgreSQL 验证部署和结构一致性。以下连接占位符必须替换为隔离测试目标和 shadow 库，不可直接执行，也不能使用正常开发或生产连接：

```bash
NOTIFICATION_DELIVERY_DISABLED=true DATABASE_URL="<isolated-test-url>" SHADOW_DATABASE_URL="<isolated-shadow-url>" npm run db:deploy
NOTIFICATION_DELIVERY_DISABLED=true DATABASE_URL="<isolated-test-url>" SHADOW_DATABASE_URL="<isolated-shadow-url>" npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
```

不要在同一未变化状态上重复执行部署。构建、路由边界、配置、部署或依赖变更执行 `npm run build`。runner 或测试安全机制变更还需执行两个独立安全入口：

```bash
npm run test:playwright-db-lifecycle
npm run test:playwright-db-safety
```

项目管理 P1-P6 开发中从下面的相关 spec 选择实际受影响范围；这是定向入口示例，不要求普通局部 UI 改动运行整组。高风险变更和合并/发布仍按前述门槛执行完整 E2E：

```bash
npm run test:e2e -- tests/project-management-p1.spec.ts tests/project-management-lifecycle.spec.ts tests/project-management-segments.spec.ts tests/project-management-resource-removal-migration.spec.ts tests/project-management-ui-composer.spec.ts tests/project-management-ui-workbench.spec.ts tests/project-management-ui-resource-planner.spec.ts tests/project-management-ui-routes-responsive.spec.ts tests/project-management-collaboration.spec.ts tests/notification-outbox-adapters.spec.ts tests/feishu-boundaries.spec.ts
```

仅身份模型、回填脚本或相关迁移变更时，额外在隔离库验证身份回填；普通 UI 改动不触发此项：

```bash
NOTIFICATION_DELIVERY_DISABLED=true DATABASE_URL="<isolated-test-url>" npm run pm:identity-backfill
```

`npm run pm:identity-backfill` 默认只做 dry-run。需要验证写入时只能在隔离库或发布演练库设置 `APPLY_PM_IDENTITY_BACKFILL=true`，并确认重复执行不会新增重复 Account、Identity 或 Person。

如果全量 ESLint 因历史问题失败，测试报告必须记录失败规则和文件，并补跑本次改动文件的定向 ESLint；不得因此宣称 `npm run check` 通过。任何必需命令失败或无法执行时，记录确切命令、原因、替代验证和剩余风险，区分已有问题与本次回归，不顺手修复无关问题。

## Playwright 通用检查

每个页面测试都执行以下通用断言：

- 页面响应不是 500，未显示 Next.js error overlay。
- 控制台没有新的 uncaught error。
- 桌面视口 `1440x1000` 无横向滚动：`document.documentElement.scrollWidth <= window.innerWidth`。
- 移动视口 `390x844` 无明显文字重叠、按钮溢出或横向滚动。
- 主要按钮可通过可见文本或稳定 `data-testid` 定位。
- 提交失败时页面显示中文可读错误，不直接暴露 Zod JSON 或堆栈。

所有新增或修改的表单验证场景还必须在配置的 Desktop `1440x1000` 项目中检查：

- 初始控件没有 `aria-invalid="true"`，也不提前显示字段错误。
- 空值提交后首个错误控件获得焦点，错误控件出现 destructive 边框/ring，并用 `aria-describedby` 关联可见中文 `role="alert"`。
- 选择器、文件输入、日期时间控件和原生输入遵循同一行为；一个跨字段约束只渲染一个警报，所有相关控件共同引用它。
- 修正一个字段只清除该字段错误，其他尚未修正的字段保持标红；服务端 `fieldErrors` 不重复显示为全局 notice。
- 长错误文本、窄屏、滚动容器和弹窗中首个错误均可见且无横向溢出；提交后的 loading/disabled 状态不覆盖错误提示。

基础巡检路径：

- `/`
- `/login`
- `/profile`
- `/procurement`
- `/procurement/list`
- `/procurement/dashboard`
- `/procurement/new`
- `/progress`
- `/feedback`
- `/admin`
- `/not-exists-for-test`

404 页面期望：显示“页面不存在或无权访问”、有“返回首页”按钮，并能自动或手动回到 `/`。

## 采购模块测试

1. `tests/procurement-shell.spec.ts` 在 Desktop 验证 `/procurement` 重定向到看板、四项侧栏导航、折叠与展开焦点、订单详情归属“订单列表”；四个导航面板和确定性草稿订单的详情、编辑页还会断言顶部为“采购管理”上下文命令栏、标题正确、不存在返回链接，并检查无横向溢出和浏览器异常；详情页另验证状态与可用操作位于命令栏。该用例验证导航中不存在“工坊加工费”，`tests/functional-panels.spec.ts` 另验证旧 `/procurement/workshop-fee` 返回 404。`tests/inactive-person-procurement-safety.spec.ts` 验证停用账号的侧栏隐藏“新建申请”、直达写入路由被重定向或返回 404、历史草稿可读且无继续编辑、提交、上传、确认或催办入口。
   `tests/functional-panels.spec.ts` 还会创建 `isWorkshopFee=true` 的已完成历史订单，验证普通用户仍能从列表展开明细并进入详情，看到工坊徽标、加工费种类和加工商；页面只读访问前后订单及明细记录必须完全不变。`tests/procurement-upload-atomicity.spec.ts` 覆盖同一加工费条目多图提交、持久化和详情展示，以及第二张图片内容校验失败时整批补偿清理；另核对按订单号生成的参考图文件名、并发编号唯一性、删除后不复用编号和非法订单号拒绝。`tests/business-flows.spec.ts` 核对发票、实物照片、生成清单及报销截图的文件名。`tests/procurement-item-images.node.ts` 锁定旧单图回退、表单多文件解析、图片必填、去重及数量上限。`tests/procurement-item-images-migration.spec.ts` 仅在官方 runner 的本机随机 `_test`/shadow 数据库中从前置迁移链写入旧单图记录，验证多图回填、重复部署与两种 schema drift。
2. `tests/procurement-pending-orders.spec.ts` 验证 `/procurement/pending` 的当前处理人过滤、待办和最近订单；`tests/procurement-budget-pool-dashboard.spec.ts` 验证新 Excel 无技术方向列、同兵种组聚合历史预算行、看板一组一栏及项目说明。

### 新建申请与草稿

1. 进入 `/procurement/new`。
2. 不填必填项直接提交。
3. 期望字段下方出现明显错误提示，toast 为中文可读文案。
4. 填写车组、技术组、用途、采购明细和购买链接。
5. 点击“保存草稿”。
6. 进入 `/procurement/list`，打开草稿编辑页。
7. 修改草稿后分别测试“保存草稿”和“提交申请”。
8. 期望不会出现 `orderId expected string, received undefined`，草稿保存或进入技术组组长审核状态成功。

### 审批与驳回

1. 使用不同技术组的在职组长账号打开同一订单详情，确认本轮固定名单中的每人都有独立待审核记录；车组组长和不在名单中的账号不能代为通过。
2. 分别通过、重复点击和并发通过，最后一人通过前保持 `MANAGEMENT_REVIEW`，之后只推进一次到 `TEACHER_REVIEW` 并入队老师私信及邮件。
3. 撤回或退回草稿后重提，核对审批轮次递增、旧记录保留、新名单生效；撤权和停用账号不能继续审批。
4. 驳回后期望订单变为 `REJECTED`，申请人收到通知或 outbox 记录。
5. 老师审核阶段使用订单所属技术组的 `TEACHER` 执行通过和驳回；通过后核对 `PURCHASE_APPROVED`、完成时间和申请人结果通知。

### 上传凭证与报销

收款确认定向回归：`npm run test:e2e -- tests/procurement-receipt.spec.ts tests/procurement-receipt-ui.spec.ts tests/feishu-procurement-confirm-card.spec.ts tests/procurement-split-migration.spec.ts tests/business-flows.spec.ts`。通过官方隔离 PostgreSQL、受控服务及通知禁发保护验证采购人独占权限、未到账不操作、金额变更拒绝过期确认、凭证缺失/停用/非法状态拒绝、自己报销、并发幂等、outbox 失败整体回滚、飞书新旧回调，以及桌面/393px/360px 入口。历史完成订单不回填收款时间，隔离迁移用例验证重复部署及 schema drift；完成门禁仍为 `npm run check` 与完整 `npm run test:e2e`。

报销员指定回归使用 `npm run test:e2e -- tests/procurement-reimburser.spec.ts tests/procurement-reimburser-ui.spec.ts tests/procurement-split-workflow.spec.ts tests/procurement-split-migration.spec.ts tests/procurement-notify-approver.spec.ts`，仅运行于官方 runner 的隔离 PostgreSQL、受控服务及通知禁发环境。覆盖自行选择（含自己）、非采购人和停用成员拒绝、旧车组角色不再授权、历史订单补选、并发版本冲突、终态禁止更换，以及待办/附件/通知随指定人变化。迁移测试保留历史订单并检查新字段为空、自己可作为指定账号和 schema drift；UI 验证桌面与 393/360px 窄窗口。完成门禁仍需 `npm run check` 和完整 `npm run test:e2e`。

发票删除定向回归使用 `npm run test:e2e -- tests/procurement-invoice-removal.spec.ts tests/procurement-notify-approver.spec.ts`，仅通过官方 runner 的隔离 PostgreSQL、受控服务及飞书禁发保护执行。覆盖标记/撤销/取消、保存持久化与审计、1～20 张校验、历史单字段替换、越权与停用、审批后禁止、版本并发冲突、事务回滚、清理重试及旧链接失效；UI 检查桌面 `1440x1000`、窄窗口 `393x851` 和长文件名。完成门禁仍为 `npm run check` 与完整 `npm run test:e2e`，定向通过不能代替完整验收。

1. 采购未通过时不能发起报销；老师通过后，申请人在同一订单点击「发起报销」，手动选择在职报销员（可以选择自己），再上传发票、每行实物照片并生成验收清单。
2. 缺失电子签名、发票或实物照片时应显示中文错误。
3. 报销员上传报销截图。
4. 申请人确认收款。
5. 期望状态流转到 `COMPLETED`，附件在详情页可查看。
6. 超级管理员可以填写原因关闭待发起或进行中的报销，普通用户不能关闭；已关闭后不可继续上传或确认，采购通过历史及附件保留。
7. `tests/procurement-split-workflow.spec.ts` 覆盖订单列表状态筛选、发起报销、管理员关闭、桌面与 393/360 窄窗口，以及满一个北京时间自然月后的每日 outbox 幂等提醒；真实飞书投递保持禁用。定向执行 `npm run test:e2e -- tests/business-flows.spec.ts tests/procurement-split-workflow.spec.ts`，仍需完成 `npm run check` 与完整 `npm run test:e2e`。新增迁移只在官方 runner 的随机 `_test` 数据库或显式指定的隔离 PostgreSQL 中验证，不能指向日常开发库。

8. 报销文件选择后应立即出现在上传队列，显示单文件百分比、总进度、等待中/已完成/失败状态；默认最多两个文件并发。失败文件可以单独重试，最终提交按钮在文件未完成或失败时不可用。
9. 临时上传期间订单状态、通知、审计和正式附件引用均不改变；关闭弹窗应取消未完成上传，成功提交后临时 `TEMP_UPLOAD` 资产应清理。使用慢速网络、多个发票和多行照片验证不重复上传已完成文件。

### 附件权限

1. 未登录访问 `/uploads/...` 应返回登录页或 401。
2. 无关登录用户访问无权限附件应返回 403 或 404。
3. 有权限用户可打开订单附件、报销截图、签名图片。

## 项目管理 P4/P6 UI 测试

### 第一阶段导航与通知视图回归

使用官方 runner 执行 `npm run test:e2e -- tests/project-management-s3-shell.spec.ts tests/procurement-shell.spec.ts`，同时保留 Desktop `1440x1000` 项目。测试必须使用 runner 的随机隔离数据库、受控端口和通知禁发保护，不能连接正常开发或生产数据库。

- 项目导航按工作空间、团队排期、消息中心分组，入口顺序、中文可访问名称、当前页面标记和通知未读数正确；折叠与展开导航可用，并保留键盘焦点。
- 页面标题按实际渲染高度判断两行截断，而非字符数；覆盖不足 60 字但窄屏仍溢出的标题、展开收起后的高度和焦点、调整宽度后展开入口的变化。任务详情面包屑仍能回到任务列表。移动补充 `320x568` 短屏，末尾导航可滚动到达，超长通知标题和无空格摘要不产生页面级横向溢出。
- 通知默认列表不包含偏好表单；`?view=settings` 独立展示偏好。切换视图保留分类、未读条件和分页上下文，刷新与浏览器返回可恢复；保存成功核对数据库，网络失败恢复原值并可重试，停用人员所有偏好开关禁用。
- Shell fixture 自行创建具备 default-tenant 飞书身份的可用审批管理员，再创建任务，不依赖其他 spec 提前准备管理员，也不弱化数据库约束。
- 共享 Shell 和命令栏变化同步执行采购导航回归；项目文案变更同时回归相关创建、详情、人员时间线、分页和原有深链。任务导航应验证目标 pathname，同时保留合法 `center`、`scale` 状态，不错误要求详情 URL 不带查询参数。

新增测试不代表原有业务功能已完成重新设计。完成门禁仍按根目录规则运行 `npm run check`、完整 `npm run test:e2e` 和适用的 `npm run build`；定向测试仅用于开发迭代。

### 既有业务场景

桌面结构回归新增 `tests/project-management-ui-desktop-details.spec.ts`：验证极长标题仍只有一个主标题、当前节点位于首屏且占据主要宽度、默认不挂画布、评论发布刷新后的分区、前后退、未提交证据/评论/投入草稿保留、视口中心稳定和风险深链；资源默认隐藏无效选择器，取消全量模式后可按范围筛选。路由回归还验证从 `focus` 深链进入后切换分区消费旧定位，后续节点导航不被旧重定向覆盖；画布锚点键盘选择保持画布内选择语义。月尺度“今天”居中误差按半个显示像素校验，不改变投入的业务时间精度。桌面位置检查使用 1440×1000；所有窗口使用同一套界面，窄窗口验证内容可滚动访问且无功能隐藏。

第二阶段新增 `tests/project-management-ui-management-overview.spec.ts` 和 `tests/project-management-ui-list-foundation.spec.ts`，通过官方 runner 覆盖工作台分视图、独立概览不渲染画布、风险全量计数及分页/失效恢复、已删除排除、终态遗留风险、停用只读与匿名拒绝，以及项目/任务列表长内容、统一筛选、终态、刷新与前进后退。连同原分页、Shell、资源与权限场景共同回归，不使用真实通知或业务数据库。

1. 桌面 `1440x1000`打开 `/progress`，页面标题为“工作台”，默认按指标、完整时间画布、待办与参与任务双栏、折叠通知的顺序展示，窄屏纵向排列；直接显示最多 8 条行动待办及其上下文，不再折叠为前 4 条，参与任务表不得截断为六项，须展示版本及当前节点颜色警示，筛选与时间线同步并保留视口；不得出现“我的工作／个人日程／管理概览”切换导航；旧 `view=schedule`、`view=management` 链接规范化到同一工作台，保留合法筛选、视口与定位参数；导航中不得再出现独立“我的时间”或“资源冲突”。旧 `/progress/my-timeline` 必须返回 404。
2. 统一界面 打开 `/progress/kanban`，默认人员应为当前用户；普通非成员可通过异步选择器切换任一在职人员，URL 使用唯一 `people` 并在切换时保留 `center`、`scale`。画布只能返回所选 Person 行、其完整投入和有效参与的 ACTIVE Task Current Plan；支持有权限人员行拖选新增及精确表单；投入本人、对应 Task Owner 和全局管理员按逐条权限编辑及软删除，并产生完整变更记录与领域审计。普通非成员只读，键盘、拖动和直接请求均不得越权；所有投入操作不得新增通知 outbox。覆盖候选加载后停用时选择器与画布均回退本人、无效人员回退、空时间线、超长姓名、浏览器前进/后退、未登录拒绝和无横向溢出。
3. 打开 `/progress/tasks`，默认范围为“我参与”、状态为“进行中”；按人员范围、状态、优先级和关键词筛选时，只展示当前 actor 可读 Task，且仍可手动取消默认筛选；不可读 Task 不能通过列表枚举。
4. 打开 `/progress/tasks/[id]`，默认同页显示紧凑资料、完整时间画布和节点导航，只有一个 h1；下方桌面三栏为风险讨论、节点执行与风险录入、近期动态，窄屏按主体操作、风险讨论、近期动态纵向排列。点击节点直接更新同页详情与审批入口；审批门禁和全局反馈在时间线上方持续可见。旧 `section` 参数不再隐藏内容，`focus`、`center`、缩放参数与风险/节点详情锚点仍可定位；同页交互保留尚未提交的表单。Current Plan 左侧 Task 标题必须是指向该 Task 详情的链接，人员行以及 Revision 候选/历史行不得被误链接；存在未保存的投入创建内容时，点击标题必须先确认，取消后保留表单。全部有效成员及其全部投入继续展示；有效 TaskMember 按服务端 capability 创建或管理投入，旁观者只读；Project 详情的投入保持只读。`PENDING_APPROVAL` Revision 存在时，修改后的候选 Plan 应自动以只读琥珀色行紧跟 Current Plan 展示，提交人、审批人和普通旁观者均按既有 `task.view` 规则查看，但只有 `revision.review` 审批人显示批准/驳回；批准后候选成为 Current，驳回/取消后候选消失。候选缺失、基线/锁版本不匹配、跨 Task 或结构异常时不得下发候选正文，时间线和审批卡显示中文警告，“批准”禁用而“驳回”及有权限的“取消”仍可用。每个已生效 Revision 节点应有独立的“显示修订前计划”复选框；默认不加载，首次勾选显示 loading，失败可重试，成功后在候选 Plan（如有）与人员投入之间插入对应基础 Plan 的只读历史行。多选按 Revision 时间倒序，取消只隐藏目标行，再次勾选复用页面缓存；跨 Task、未生效或已不在 Current Plan 的 Revision 查询必须返回脱敏错误。对比节点超出初始三年窗口时，“最早内容 / 最新内容”应能在本地切换 presentation 窗口并看到目标节点，同时保持 Task URL、数据块请求范围和未保存投入不变；远期窗口缩放也不得持久化对比中心，点击 Current Plan 节点、浏览器前进后退或取消对应历史行后必须恢复权威窗口。投入悬浮提示必须显示关联 Task，未关联时显示“独立投入”，Busy 不得显示 Task。页面不得下发 raw 审计列表。Task Owner/Participant 可在 ACTIVE 状态提出和解决风险，普通旁观者只能查看风险但仍可评论；只有全局管理员显示评论删除入口。Active Task 编辑 Dialog 继续使用一次事务保存基本信息和成员，并保持原有并发保护。
5. Desktop 打开 `/progress/resources`：渲染横向时间画布且页面无横向溢出。Desktop 未保存虚线创建草稿可横移、调整两端和拖到当前可创建 Person 行，整个过程中不得调用服务端 transform mutation；同时验证通过表单修改人员、时间和内容后创建。既有投入总览只读；双击或 Enter 打开宽版详情，基本信息必须明确展示类型、状态、所属人员与关联 Task（关联 Task 可直达详情），完整上下文可见且只有目标 Segment 可编辑。草稿或详情有未保存修改时 Esc/关闭必须确认，失败时表单必须保留。资源选择和视口状态由 URL 保存，时间范围由已选内容自动派生。
6. 统一界面 新增过去/未来的独立及任务关联投入，只填写人员、时间、内容及可选任务；修改并刷新核对持久化，软删除后不显示。不得出现类型、状态、优先级、输出、确认/部分确认、合并或批量操作。重叠投入正常展示，不产生投入待办或通知。
7. `/progress` 默认显示进行中的参与任务，切换全部后草稿/终态 Task 表和计划轨道同步。行动待办只统计当前任务节点与审批，不包含投入确认；逾期当前节点仍计入 criticalCount。普通投入到期后保持原值，不产生新待办或通知。
8. 在 Desktop `1440x1000` 上分别验证响应式冻结行标题、页面无横向溢出、底部滚动与顶部日期轴/时间对象同步。覆盖空数据、超长名称、跨年、超过 366 天、三年裁剪提示、单块自动二分和 20,000 对象/16 块预算错误；测试不得联系真实飞书服务。
9. `/progress/task/:id`、`/progress/my-timeline`、`/progress/resources/conflicts`、`/progress/tags` 与 `/admin/roles` 必须返回 404。资源计划默认显示全部，也可按 Project/Task/人员多选；验证集合并集、超过 25 个 Task 和 50 个人员仍一次完整装配、只读 Plan 与可交互 Person 混排、焦点固定、空选择、软删除投入和旧归档不返回也不渲染，以及内容两侧两个上海日历月和 180 天自适应块。旧 `taskCursor`/`personCursor` 必须被忽略并从规范 URL 移除。我的工作和 Task 工作台不得出现冲突标记、投入比例或完成比例；重叠 Segment 不得产生冲突待办、通知或 outbox。
10. 打开 `/progress/notifications`，只展示当前收件人的站内通知；可按类型/未读筛选、标记单条或全部已读，跳转对象前仍要按业务对象权限过滤。
11. 页面不得出现旧项目、阶段、周报、提醒或 `PROJECT_MANAGER` 角色文案；当前风险区不得出现旧 Stage 风险或计划节点绑定入口。页面不得出现 500、Next.js error overlay、未处理浏览器错误或横向滚动。
12. `/progress/projects/*` 与 `/progress/tasks/*` 是当前正式路由；旧路径不得重定向。带 `timelineDate`、`timelineFocus`、单值 `personId`/`taskId`、`start`/`end` 或 `zoom` 的链接应忽略这些值，并将其从规范 URL 移除；`focus`、`center`、`scale` 与复数资源选择继续保留。收缩 migration 集成测试仍需验证历史旧表、旧 enum、`PROJECT_MANAGER` 数据和 `channel=progress` outbox/recipient 被删除；HEAD 还必须证明新 Project 不含 Stage、`ownerOpenId` 等旧签名。
13. Project/Task 生命周期、审批、风险和评论通知的飞书按钮与站内通知必须使用同一个规范目标：Task 使用 `/progress/tasks/[id]`，Project 使用 `/progress/projects/[id]`，同时存在 `taskId/projectId` 时 Task 优先，不得回到“我的工作”。Terminal 的合法 `focus`、Project 立项的 `#establishment` 和 Segment 的 `/progress?focus=[segmentId]` 继续保留；已删除 Task/Project 分别回到对应列表。浏览器冒烟需验证登录后直达详情，以及未登录时先显示名称预览、点击登录后保留原目标的回跳，不要求定位单条风险、评论或审批记录。

### 待办与审批专项测试

1. `tests/project-management-s8.spec.ts` 验证 Action Inbox 不返回 `TERMINATION`/“任务结束申请”，而是为在职有效 OWNER/PARTICIPANT 返回 ACTIVE Task 的 Current Plan 当前节点。Milestone 必须匹配 `activeMilestoneNodeId`；进入结束阶段后返回 ACTIVE Terminal。DRAFT、终态、已删除 Task、已移除成员、旁观者、管理员非成员、候选/历史 Plan 和停用 actor 均不得获得当前节点。
2. 相同 Milestone 存在未撤出的 `PENDING` Review、相同 Terminal 存在 `PENDING` Termination Review 时，成员当前节点必须隐藏；全局管理员只看到对应审批项。待处理 Revision 不隐藏当前节点。逾期当前节点为 `CRITICAL` 并计入 `criticalCount`，未逾期为 `MEDIUM`。
3. 混合数据流使用小页循环加载，断言全局顺序、无重复、无缺口且 `generatedAt` 跨页保持不变；格式错误、字段注入、校验被破坏和跨 actor 游标均返回中文 `VALIDATION_ERROR` 与安全字段错误。只有带非空 `fieldErrors.cursor` 的 `VALIDATION_ERROR` 才表示游标失效；其他校验错误不得误导用户重新加载队列。游标锚点离开当前队列后应拒绝；客户端保留已加载内容，但不再重放失效游标，而是通过“重新加载队列”无游标获取并整体替换为新的权威首屏。普通网络失败仍保留原游标供重试。
4. `tests/project-management-ui-routes-responsive.spec.ts` 在 Desktop `1440x1000` 验证完整行包含类型、严重度、标题、摘要、Project/Task、Node 类型/状态、相关时间和明确操作按钮；空列表、超长内容和无页面级横向溢出均受覆盖。创建 55 条待办时首屏只展示 50 条；已加载的非锚点退出队列时，游标仍有效且 APPEND 必须保持首屏统计与 `generatedAt` 快照，只追加 items 和更新 `nextCursor`。已消费锚点退出队列后，加载更多必须显示结构化中文错误并保留 50 条旧内容，“重新加载队列”恢复为无该锚点的新首屏，随后网络失败仍可用原游标重试并无重复、无缺口地加载全部剩余项；返回 `/progress` 只预览 8 条。

### 机器人审批卡片专项测试

使用官方 runner 创建隔离 PostgreSQL 并启动受控服务，不得传入日常开发或生产数据库：

```bash
npm run test:e2e -- tests/project-approval-cards.spec.ts tests/project-approval-cards-ui.spec.ts tests/project-approval-cards-migration.spec.ts
```

- Node 卡片契约测试随 `npm run check` 执行，验证三类操作、纯文本、长度限制、只读结果及旧 payload 兼容。
- 数据库测试全程 mock 飞书 HTTP，覆盖全部审批决定、重复回调、收件人/应用伪造、停用与撤权、网页抢先审批、修订轮次隔离、租约恢复、事务末尾失败回滚、更新重试、CardKit/UUID 复用及实际 fallback 机器人。测试仅在 mock 范围内解除禁发，退出时恢复环境；禁止真实外发。
- UI 测试在 `1440x1000` 和 `393x851` 验证第二轮修订的网页批准、数据库终态、卡片同步任务、无页面错误与横向溢出。
- 迁移测试由 runner 在其本机隔离实例中另建具备所有权标记的 target/shadow 数据库，对旧 schema 写历史哨兵后两次执行 `npm run db:deploy`，核对历史保留、无通知补发及 schema drift；仅清理本次拥有的数据库。

本功能涉及权限、状态、数据库和通知，完成门禁为 `npm run check`、完整 `npm run test:e2e` 和 `npm run build`；专项通过不能代替全量回归。真实飞书客户端交互仍需在授权的测试账号上验收，自动化不得联系真实收件人。

#### 修订审批卡片完整时间线

定向入口：`npm run test:e2e -- tests/project-approval-cards.spec.ts tests/project-approval-cards-ui.spec.ts tests/notification-outbox-priority.spec.ts tests/revision-approval-timeline-migration.spec.ts`，必须通过官方 runner 的隔离 PostgreSQL、受控服务和飞书出站保护。图片上传、CardKit 创建与更新全部 mock；不得发送真实飞书消息。

`revision-approval-timeline.node.ts` 随 `npm run check` 覆盖 200 节点、历史修订、长名称跨页无省略、提前完成规则、SVG 注入转义、PNG 尺寸、图片预览与意见草稿。集成覆盖冻结快照、多收件人缓存／页码隔离、重复和迟到翻页、权限撤销、图片失败重试、跨应用缓存隔离、禁发／allowlist、慢图片上传期间审批结果更新及终态翻页。现有网页审批在 `1440×1000`、`393×851` 验证第二轮审批与冻结快照保留。Feishu 原生卡片由平台渲染，自动化不模拟其 UI；发布前可用纯合成内容创建未发送的 CardKit 实例验证 schema，另行人工检查飞书桌面／手机实际表现。

本功能完成门禁：`npm run check`、完整 `npm run test:e2e`、`npm run build`；新增迁移需在显式隔离 PostgreSQL 执行 `npm run db:deploy`、重复部署与 Prisma schema drift 检查。迁移只增加字段／缓存表，不补发历史消息。

### Project 立项专项测试

1. `/progress/projects` 无参数时默认“只看我参与 + 进行中”，显式 `mine=0&status=` 可取消默认；Desktop无横向滚动。
2. 普通账号可提交完整立项但不能审批；两类全局管理员可通过或驳回。驳回保留同一 Project，原申请人可修改并创建新轮次。
3. 立项提交不改变所选 Task；批准时全部 Task 原子挂载，冲突时零部分写入。Task 成员同步为 Project Participant，Project Owner 不获得 Task 写权限。
4. 空 Project 可以直接结束；未删除的 `DRAFT` 或 `ACTIVE` Task 会阻止结束，仅包含 `COMPLETED/FAILED/CANCELLED/TIMEOUT/ARCHIVED` Task 时允许结束。阻塞请求必须零写入，详情阻塞数必须精确且明细最多 10 条；Task 完成进度必须显示 `COMPLETED /（未删除总数 - CANCELLED）`，同时保留原始总数供空 Project 与结束门禁使用。软删除保留 Task 并清空 `projectId`，删除对象直达返回脱敏 404。
5. 头像只接受真实 PNG/JPEG/WebP 且不超过 2 MiB；所有自动化测试继续使用禁通知环境，不发送真实飞书消息。
6. Desktop `1440x1000` 打开 `/progress/projects/[id]`：概览显示头像、唯一主标题、状态、负责人和 Task 完成进度；展开补充资料查看完整内容与成员，权限操作保留；不得显示立项历史或 raw 审计卡片。`PENDING_APPROVAL` 时，`#establishment` 审批区还必须只展示当前轮次、提交人、提交时间和申请 Task 的名称/中文状态，零 Task 时显示明确空状态；管理员可见审批控件，申请人只读。工作台顶部同页提供完整时间线，默认只包含本 Project `ACTIVE` Task 的 Current Plan，同时展示 Project/Task 全部有效成员在其他 Task 和独立投入中的完整时间；每条已显示计划轨道的左侧 Task 标题必须链接到对应 Task 详情。时间线下方桌面三栏分别展示 Project 自身及所属 Task 风险与 Project 评论、全量分组任务及风险录入、中文近期动态；窄屏先展示任务主体再展示协作和动态，不再切换详情分区。旧 `section` 链接仍显示完整页面。Task 按七种精确状态进入独立分组，只渲染非空分组；进行中默认展开且全选，其余默认折叠且不选。逐条选择、组级全选/全不选/部分选择和“已展示 X/Y”均须同步计划轨道；折叠或展开不得改变选择，计划筛选不得移除人员行或 Segment。已完成节点使用绿色勾选，未完成节点保留普通圆点。定位按钮仍选择当前进行中的非 Revision 节点，没有 Active 节点时回退到 Start；范围外目标通过规范 `focus` / `center` 回载后，应额外显示并展开目标状态组、滚动到时间线并聚焦目标。节点超限时分组仍可展开查看 Task，但显示控件禁用。统一界面仍要验证无横向溢出、长 Task 名称、完整人员投入和投入悬浮 Task 信息。Task 与 Project 工作台须保留当前节点红色已逾期、琥珀色 72 小时内即将到期、绿色超过 72 小时提示；`tests/current-node-deadline-ui.spec.ts` 验证同页列表/节点详情与时间线颜色一致，边界用固定时钟，自动更新用可推进时钟；终态及无有效日期不产生警示。

### 风险、评论和近期动态专项测试

1. ACTIVE Project/Task 的负责人、参与人和两类全局管理员可以提出及解决直接风险；普通旁观者服务端返回 `FORBIDDEN`。DRAFT、待审批和终态不能提出风险，ACTIVE 与终态可解决既有 `ACTIVE` 风险。
2. 同一对象创建多条未解决风险，逐条解决并验证风险表状态、解决人/说明/时间、领域审计、站内通知、durable outbox、recipient、非 mandatory 和稳定事件键。`risk_created` 与 `risk_resolved` 均通知直接目标的负责人、参与人、活跃全局管理员和操作人并按账号去重；操作人关闭对应飞书偏好后仍有站内通知但不进入飞书 payload。Task 事件不得扩散给仅属于其 Project 的成员。并发重复解决只能成功一次。
3. 所有已登录用户可在未删除 Project/Task 发表评论；发布后验证 `comment_created` 的站内通知与 durable outbox，收件人同样为直接目标成员、活跃全局管理员和操作人并按账号去重；必须覆盖成员操作人、管理员操作人及非成员评论者，且三者使用相同偏好规则。只有全局管理员可软删除；删除后普通列表不可见，但正文、删除人、删除时间和删除审计仍在数据库，不得产生站内通知或 outbox。
4. 风险和评论首屏及加载更多均为 20 条，游标同时约束 `createdAt + id`，跨目标或筛选游标必须拒绝。Project 自身风险和当前所属 Task 风险分别计数、分页；Task 移出后不再进入原 Project 风险区。
5. Project 动态包含自身事件和事件发生时所属 Task 的白名单事件；Task 移动事件在新旧 Project 两端可见。既有缺少 `projectId` 的普通 Task 审计不回填且不进入 Project 动态，未知 action 隐藏。
6. 切换动态分类后必须由服务端重新查询；版本 token 变化触发刷新，页面隐藏暂停、恢复可见立即检查，失败保留当前内容并重试。Desktop `1440x1000` 验证长正文、长姓名、空状态、无 error overlay 和无横向滚动。
7. 自动化始终由官方 Playwright runner 创建隔离数据库并设置 `NOTIFICATION_DELIVERY_DISABLED=true`；飞书 HTTP 必须显式 mock，并解析交互卡片断言按钮的完整绝对 URL，覆盖 Project、Task、Task 优先、删除对象列表回退及旧 `/progress` outbox 推导，不得使用开发/生产数据库或真实飞书投递。

近期动态 formatter 的无数据库纯映射回归可单独执行：

```bash
npm run test:node
```

### Task 创建页专项测试

自动化和人工检查都必须使用隔离测试数据库并保持 `NOTIFICATION_DELIVERY_DISABLED=true`。创建 Composer 必须覆盖 Start/Milestone/Terminal 严格时间顺序、0/200/201 节点、临时与非法节点、Inspector、撤销/重做、Desktop TimeCanvas 的 Shift/框选/整组拖动和双向批量移动，以及 v4 localStorage/IndexedDB 恢复、账号/环境隔离、Web Locks、多标签页离开保护和成功清理。

1. 桌面 `1440x1000` 打开 `/progress/tasks/new`：页面按 Task 信息、TimeCanvas、共享节点导航、节点 Inspector 纵向排列，初始计划只有 Start 和名称为 `Terminal` 的 Terminal；负责人和参与人员分别显示头像胶囊及独立搜索框，不再使用统一人员选择器加角色下拉框；不得出现桌面节点表、节点复制、批量选择/删除、独立校验按钮，也不得查询或展示成员投入与 Busy 数据。
2. 验证旧 `start` 参数被忽略并从规范 URL 移除，`relatedTaskId` 和 `templateTaskId` 仍可预填且不回退。无模板时 Start 为上海时区次日 `09:00`、Terminal 为 Start 后 14 天；模板保留 Milestone 内容、时间和自定义 Terminal 名称。
3. 分别创建含 0、1、200 个 Milestone 的 Task，并通过服务端和数据库验证 Current Plan、严格 sequence、Terminal 名称、显式成员集合、审计，以及仅在有成员时产生的站内通知和 outbox；创建者不得被隐式写为 Owner。201 个 Milestone 必须在客户端与服务端被拒绝。创建失败保留草稿和幂等键，成功清理本地草稿并跳转工作台；还要验证无前缀旧版创建 hash 可幂等重放、带版本前缀的新 hash 仍拒绝成员角色变化。
4. 构造 Start=首个 Milestone、相邻 Milestone 同刻、最后 Milestone=Terminal 和任意逆序输入；新建、Draft 替换、模板副本与 Revision 目标均不得保存。已有只读/Active 旧同刻计划仍可打开并显示兼容提示，不得被自动改时。
5. 验证 Terminal 名称 trim 后空白、200/201 字符边界；自定义名称在创建、Draft 编辑、Revision、模板复制、查询、工作台、版本差异、审计和快照中保持一致。默认 `Terminal` 不改变既有 canonical hash，自定义名称及其变更必须改变 hash。
6. Revision 创建必须直接进入待审批；使用受控服务端时钟分别验证 `revisionAt` 等于 Start、Candidate Terminal、最后完成 Milestone 和上一条有效 Revision 时允许，越界时事务零写入。真实时钟用例验证创建时间落在请求执行窗口内，伪造客户端时间、并发幂等重试、驳回重提和批准均不能修改已记录的时间，审计与 outbox 保持一致。驳回后修改应直接重新送审且 `reviewRound + 1`，不存在 Draft 或单独 Submit。分别从待审批和已驳回状态取消，验证 `revision_cancelled` 使用通知机器人并直达 Task，创建人、OWNER、操作人和活跃全局管理员按账号去重；所有轮次未完成审批 outbox/recipient 置为 `CANCELED`、旧站内审批已读、已发送记录保留，重复取消 exactly once。还要覆盖 PROCESSING outbox/recipient 与 worker 的 outbox→recipient 并发锁序、收件人解析后状态变化的发送前复核，以及无 round 旧消息不得在第 2 轮误发。
7. 批准前 Revision 只出现在历史；批准后才进入 Current Plan 时间轴。Revision anchor 不增加阶段带，所有投入新增、更新和重关联入口均拒绝 Revision 节点。
8. 在画布与共享节点导航选择 Start、Milestone、Terminal；画布高亮、节点导航、Inspector 和所选节点的前置阶段块必须双向同步。从节点导航选择节点时，桌面 TimeCanvas 必须自动横向滚动，将对应时间点带入可视区。桌面另验证 Shift 点击增减和从空白画布拖动框选，矩形只按可编辑锚点中心命中；普通点击收敛为单选，空白点击仍打开快捷创建。多选数量和高亮不得写入本地草稿。阶段块可点击并选择其下一节点；零 Milestone 时点击 Start → Terminal 阶段应选择 Terminal 并高亮整段。
9. 从空白画布快捷菜单新增 Milestone、移动 Terminal；非法时刻的操作保持禁用并显示原因。新增 Milestone 应立即以琥珀虚线临时节点进入画布和共享节点导航，前后两段阶段块同时标记临时；补全必填项后自动转正。
10. 拖动及键盘移动 Start、Milestone、Terminal，分别验证小时档 30 分钟、日/周档 1 天、月档 7 天吸附和上海时区增量。桌面选中多个可编辑节点后，鼠标拖动任一已选节点必须以同一时间差预览并移动整组，保持组内相对间隔且不改未选节点；一次撤销/重做覆盖整组。碰撞、严格边界或画布边界非法时整组零修改并给出中文提示。单节点拖动预览期间节点前后阶段块必须同步伸缩，Milestone 穿越时按预览时间重排连接；Start、Terminal 与 Milestone 的严格边界必须在预览阶段钳制，锚点不得先越界再于松手后回弹。无合法吸附位置时保持原值并提示放大画布或使用 Inspector。
11. Inspector 不显示保存/取消；Start、Terminal、Milestone 输入实时同步到画布、节点导航和自动校验。Desktop 多选状态栏显示“批量移动”，Dialog 必须显式选择“当前及后续”或“仅已选节点”，并覆盖正整数天校验、前移/后移、取消和非法结果零修改。“当前及后续”包含当前焦点及时间不早于它的可编辑节点，“仅已选节点”不影响未选节点；只读承接节点不移动，成功操作由一次撤销/重做覆盖整批。清空或输入同刻/越界时间时，字段与问题摘要显示错误而画布保留最后合法位置；同一节点连续修改多个字段只需一次撤销即可整体恢复。
12. Milestone 只能在节点详情中单独删除；临时节点切换后保留并可显式删除，Start/Terminal 永远不可删除。页面不得出现节点复制、勾选或批量删除入口。
13. 刷新页面后恢复 v4 临时节点、最后合法画布位置与选中节点，并验证 v4 Inspector 工作副本转换为实时临时节点。预置 v1/v2/v3 localStorage 与 IndexedDB 数据后不得出现恢复或导出提示，tombstone 最终删除旧数据；当前 v4 草稿仍完整恢复。另用 200 个 Milestone、每个四项 2,000 字符且包含 JSON 转义字符的极限草稿验证 IndexedDB 正文、`localStorage` 指针、刷新往返、两个同账号标签页并发“保存并离开”、立即“放弃并离开”不会被待触发防抖重新写回，以及创建成功后的双存储清理。
14. 创建零 Milestone Task 后执行激活：Task 和 Terminal 均为 `ACTIVE`，`activeMilestoneNodeId=null`；工作台和列表使用 Terminal 名称/日期，审计和激活通知使用 Terminal 名称，不显示“当前没有 Active Milestone”。OWNER/PARTICIPANT 提交结束申请后 Task 仍为 `ACTIVE`，全局管理员批准才在同一事务结束 Task，并写审计和 `project-management` outbox。
15. Task Composer 与 Task Workbench 的共享节点导航验证节点符号、选中/完成/错误态和上海日期；使用长 Task/Terminal/Milestone/成员名称、长错误、慢提交、空列表和 200 节点验证桌面无页面级横向滚动、无 Next.js overlay、无未捕获浏览器错误，Inspector 和节点导航滚动/换行可用。
16. 共享节点导航在所有窗口使用相同组件；仍能创建零 Milestone Task、编辑 Terminal 名称、修正严格时间错误，并验证无横向滚动、重复焦点、服务器错误或未捕获浏览器错误。

### DRAFT Task 统一编辑专项测试

1. Owner 从 DRAFT 工作台右上角进入 `/progress/tasks/[id]/edit`；按钮顺序为“编辑 Task → 激活 Task → 删除草稿 → 复制链接”，工作台不再出现“编辑 Draft 计划”，DRAFT 的概览、成员和计划均无保存控件。删除草稿只对 Owner/全局管理员显示，需二次确认并软删除 Task；激活后编辑与删除草稿按钮都消失，直达编辑 URL 重定向工作台；不可查看或无 metadata 更新权的用户直达 URL 得到脱敏 404。
2. DRAFT 激活使用事务内服务端时间复核 Current Plan 的 `plannedStartAt`；开始时间在未来时必须拒绝且 Task、节点、审计、通知和 outbox 零写入，开始时间已到达时保持既有激活流程。已经离开 DRAFT 的历史 Task 不追溯处理。
3. 编辑页在 Desktop 均复用纵向 Composer，并回填元数据、关联 Task、全部现有 Owner/Participant（包括停用人员）、Start、既有 Milestone/Terminal 及节点 ID。负责人和参与人员使用与创建页相同的分组头像胶囊和独立搜索框，选择人员即加入对应分组。最终 schema 不存在 `LEAD/MEMBER/REVIEWER/VIEWER` 运行时成员，旧事实仅在领域审计中查询。关联选择器排除当前 Task。
4. Owner 一次修改基本信息、关联 Task、成员、既有节点、新 Milestone 和 Terminal 后保存；数据库全部更新、既有 nodeId 保留、新节点产生稳定映射、`snapshotHash` 更新、Task `lockVersion` 仅增加 1，并只产生一条 `pm.task.draft.update` 审计。失败时任一区域都不得部分提交，且不得产生站内通知、outbox 或真实飞书调用。
5. Participant 可进入编辑页并保存元数据与计划；成员区只读、没有搜索/添加/移除/角色控件，请求省略 `members`，数据库成员保持不变。直接伪造 `members` 或移除有关联 Segment 的成员必须被服务端拒绝并完整回滚；Segment 不再关联节点，因此删除草稿节点不受 Segment 阻挡。
6. 未修改时桌面和移动主保存按钮均禁用；选择节点不应被视为内容修改。客户端和服务端字段错误定位相应区域，无法映射的业务错误显示中文提示。保存成功清理该 Task 编辑草稿并返回新版 Task 工作台，展示权威最新数据。
7. 编辑草稿按环境、账号和 Task ID 隔离；刷新仅在 Task、Plan Version 和基础 lockVersion 全匹配时允许恢复。失去成员管理权后，恢复必须以服务端标准成员覆盖本地成员改动，同时保留其他可编辑内容。服务端版本变化后旧草稿不能恢复或覆盖，只能导出或“放弃并加载最新版本”；`STALE_TASK` 保留当前输入，不隐式刷新或合并。
8. 领域测试覆盖并发相同 lockVersion 只有一次成功、错误 Plan Version、非初始 v1 Current Plan、非 DRAFT、权限拒绝、关联/成员/计划晚失败回滚和完整审计。UI 在 Desktop 另覆盖长 Task、节点、成员、长错误、零/200 Milestone 和窄屏无横向溢出、Next.js overlay 或未捕获浏览器错误。

### 提前完成节点与 Revision 回归

定向入口：`npm run test:e2e -- tests/project-management-early-completion.spec.ts tests/project-management-early-completion-ui.spec.ts`；纯时间规则、同刻历史、毫秒边界、移动及草稿恢复用例纳入 `npm run test:node`。全部数据库/浏览器用例通过官方隔离 runner，保持飞书禁发保护。

验证 A 已完成、B 计划时间在未来时提前验收 B，立即发起 Revision，把 C 和 Terminal 调整到 B 原计划时间之前，经过驳回重提和批准后正确生效。核对原计划时间、实际完成时间与历史快照保留，幂等请求及审批不重复写审计/outbox，非法后缀、过期版本和无权限操作零写入。Task、Project、人员/资源画布及 focus 定位一致；正常 Terminal 提前完成前移，延期、缺失时间及异常结束不前移。桌面 `1440x1000`、窄屏 `393x851`、`360px` 验证只读承接时间、可编辑后缀送审、候选轨道、无横向溢出及浏览器异常。跨模块完成门禁为 `npm run check` 和完整 `npm run test:e2e`。

### Revision 通用 Composer 专项测试

定向回归使用 `npm run test:e2e -- tests/project-management-plan-mutations-revision-time.spec.ts tests/project-management-lifecycle.spec.ts tests/project-management-plan-mutations-draft.spec.ts tests/project-management-ui-workbench.spec.ts`，通过官方 runner 的隔离数据库、受控服务和禁发保护运行。固定日历的服务测试使用测试进程内的 Date mock 并在结束后恢复；真实时间落库与浏览器送审用例使用实际时钟。编辑器移动和本地恢复的纯逻辑回归纳入 `npm run test:node`。完成门禁仍需 `npm run check` 和完整 `npm run test:e2e`。

1. ACTIVE Task 的“发起 Revision”必须进入 `/progress/tasks/[id]/revisions/new`；非成员直达新建 URL 得到脱敏 404，非 ACTIVE 时返回 Task 工作台，已有 Candidate 时也返回工作台并展示“当前 Revision 候选”。
2. Desktop 均验证纵向 Composer：顶部使用与 Task 创建页一致的“基本信息 / 组织与分类 / 成员”结构并只读展示权威 Task 内容，不显示独立“Revision 信息 / 只读基线”；页面自动选中一个不可删除的当前 Revision 节点，Revision 名称、Revision 详细内容在节点详情中填写且必填，Revision 时间只读。Start/已完成 Milestone/已生效 Revision 只读，当前 Revision Marker 的时间固定且不切割阶段带，后续 Milestone 与 Terminal 可编辑；Desktop 的 Shift/框选只能组合后续可编辑节点，当前 Revision 与只读承接节点均不能加入选中组。验证当前 Revision 的鼠标拖动、键盘移动和批量选择不能改时，名称及详细内容仍可修改；Desktop `1440x1000` 与窄屏 `393x851`、`360px` 均检查只读时间与页面无横向溢出。节点详情只显示红色校验提示框，不再重复显示“问题列表”。创建按钮为“创建并送审”，成功返回 Task 工作台并持久化 `PENDING_APPROVAL`，工作台候选卡片与批准后的 Current Plan 节点详情均回显名称和详细内容。
3. Desktop 在 Revision 等待审批时验证 Current Plan、自动候选 Plan、历史 Plan 和人员投入的顺序；候选行回显修改后的 Milestone/Terminal、使用“待审批候选”语义且无编辑入口。提交人可查看但无批准按钮，管理员比较后批准会持久化目标 Plan 为 Current；异常基线场景显示警告、批准禁用且仍能驳回。统一界面不得横向溢出、出现 Next.js 错误覆盖层或未捕获浏览器错误。
4. 被驳回记录的“修改并重新送审”进入 `/progress/tasks/[id]/revisions/[revisionId]/edit`；仅创建人（仍有 `revision.create`）或 Owner/全局管理员可进入。保存按钮同为“修改并重新送审”，成功后 `reviewRound + 1` 且直接回到待审批，不存在 Draft/Submit。
5. Revision 本地草稿按环境、账号、Task、基线计划/锁或 Revision/候选 `updatedAt` 隔离；刷新后可恢复 Revision 名称、Revision 详细内容、节点、选中项与可编辑节点的最后合法画布位置。篡改或旧草稿中的 Revision 时间必须被权威时间替换，包含旧 Inspector 草稿和节点位置元数据；新建后验证真实落库时间，驳回重提后验证原时间未变。版本冲突不得覆盖服务端，必须保留并允许导出或显式放弃加载最新版本；成功清理失败不得伪装成服务端失败。

## 反馈中心测试

1. 打开 `/feedback`。
2. 默认筛选应为“活动”，列表只包含 `OPEN` 和 `IN_PROGRESS`。
3. 筛选顺序应为“活动 / 待处理 / 处理中 / 已关闭 / 全部”。
4. 点击“全部”，滚动列表并点击一个已关闭反馈。
5. 期望筛选仍保持“全部”，URL 更新 `selected`，右侧详情更新，页面不跳回已关闭筛选。
6. 再点击待处理或处理中反馈，仍保持“全部”。
7. 直接打开 `/feedback?selected=<closedId>`，初始应自动进入“已关闭”视图并显示详情。
8. 新建反馈后应跳到新反馈详情，新反馈出现在“活动”中。
9. 上传图片超过数量、类型、单张 20MB 或合计 50MB 限制时显示中文错误。
10. 有权限用户可回复、修改状态；无权限用户不能执行管理操作。

## 管理员面板测试

1. 统一超级管理员进入 `/admin/accounts`，应看到「车组职责配置」「技术组职责配置」「用户与角色」三块；非超管和项目管理员访问页面或直接调用账号搜索/角色 Server Action 均被拒绝。`/admin/roles` 必须返回 404。
2. 在车组和技术组职责矩阵中搜索账号并就地添加/移除四类报销角色；指导老师支持保存和清除审批邮箱，邮箱规范化结果应立即回显并写入安全审计。统一使用职责表格，窄窗口通过表格容器滚动查看完整内容。
3. 在「用户与角色」表单中搜索统一账号，授予项目管理员或带范围的报销角色；重复授予显示角色已存在。授予超级管理员以及撤销超级管理员/项目管理员必须确认，报销角色从标签直接移除并显示结果 toast。
4. 按姓名、角色、车组和技术组筛选账号，验证 30 条服务端分页；空结果显示中文空状态。账号表/移动卡片应展示当前项目与报销角色，并可打开「查看记录」弹窗查看飞书身份、角色历史和安全审计。
5. 对角色增删验证 UI、数据库活跃/撤销记录、角色历史、安全审计、站内通知和 mandatory outbox 一致；项目角色 UI 不得提供 `GROUP_LEADER`，直接提交该角色也必须被服务端拒绝。页面不得出现项目访问启用/禁用筛选或操作。
6. Person 为 `INACTIVE` 的统一账号仍可进入 `/progress` 并读取全部未删除历史数据，但创建 Task、修改项目业务、新增 Segment 和所有采购写入都必须由服务端拒绝；项目与采购 UI 均呈现只读，该 Person 不可作为新增成员或新通知收件人，历史成员和历史 Segment 继续展示。账号后台当前成员列表、职责矩阵和选择器不展示该 Person，但既有历史事实不得物理删除。
7. 验证禁止自撤销超级管理员、最后一名超管保护、最后一名可用全局审批人保护、重复提交幂等和可理解的中文错误。
8. 使用长姓名、多角色、身份缺失、缺少报销 User、空职责和长错误消息验证 Desktop；选择器弹层、职责卡片、账号列表和记录弹窗均不得造成横向滚动。
9. 对失败 outbox 执行重试，期望状态变化且不重复发送已成功收件人。
10. 在 `/admin/system` 触发飞书用户同步，期望同步结果 toast 显示新增、更新、停用和恢复数量。飞书鉴权、网络、HTTP 或响应失败时，Desktop 均应显示白名单化中文错误，不出现生产 Server Components 通用错误，也不得把原始响应或内部异常返回客户端；`tests/feishu-user-sync-action-result.spec.ts` 覆盖错误分类与脱敏。`tests/feishu-user-sync.spec.ts` 验证跨部门离职合并、快照缺席成员停用、返岗成员恢复、历史采购/角色关系保留、领域审计完整和冲突回滚后的脱敏审计；同一套回归还应让快照同时包含新人和超过 30% 的待停用成员，第一次通过公共 API 获得确认令牌并回滚，第二次先证明已撤权确认人携正确令牌仍整批失败且不写确认审计，再由在职超级管理员在独立事务成功创建新人、停用成员并写确认审计；普通比例的手动同步还需在等待管理员集合锁后复核发起人权限，模拟撤权先提交时应拒绝同步，并保证新人身份、返岗 Person 状态和审计零写入。人工另验证根部门授权缺失、分页不完整、快照变化令旧确认失效，以及最后一名有效全局管理员缺失时同步整批拒绝。`tests/inactive-person-procurement-safety.spec.ts` 与项目生命周期回归另验证停用人员只读历史、不能写入、不能删除采购历史订单或成为订单通知收件人；停用反馈账号会在 Desktop 真实提交新反馈和回复既有反馈，均显示中文拒绝且 Feedback、Message、FileAsset、outbox 零新增。该组还覆盖同步停用与采购写入的 Person 行锁并发顺序；`tests/global-time-markers.spec.ts` 验证停用超级管理员不能保存全局关键时间点；`tests/account-management.spec.ts` 和 `tests/project-establishment.spec.ts` 分别验证通讯录与账号权限反序 Person 锁、全局角色撤销及立项提交的锁顺序，释放后并发操作均完成且不发生死锁；`tests/procurement-budget-import-atomicity.spec.ts` 验证已撤权超级管理员在预算写事务内被拒绝且预算零写入。
   `tests/feishu-user-sync-action-result.spec.ts` 还会通过仅受控 Playwright 服务开放的测试夹具直接调用 Server Action：未登录与非超级管理员分别返回 `UNAUTHENTICATED`/`FORBIDDEN` 且账号、身份、人员、用户、角色和审计记录计数不变；超级管理员调用则越过鉴权并由飞书出站守卫形成安全 `FEISHU_UNAVAILABLE` 结果。`tests/logger.spec.ts` 验证底层网络 cause、错误代码和堆栈经递归脱敏后仍保留，同时稳定的 `syncFailureCode` 不会被 logger 的异常类名覆盖。
11. 在 `/admin/time-markers` 新增名称和上海时间，保存后从数据库核对 UTC 时间；再用鼠标、触摸和键盘方向键移动胶囊，确认表单仅产生本地草稿，点击「保存全部」后才原子生效。保存 pending 时输入与拖动必须同时禁用；删除应为软删除并保留逐项审计；非超级管理员直接调用 Server Action 必须被拒绝。重复提交、集合版本冲突、同名/同刻、空列表、200/201 项边界、100/101 字名称、重复 ID 及数据库名称/有限时间约束均需覆盖。两个页面制造集合冲突时应保留旧草稿并展示最新集合；站内链接和浏览器后退都必须确认未保存草稿。
12. Desktop 均确认管理员画布只使用一个共享日期时间轴，关键点显示在与业务空画布相同的内容区，不再出现管理员专用第二时间条；管理员关键点显示上海日期时间和对应竖线并可拖动；保留 92px 紧凑内容区、日期网格、周末底色和贯穿且高于关键点的当前时间红线。在 1440×1000、393×851 和 360×851 下核对红线与日期轴对齐、单一底部滚动控件及页面无横向溢出。个人、资源、Task、Project 业务画布不新增独立行，只显示名称和对应竖线，时间仅保留在 `title`/无障碍文本中，空业务行仍显示关键点；密集长名称必须聚合且可通过键盘/鼠标/触摸打开详情、选择具体点，胶囊不得相互遮挡。桌面 Composer 同样可见并对极远日期保持最多三年逻辑窗口。关键时间点不得抢占业务内容初始中心，也不得产生站内通知、飞书消息或 outbox。

通讯录回归还需验证：当“全部成员”授权按飞书接口语义只返回根部门下的一级部门、未返回虚拟根 ID `0` 时，直接读取根部门成功后继续同步；根部门不可读时必须在拉取任何成员前拒绝。没有一级部门时不得把空 `department_ids` 误判为部分授权，但最终在职成员快照为空仍须零写入拒绝。

## 实时同步测试

使用两个浏览器上下文或两个页面，分别代表用户 A 和用户 B：

1. A 打开采购订单或反馈详情，B 修改同一业务对象。
2. A 在无弹窗时应自动刷新看到新状态。
3. A 打开编辑弹窗时，B 修改同一对象；A 应看到更新提示或在提交旧表单时收到可理解的冲突错误。
4. 采购订单和反馈详情的实时刷新请求应成功；`/api/live-version` 不再接受旧项目/任务 scope。

## 通知与 cron 测试

1. 自动化测试强制 `NOTIFICATION_DELIVERY_DISABLED=true`，并 mock 飞书 HTTP；确认测试过程没有真实网络投递。
2. 飞书传输层分别验证 text、交互卡片和 CardKit，以及禁发、allowlist、通知/审批凭据、`open_id`/`union_id`、审批 fallback、`cardId` 返回和错误脱敏。
3. procurement/feedback/project-management adapter 分别验证 payload、`type`、`botKind` 校验，真实/独立传输收件人计算与去重、完整消息内容和明确用途；普通通知不得使用审批机器人，审批事件只有 Webhook 而无真实审批人时不得标记成功。
4. 创建采购、反馈或项目管理事件后应写入正确 channel 的 `NotificationOutbox`；旧 `progress` channel 必须被拒绝或不存在 adapter。项目管理 adapter 测试应 mock 飞书 HTTP 并验证交互卡包含操作人、项目、任务、通知内容、中文事项名称、时间和中文上下文。卡片与站内通知不得显示 `Task`、`Project`、`MilestoneReview`、`WorkSegment`、原始状态枚举、收件人解析状态或未知 context 键；采购卡片应按各处理环节显示不同的明确中文标题。
5. 飞书网络失败、临时收件人查询失败或缺少 `union_id` 时 outbox 保留可重试状态，不回滚业务状态；未知 channel、非法 payload/元数据和错误机器人用途应终止重试并保留明确错误。
6. 重跑 drain 不重复发送相同 `eventKey`，多收件人通知只重试失败的 `NotificationOutboxRecipient`；首次收件人解析失败和 outbox/recipient 锁过期后都可安全恢复。
7. 同时启动多个 cron 时，应确认不会重复 claim 同一 outbox；如发现重复，记录为并发风险。
8. 验证 CardKit fallback 后跟踪表保存实际机器人和最终 `cardId`，远端 CardKit 错误中的敏感字符串不会进入异常或 outbox。
9. 通过静态搜索确认 IM 消息 API 只在统一传输层、CardKit API 只在 CardKit 模块、Webhook URL 只在 Webhook 模块出现。
10. Task、Project、Revision、风险和评论 mutation 成功提交后应触发非阻塞即时 drain；禁发开关开启时不得启动真实投递。即时触发失败仍由独立 cron 接管，同一事件不得因两条触发路径重复发送。

`notification-outbox-priority.spec.ts` 使用官方 runner 的隔离数据库和纯内存投递适配器，验证普通通知阻塞时卡片独立完成、禁发开关、聚合通知隔离、操作者优先级、每个 worker 的四路并发上限、重复 claim 和失败重试，并在事务临时旧表上验证优先级迁移保留历史字段。`project-approval-cards.spec.ts` 核对三类审批及网页抢先处理时实际审批人的卡片优先级。定向命令：`npm run test:e2e -- tests/notification-outbox-priority.spec.ts tests/notification-outbox-adapters.spec.ts tests/project-approval-cards.spec.ts tests/project-approval-cards-ui.spec.ts`。迁移部署与 schema drift 仍只针对隔离 PostgreSQL 验证，完成时执行完整检查和 E2E。

## 项目管理 P1-P6 测试

Revision 候选结构回归会篡改后缀去复用基础 Plan 的未完成 Milestone 或 ABANDONED 候选中已取消的节点，并验证 Workspace 返回 `UNAVAILABLE`、不包含 Plan 正文且批准事务零写入。

1. `tests/project-management-p1.spec.ts` 覆盖核心 schema 约束：单 Task 单 Current Plan、Segment 时间检查和 Review 幂等键。
2. 身份测试覆盖 `User -> Account/Identity/Person` 首次解析、重复解析幂等、openId fallback 升级为 unionId、同 unionId 下的 openId 轮换、报销 User 原位更新、角色与收件人不丢失、冲突硬失败和非空 `User.accountId` 关联；账号级项目访问禁用已经移除。
3. 授权测试覆盖普通非成员、Participant、Owner、统一超级管理员和项目管理员。所有已登录统一账号都应读取全部未删除 Task、计划、验收、审计与完整 Segment；非成员写入必须零副作用，Participant/Owner/全局管理员按固定矩阵验证允许和拒绝路径。归档旧角色不再产生运行时授权。两类全局管理员均可审批且允许自审，Task 不再存在 `allowSelfReview` 分支。
4. 通知测试覆盖站内通知事务 helper、审计脱敏、审计 append-only、`channel=project-management` outbox 入队、审批用途 allowlist、全局管理员收件人按账号去重、结果通知创建人/提交人加所有 Owner、完整交互卡和通知/审批机器人边界；不得出现 Task Reviewer 或项目组长审批收件人。
5. `tests/project-management-lifecycle.spec.ts` 覆盖 P2/P3 Task 草稿创建、零成员或仅 Participant 草稿、创建者不被隐式写为 Owner、草稿创建者权限、激活时有效 Owner 门禁、幂等键冲突、Current Plan 持久化、0/200/201 Milestone 边界、Start/Milestone/Terminal 严格递增、Terminal 名称传播、零 Milestone 激活 Terminal、并发/过期锁拒绝、Revision 创建即待审批、驳回后修改直接重新送审、review round 通知键、Participant/Owner 的 Revision 管理边界、管理员批准/驳回和自审、Revision 目标 Plan 关联漂移、缺失已生效 Revision 沿用节点或混入其他 Revision 时 Workspace 不下发候选正文且直接审批 action 零写入拒绝、Revision 生效前基础 Plan 不可查询、生效后按 Task/Current Plan 归属安全读取、跨 Task 查询拒绝、零活跃审批人或全部管理员无有效飞书身份时整事务回滚、Planned Segment 待确认标记、Revision 生效不改写 Segment、Milestone Review TEXT/LINK 证据、FILE 证据拒绝、按节点查询实际完成时间与多轮验收中的最终通过 Evidence 及确定性顺序、Workspace/历史计划 DTO 不扩充材料正文、Termination Review 的提交/通过/驳回/要求修订与四种 outcome、相同请求键幂等与不同键冲突、Milestone/Revision/Terminal 跨类型门禁、审批终态释放、重提重新竞争、并发只保留一个待审批、仅管理员审批推进、全员查询、审计和 `channel=project-management` outbox。
6. `tests/project-management-segments.spec.ts` 覆盖统一投入 CRUD、全员读取、本人/负责人/管理员的允许与拒绝路径、任务成员关联、停用人员限制、旧入参拒绝、stale 安全 DTO、事务审计、并发更新唯一成功和软删除幂等；不再执行计划/实际确认或批量流程。
7. `tests/project-management-resource-removal-migration.spec.ts` 从完整前置迁移链创建隔离 PostgreSQL 数据库，写入旧 allocation、Conflict、通知、outbox、checkpoint 和审计数据；应用删除 migration 后验证目标对象消失，普通 Segment、通知、outbox 与审计保留，历史 JSON 只清除顶层 `allocation`。
8. `tests/project-management-ui-composer.spec.ts`、`project-management-ui-workbench.spec.ts`、`project-management-ui-resource-planner.spec.ts`、`project-management-person-kanban.spec.ts`、`project-management-ui-routes-responsive.spec.ts`、`global-time-markers-ui.spec.ts` 和 `project-management-s3-shell.spec.ts` 分别覆盖 Composer、工作台、资源计划、人员看板、路由/响应式、全局关键时间点以及共享壳。人员看板查询边界另由 `project-management-person-kanban-query.spec.ts` 验证。它们验证 `/progress` 统一我的工作、全员可读、按权限编辑的人员看板、全员 Task 工作台、全员资源计划、站内通知中心、统一界面视口、Task 创建/统一 DRAFT 编辑、严格时间顺序、画布/节点表/Inspector 联动、本地草稿恢复与版本冲突、分层权限、审批门禁、旧 URL 及已退役比例/冲突入口；草稿允许零成员或仅 Participant 且不隐式加入创建者，激活前及 ACTIVE 成员修改仍校验负责人，成员集合错误需显示并聚焦成员区，但不得把负责人或可选参与人员的搜索框标记为无效。Task 工作台还覆盖多条已生效 Revision 的基础 Plan 复选框、按需 loading/失败重试、只读历史行倒序、取消隐藏和页面缓存；当前待审批 Milestone 必须向提交人和审批人展示 TEXT/LINK、空证据、历史 FILE 及不安全链接降级状态，同时只有管理员显示审批控件；已完成 Milestone 详情还需展示持久化实际完成时间和最终材料；已完成 Terminal 展示实际结束时间、结束结果、原因和总结。资源计划还须覆盖七个 Task 状态复选框、默认草稿/进行中、空状态集合、终态切换、Task 搜索建议、`focus` 不绕过计划筛选、人员完整投入、快速创建内容默认为空，以及 `taskStatuses` 在复制/刷新/前进后退/缩放后的保留。所有改动 UI 用例必须同时在 Desktop `1440x1000` 运行，并断言无横向溢出和浏览器异常。
9. `tests/feishu-boundaries.spec.ts` 必须继续扫描 `app/progress`、`app/actions/project-management`、`components/project-management`、`lib/project-management` 和项目管理 notification adapter，防止项目管理入口或领域服务直接导入飞书传输层。
10. `tests/project-management-plan-mutations-draft.spec.ts`、`project-management-plan-mutations-active.spec.ts`、`project-management-plan-mutations-concurrency.spec.ts` 和 `project-management-plan-mutations-revision-time.spec.ts` 分别覆盖 Draft、Active、并发回滚与 Revision 时间规则；`tests/project-management-project-updates.spec.ts` 覆盖 Project 组合更新的单一聚合通知、前后成员并集、no-op 和无权限零副作用。共享 factory、副作用快照和数据库 barrier 位于 `tests/helpers/project-management-plan-mutation-fixtures.ts`。回归仍覆盖兼容及整包 mutation 的状态/权限/stale 矩阵、成员不变量、计划 ID 与时间边界、有界审计、`task_updated`/`project_updated` 收件人和中文变更项、专属成员/Project 事件边界、行锁顺序、exactly-once 和事务晚失败回滚；只允许随机本机 `_test` PostgreSQL，并要求 `NOTIFICATION_DELIVERY_DISABLED=true`。

11. Canvas 安全回归按 `project-management-canvas-route-boundaries.spec.ts`、`project-management-canvas-option-safety.spec.ts`、`project-management-canvas-scope-permissions.spec.ts` 和 `project-management-canvas-adaptive-loading.spec.ts` 拆分；共享账号/Task/Segment factory 位于 `tests/helpers/project-management-canvas-security-fixtures.ts`。四组分别验证路由 session 绑定、选择器最小披露、scope 权限/半开区间和自适应块加载/对象预算。资源计划选择器领域回归必须验证默认/显式/空 Task 状态集合与 Project/Task 的交集、状态外 Task 成员不被派生、直接或 Project 选入人员仍展示状态外 Task 的完整投入，以及焦点 Task 不绕过状态筛选。
12. `tests/project-management-s8.spec.ts` 覆盖 Action Inbox 权限/逾期排序、普通/强制通知偏好、停用人员保存偏好返回 `FORBIDDEN` 且零写入、Asia/Shanghai deadline event key、保留清理和完整性巡检；UI 的 S8 场景在 Desktop 验证驾驶舱、待办、可编辑偏好及停用后的只读开关。Tag 删除 migration 由迁移规格验证三张分类表消失且 append-only 审计不被改写。
13. `tests/project-management-s9-cron.spec.ts` 覆盖保留的 PostgreSQL 跨实例 advisory lock、5 秒六字段调度表达式及 notification outbox 进程内防重入；新增 migration 必须在 runner 随机 target 数据库从空库执行。
14. `tests/project-management-performance.spec.ts` 默认跳过。通过 `PM_RUN_SCALE_TESTS=true npm run test:e2e -- tests/project-management-performance.spec.ts` 在官方受控 runner 的随机隔离数据库执行，生成 10k Task、100k Segment、50×100 PlanNode 和 100k 站内通知，保留 p95、query plan、响应体积与浏览器 DOM 门禁；不得对开发、共享或生产数据库设置该变量。除原 14 天查询外，覆盖固定 10 人的 180 天 INITIAL 自适应读取：返回 Segment 数必须与数据库半开区间重叠计数完全一致、超过 5,000 且不超过 20,000、拆分为多个 leaf block 且无失败块；当前 fixture 对应 5,700 条、2 个 leaf，但不将这两个观测值硬编码为门槛。50 人初始读取仍须触发 `QUERY_LIMIT_EXCEEDED`。浏览器在初始周、切月、回周和滚动后核对屏内投入完整且不重复、10 个人员行挂载，并覆盖键盘打开详情、无错误/页面溢出及最终 Segment DOM <1,000、总 DOM <5,000；180 天初始查询另设 p95 <1,500ms 门槛。这些是覆盖和验收要求，不表示未运行或未完成的检查已通过。
15. `tests/project-management-s10-release.spec.ts` 在 `node-db` project 执行一次运维规格：演练工具 fail-closed、空库 migration、两次共享快照、受保护表 row/hash、identity backfill dry-run/APPLY 幂等、整库/上传恢复和旧 contract/直接飞书发送静态扫描。工具只接受本机 `_test`/`_snapshot` 来源，要求 `PM_RELEASE_REHEARSAL_CONFIRM=LOCAL_ISOLATED_REHEARSAL` 与 `NOTIFICATION_DELIVERY_DISABLED=true`，并只创建/删除随机 `pmrel_*_test` 数据库；不得把生产 URL 伪装成允许名称。
16. `tests/task-access-migration.spec.ts` 从完整前置 migration 链构造旧角色组合，覆盖零 Owner 阻断、多 Owner、重复有效成员、Owner 优先、Lead/Member 转 Participant、Reviewer/Viewer 结束、Segment Participant 回填、`GROUP_LEADER` 撤销、旧策略审计、历史成员保留、零通知副作用和后续全局审批人部署门禁。
17. `tests/task-approval-notification-repair.spec.ts` 覆盖修复脚本 dry-run 零写入、旧 outbox 冻结、管理员账号去重、approval bot、版本化事件键、逐审批对象事务故障注入、管理员均无有效飞书 openId 时冻结前阻断和幂等重跑。
18. `tests/project-access-status-removal-migration.spec.ts` 从完整前置迁移链构造 ACTIVE/DISABLED 账号，验证状态列与枚举删除、历史禁用账号迁移审计、通知/outbox 零副作用，以及剩余六个全局管理员数据库门禁均不再引用旧状态字段。
19. `tests/revision-time-marker-migration.spec.ts` 在额外随机 `_test` PostgreSQL 中验证空 Revision 表升级、`revisionAt/reviewRound`、新状态枚举、单候选 partial unique index，以及存在旧 Revision 数据时在破坏性字段调整前 fail-fast。
20. `tests/work-segment-schema-drift-repair.spec.ts` 在 runner 持有的 `_test` PostgreSQL 临时 schema 中重建完整缺失和部分缺失两类 `WorkSegment` 漂移，写入既有 Segment 后连续执行修复与严格 catalog 验证 migration，核对数据保留、默认回填、完整 catalog/OID、约束行为和重复执行 no-op；另构造同名错误字段、列序索引、DESC/operator-class 索引、检查约束和外键动作，验证后置 migration fail-fast 且事务不改变 catalog 或数据。`tests/work-segment-role-node-removal-migration.spec.ts` 还必须从漂移状态按完整合并顺序执行删除准备、历史删除、修复、验证和最终收敛 migration，验证不会在历史删除 migration 前中止；最终删除职责、Node 关联、关联复核和专用通知/历史，同时保留普通 Segment、普通审计、通知、outbox 及 append-only trigger。
21. `tests/single-task-approval-migration.spec.ts` 在 runner 创建的随机 `_test` PostgreSQL 中人工构造同一 Task 同时存在 Milestone/Revision 待审批的异常数据，验证 Milestone 撤出、Revision/候选计划/非承接未完成节点取消、Current Plan 与 Task 锁版本不变、历史终态和采购数据不变、outbox/recipient 冻结、站内通知已读、确定性迁移审计及最终待审批总数为零。
22. `tests/project-establishment.spec.ts` 在 Desktop 验证 Project 默认筛选、立项入口、异步 Task 搜索及选中列表（含长名称和移除入口），并验证当前待审批轮次的提交人、时间、长 Task 名称/中文状态、零 Task 空状态及管理员/申请人权限，以及同页时间线与响应式三栏、旧详情链接、全部状态分组 Task、Project 成员外部/独立投入、悬浮 Task 名称、定位及计划轨道不重复；在领域层验证驳回重提、批准挂载、全量 Task 稳定排序、候选授权、完成阻塞与删除解绑；该 spec 只能使用 runner 持有的隔离 PostgreSQL。
23. `tests/project-management-legacy-history-retirement.spec.ts` 在 `node-db` project 执行一次并创建额外随机本机 `_test` 数据库，从完整 migration chain 升级前状态注入全部旧角色、0/100/小数/空完成比例及既有通知记录；验证活跃异常整事务阻断、迁移等待并发 writer 后归档最终值、迁移期间无关通知写入不被修改且不导致误回滚、显式结束后稳定归档、最终枚举/列、审计不可变、受控 `db:deploy` 记账与重复部署 no-op、旧 preflight 在最终 schema 可执行、current-head preflight 接受 openId 历史快照及撤销后重授和 Prisma schema drift。`tests/functional-panels.spec.ts` 在 Desktop 验证账号历史能显示归档旧角色及 migration 审计来源。

## 统一账号迁移验证

已有数据库发布前按顺序执行：

```bash
npm run accounts:preflight
npm run db:deploy
npm run accounts:validate
```

预检是兼容统一账号迁移前后 schema 的只读命令，应覆盖身份多账号冲突、待创建账号、孤儿角色、重复或非法角色范围、双范围旧项目组长和管理员数量。迁移前非空 User 库要求旧报销超管，迁移完成后改为要求有效统一超级管理员，不得因旧超管已归档而误报。任何阻断项必须非零退出，不能猜测身份或自动拆分双范围。

`tests/legacy-project-management-migration.spec.ts` 在额外的随机本机 `_test` PostgreSQL 中从真实前置 migration 链构造旧用户和角色，验证：

- `unionId/openId` 关联和缺失 Account 自动创建；
- 报销超管、旧项目系统管理员和旧组长的映射；
- `RESOURCE_MANAGER/AUDITOR` 等所有旧角色逐条撤销审计、重复执行不重复审计；
- 旧角色撤销但保留、`User.accountId NOT NULL` 和新范围约束；该历史迁移阶段可存在的 `projectAccessStatus` 会由后续状态移除 migration 单独验证并删除；
- 身份多账号冲突和双范围旧组长会阻止迁移；
- `source=MIGRATION` 审计存在，站内通知与 outbox 为零；
- 活跃旧角色、非法报销范围和重复活跃角色被数据库拒绝。

迁移测试只允许官方 runner 的随机 `_test` 数据库；不得把普通开发库或生产库改名伪装成测试库。

## Task 全员可见迁移与发布验证

在仍包含旧 Task 成员和审批策略字段的只读副本上先执行：

```bash
npm run pm:task-access-preflight
```

报告必须人工核对零 Owner Task、重复有效成员、旧角色数量和转换数量、Work Segment 参与人回填数量、孤立 Task 关联 Segment、活跃 `GROUP_LEADER`、活跃全局管理员账号数、具备 default tenant 非空飞书 openId 的全局管理员账号数、待处理 Milestone/Revision/Termination Review 及旧通知/outbox。已有 Task 时任一管理员计数为零、`ready=false` 或非零退出均不得部署；零 Owner、孤立 Person 或损坏关联必须人工修复，不能自动猜测负责人。

完整 migration 链回归还必须验证所有管理员门禁都排在不可逆 Task migration 之前；零全局管理员或零有效飞书 openId 时，受控 `npm run db:deploy` 失败后旧审批字段、`RevisionApprovalMode`、旧成员 enum 和成员数据必须保持原样，不能出现半升级数据库。双连接回归要让管理员失效事务先持有 DML 锁，再启动原子门禁迁移，验证迁移等待后观察到失效状态并在主迁移前失败；永久门禁安装后撤销角色、清空 openId、删除管理员账号三类写入都必须被拒绝，两个连接并发移除不同管理员只能有一个提交，空库无管理员时首个 Task 也必须在提交时被拒绝。主迁移撤销旧 `GROUP_LEADER` 后仍可添加角色约束；兼容清理 migration 必须只移除第一代触发器和函数并保留第二代门禁。另需用真实 `prisma migrate deploy` history 模拟已应用后续 migration 的旧环境，验证补跑低编号门禁和最终清理。

在随机隔离 PostgreSQL 中完成 migration 演练后，执行以下迁移后断言：

- 每个 Task 至少一名有效 Owner，允许多 Owner；
- 每个 Task/Person 最多一条有效成员，且角色只为 Owner/Participant；
- 每条未删除 Task 关联 Segment 的 Person 都是有效成员；
- 活跃项目系统角色只剩两类全局管理员，所有 `GROUP_LEADER` 均有 `revokedAt`；
- 旧 Task 审批策略、成员归一化、Segment 回填和角色撤销都有 `source=MIGRATION` 审计；
- migration 本身没有创建 InAppNotification 或 NotificationOutbox。

仅在验证尚未包含单一审批门禁迁移的历史“全局管理员审批收件人切换”版本时，保持 `NOTIFICATION_DELIVERY_DISABLED=true` 和通知 worker 停止，先 dry-run 再 APPLY 待审批修复：

```bash
npm run pm:repair-task-approval-notifications

NOTIFICATION_DELIVERY_DISABLED=true \
npm run pm:repair-task-approval-notifications -- --apply
```

该历史版本需验证已发送消息保留、旧可重试审批 outbox 被明确冻结、每个当前待审批对象只生成一组按账号去重的全局管理员站内通知和 approval outbox、二次运行零重复，并确认没有真实飞书请求。包含 `20260805120000_single_task_pending_approval` 的当前版本不再执行这一步补发。

部署单一 Task 审批门禁时不再为当前待审批对象补发通知。进入维护窗口后停止应用写入和通知 worker，保持 `NOTIFICATION_DELIVERY_DISABLED=true`，在隔离 PostgreSQL 先运行 `tests/single-task-approval-migration.spec.ts`，再执行 `npm run db:deploy`。迁移后必须确认未撤出的 `PENDING` Milestone Review 与 `PENDING_APPROVAL` Revision 总数均为零、Current Plan 和 Task 锁版本未变化、对应 outbox/recipient 已冻结且未读站内审批通知已读；任一断言失败不得恢复服务。随后运行生命周期定向测试、工作台 Desktop 定向测试、`npm run check`、完整 `npm run test:e2e` 和 `npm run build`。

`tests/project-access-status-removal-migration.spec.ts` 从状态删除之前的完整 migration 链构造 ACTIVE/DISABLED 账号，验证管理员门禁先移除状态依赖、历史 DISABLED 账号逐一获得 `source=MIGRATION` 恢复审计、ACTIVE 账号无该审计、通知/outbox 数量不变、列与枚举删除且 append-only 审计触发器仍有效。`tests/fuzzy-search.spec.ts` 与 S2 option 安全测试覆盖标准化、拼音/顺序评分、AND 语义、50/501 边界、游标绑定和 resolver 不泄露。`tests/entity-picker.spec.ts` 通过仅在 runner-owned `_test` 数据库和通知禁发环境开放的 `/progress/entity-picker-fixtures`，确定性验证旧响应、分页和 resolver 竞态、失败重试、50 项上限、键盘独立投入及 disabled FormData 语义。

## 部署冒烟测试

### Docker

```bash
docker compose up -d --build
docker compose logs -f app
docker compose logs -f cron
```

检查：

- app 监听端口可访问。
- cron 独立运行。
- PostgreSQL 和上传目录挂载到持久化 volume。
- `SUDO_PASSWORD` 不进入容器环境。
- `/uploads/...` 仍通过鉴权 route 访问。

### systemd

```bash
sudo systemctl status pnx-management-server
sudo systemctl status pnx-management-cron
```

检查：

- server service 启动前执行数据库部署命令。
- cron service 只启动一个实例。
- reinstall/uninstall 脚本不会删除数据库和上传附件。
- 重启服务后 `/`、`/feedback`、`/progress`、`/progress/kanban`、`/progress/tasks`、`/progress/resources` 和 `/progress/notifications` 可访问；旧 `/progress/task/:id` 与 `/admin/roles` 返回 404。

## Subagent 执行提示词

### 测试执行 subagent

```text
请按根 AGENTS.md 和 docs/TESTING.md 验证本次任务。先确认给定的变更范围、验收标准、风险等级、基线及已有验证证据，再选择适用门槛；不要把定向测试说成全量回归。只记录与所选验证有关的 commit、Node/npm 版本、脱敏数据库目标、Web 端口和登录态路径。测试一律走官方受控入口；不要并发争用端口、数据库或 fixture，不联系真实飞书收件人。不要修改代码或修复无关失败。每个场景输出 PASS/FAIL/SKIP；失败记录复现步骤、实际/期望结果及已有证据路径，无法运行则说明命令、原因和剩余风险。不要输出 cookie、token、.env 密钥或完整敏感信息。
```

### 代码审查 subagent

```text
请对给定的本次差异和直接依赖做只读审查，先确认任务/验收标准、风险等级、差异基线和验证证据，区分本次改动与已有未提交工作。按实际影响检查正确性、权限/数据暴露、状态流转与并发、事务与审计、迁移兼容、Feishu/outbox/机器人路由/禁发/allowlist、上传安全、测试可靠性、统一界面极端状态及无关改动。仅发现具体跨模块风险时扩大范围，不例行全仓审计；纯风格偏好不作为问题。不要修改代码。findings 按严重程度排序，包含路径、行号、风险、证据和修复建议；复审只检查修复差异及受影响结论。没有新增可执行问题时明确说明，并列出剩余风险或验证限制；无关发现单独报告，不扩大修复范围。
```

## 测试报告格式

```text
环境：
- commit:
- Node:
- npm:
- 数据库:
- Web 地址:
- 登录态:

命令结果：
- prisma generate:
- db deploy:
- tsc:
- eslint:
- build:
- git diff --check:

Playwright 结果：
- 路由巡检:
- 采购:
- 项目管理 P4/P6 UI:
- 反馈:
- 管理员:
- 实时同步:

失败项：
1. 严重程度：
   场景：
   复现步骤：
   期望：
   实际：
   证据：
   建议：

结论：
- 是否可发布:
- 必须修复:
- 可后续处理:
```

## 统一投入记录回归

- `tests/project-management-segment-permissions-ui.spec.ts` 在六类常规时间线验证保存、普通用户重放拒绝、软删除确认/取消、逐条历史、超管无需参会或任务成员身份代改，以及统一拖选新增、创建人/所属人员/任务关联和创建审计，普通非成员拖选不得打开创建表单。覆盖 Desktop `1440x1000`、`393x851` 和共享历史展示 `360px`，长内容尾部修改可展开全文；会议表单预览和弹窗内非当前记录保持只读。
- `project-management-segments.spec.ts` 补充超管代改独立/任务投入、撤权与停用拒绝、异常任务成员关联的 UI/服务端一致性、毫秒级时间差异、历史分页及审计失败整体回滚。

- `tests/project-management-segments.spec.ts` 覆盖 CRUD、过去/未来及重叠、旧入参拒绝、允许/拒绝授权、Task 关联和成员约束、权威 stale DTO、并发更新唯一成功、删除幂等及审计；操作不得新增 outbox 或站内通知。
- `tests/project-management-ui-resource-planner.spec.ts` 在 Desktop `1440x1000` 覆盖新表单及单条操作；共享画布继续覆盖空/长/密集内容、分块加载、未保存提示、任务节点交互、只读和无页面横向溢出。
- `tests/unified-work-segments-migration.spec.ts` 在受控 runner 的本机 `_test` 临时库验证完整迁移、可见集合/原 ID、归档来源和变更完整、只读保护、旧提醒取消、无关消息不变及 Prisma 结构一致。
- 必须运行 `npm run check`、`npm run test:e2e`、`npm run build`；`npm run db:deploy` 的迁移验证必须显式指向隔离测试库。测试保持禁发开关和官方飞书出站 guard，不访问正常开发/生产数据库或真实收件人。

- `tests/project-management-creation-drag-ui.spec.ts` 在 `1440x1000`、`393x851` 和 `360x851` 验证投入草稿跨行移动：默认一小时窄草稿可从中间跨行移动且起止时间不变；松手前预览的实际纵向位置跟随指针、人员仍保持原值；非法人员行和取消拖动恢复原值并清理高亮；有效落点更新表单与最终入库人员；边缘调整不产生跨行预览。继续运行既有 `project-management-ui-routes-responsive.spec.ts` 检查键盘跨行和快速创建流程。

Agent 接收提示与 Markdown 回归：`npm run test:node` 验证卡片内容、模型推理字段不透传、慢身份校验不误触熔断及两条后台转发上限；`npm run test:e2e -- tests/agent-isolation.spec.ts` 在官方隔离数据库中验证旧版回复保留迁移、慢模型完成前创建卡片、重启后使用同一消息 ID 更新 Markdown、重复回调、目标签名与事务回滚、禁发/收件限制/停用、创建缺失 ID 和更新失败不补发、失败答复原位替换、撤权和配置 epoch。自动化使用模拟模型/投递或禁发路径，不联系真实飞书或模型 API。完成门禁仍为 `npm run check`、完整 `npm run test:e2e` 和部署构建；飞书客户端实际排版需在 dev 手动发送消息验收。

Agent 通信隔离回归：`tests/agent-communication.node.ts` 随官方 Node 入口覆盖非法输入/个人拒绝不触发全局熔断、基础设施故障仍熔断、内部 HTTP 错误分类和脱敏、查询与回复独立限流、明确发送前拥塞的有界退避/取消，以及普通错误和不确定结果禁止重试。`tests/agent-isolation.spec.ts` 在隔离库和真实 loopback HTTP 中覆盖回复槽位拥塞时模型仍能完成、接收与最终回复重排后仅一次创建及同目标更新，以及重排后的撤权、epoch、次数和年龄限制。飞书传输全部 mock；已有真实发送/更新超时的 `UNCERTAIN` 回归继续保留。

## 重装车组、采购看板与收款催办

定向入口：`npm run test:e2e -- tests/heavy-team-migration.spec.ts tests/procurement-dashboard-spend.spec.ts tests/procurement-budget-pool-dashboard.spec.ts`。迁移用例在官方 runner 的随机隔离 PostgreSQL 部署旧链、写入两组订单与重叠授权，再执行两次 `npm run db:deploy` 和 schema drift 校验；覆盖历史保留、权限合并、预算名称冲突和无通知写入。UI 在 1440×1000、393×851、360px 检查隐藏看板、双统计口径的精确金额与占比、新车组选项、页面异常与溢出。完成门禁为 `npm run check` 和完整 `npm run test:e2e`。

运行 `npm run test:e2e -- tests/procurement-split-workflow.spec.ts tests/procurement-dashboard-spend.spec.ts tests/procurement-summary-pagination.spec.ts tests/heavy-team-migration.spec.ts`，使用官方隔离数据库验证关闭报销必选项、两种统计口径、导出过滤、事务审计与通知，以及迁移重复部署与 schema drift。收款催办覆盖自然月边界、按北京时间每日提醒、并发去重及完成后停发。不得使用开发或生产数据库运行。
