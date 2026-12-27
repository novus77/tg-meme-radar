# Meme 雷达 V1.0 统一工作台 · SPACE 开发计划

> 2026-12-16 · 本地 Web 端 · 按用户已确认的第二稿交互开发。执行方式为 subagent-driven-development，分工、验收和回归结果在本文和同目录验收记录中追踪。

**本轮状态**　T1 至 T6 已完成。本机工作台已切换，68 个包内测试、根检查和独立浏览器回归通过。[查看验收记录及双主题截图](2026-12-16-workbench-verification.md)。真实多群触发及端到端延时仍待实际新消息核验。

**目标**　在一个工作台内完成收信、看榜、追踪和管理。切换视图保留筛选和阅读位置，在设置里接入机器人并管理偏好。

**架构**　保留 3765 接收进程与 3766 行情进程。由 3766 提供单页工作台、同源管理接口和只读聚合快照。接收端仍然独占长轮询和消息库写入，沿用旧接收器的只读镜像。复用现有排名、关注、首见及主池校验。前端采用浏览器 ES 模块、原生控件语义和自绘菜单，CSS 共享浅深色语义变量。

**技术栈**　Bun、TypeScript、SQLite、Zod、原生 HTML/CSS/JS。用包内 Bun 测试和隔离浏览器走查验收。

**设计依据**　[产品方案](../../../Meme雷达-V1.0-产品设计方案.md)、[三榜规格](../../Meme雷达-V1.0-三榜与真实首页开发规格.md)、[行情校验](../../行情校验与Debot联动.md)、[重点追踪](2026-12-15-focus-tracking.md)。第二稿为本次交互基准，源目录 `交互原型-第二稿源码`，同级 `双主题设计稿` 下两套各 20 张图。正式页移除示例、重置演示和模拟接收功能。

## 1. 范围和产品约束

- 首页固定主榜优先。桌面左侧热度榜，右侧上下排列热度飙升和首次发现。窄屏主榜先读，次榜顺序不变。界面不提供三榜并排或首页布局设置。
- 五个视图共用导航、搜索、外观和抽屉。全部群聊只含正在监控的群，单次筛选不能改变接收范围。首页和实时信号独立保留临时选群、链和列表状态。
- 链按全部链、Solana、BSC、以太坊排列。统一代码 `all / solana / bsc / ethereum`。首页及提醒规则仅 5、15、60 分钟。首页初始 15 分钟，实时列表近 60 分钟，默认逐条、最新在前。读取已有提醒规则，新用户沿用服务端默认。
- 第一屏呈现有效提及、去重参与账号、活跃代币和首次发现。以服务端同步水位为截止，窗口左开右闭。首次发现是该群范围历史首条有效提及落在本期，与发行时间无关。60 秒内同一群同一账号重复提及同一 CA 只计一次。播报、匿名、待验证不计入主榜。
- 保留 40/30/15/15 账号、群、提及、增长的评分比例。上期覆盖不完整不计算增长，未读到的数据用横线或说明。仅展示数字行情，沿用主池、流动性、双源冲突、过期和首笔报价逻辑。本期不扩展 K 线、持有人、发行、内盘和买卖分析。
- 个人关注和提醒按机器人隔离，保存至原有 SQLite。显示偏好保存在浏览器，群聊备注和分组按机器人与群 ID 区分，只改本机显示。禁止把 Token、原文、Telegram 发送者 ID 写入页面存储、日志或截图。不得发送 Telegram 消息、重启现有接收进程、替换用户日常扩展。
- 旧 `/radar`、`/focus`、侧栏带参链接、`/feed`、`/radar/snapshot`、`/focus/*` 和 `/sidepanel/*` 继续可用。保留接收服务最小管理页作为故障时的入口。服务仅监听回环，管理写请求校验 Host、Origin、JSON、动作及当前机器人。

## 2. 风险和复核重点

|场景|可观察结果|负责项|
|---|---|---|
|同一 0x 在两条链都存在或其中一链无法判定|不按前缀推断，不重复计数，不拼错外链，不沿用另一条链的旧价|T1、T2|
|同一人多群多币，重复消息、编辑、播报混合|聚合人数独立去重，列表能查原始来源，主榜和关注人数各有明确口径|T2、T3|
|暂停刷新、展开菜单、编辑时收到新数据|阅读位置和未保存输入保留，恢复后读最新快照，切换机器人清空旧上下文|T2、T5|
|监控群临时停用、群范围缩小、无权限或断线|不静默放宽范围，不伪造收信成功，保留重试入口|T3、T4、T5|
|系统深色、窄屏、旧链接进入、恶意昵称|主题记忆，控件和抽屉可操作，文字转义，旧链接落到正确视图|T2 至 T6|

## 3. 联调契约

所有下面文件路径相对于 `packages/telegram`。JS 按 ES 模块引入，不依赖全局变量。源码和测试均不得读写用户的 .radar 作为测试数据。现有产品源码在本机工作区中尚未纳入 origin/dev，按文件分区编辑并独立留存基线，不能清理或整库提交其他人的工作。

### 3.1 服务端

- `GET /desk/snapshot?window=15&chain=all&group=-1&group=-2` 接受现有 options，显式空范围用 `scope=none`。按选中视图请求。实时信号传 60，首页传当前窗口，其他视图传全部群。旧版指定群代币链接使用独立范围，不能因停用群而退回全部群。客户端对 0x 只使用返回的链，服务端从已校验报价筛链。
- 返回 `{bot, phase, error, lastSync, account, groups, board, events, quotes, focus}`。bot 为 number 或 null，account 为原 /state.bot 或 null，lastSync 为毫秒，其他业务时间均为 Unix 秒。groups 为 /state.groups 加可选 today、unique（上海今日有效提及、去重 CA），无数据时不能冒充今日零。board 沿用 radar/snapshot 的 boards、tokens、coverage、summary、groupIds、groupNames、asOf、window 等，summary.accounts 是本期确认币跨 CA 去重账号数。断开时 board 和 focus 可为 null，数组为空。
- `events` 按最新优先，为传入窗口、链、监控群的全部 CA 提及事件，不含消息原文。每条 `{ca,chain,at,groupId,source,effective,confirmed,first,personKey?,name?,watched?}`，source 为 member/bot/unknown。first 仅首条有效事件为真，personKey 仅本机 UUID。quotes 以 CA 为键。focus 为 `focusApi.get("snapshot", ...)` 的原结构或 null。用 `GET /focus/people?q=&page=0`、`/focus/person?key=&page=0`、`/focus/activity?page=0`、`/focus/token?ca=&group=` 补查历史，POST watch/unwatch/rule 复用现有校验。关注数据不可用时独立降级。
- `POST /desk/action` 仅允许 connect(token)、disconnect(bot)、check(bot,id)、toggle(bot,id,enabled) 四种 type。同源入口固定转给本机接收器，错误显示原有可读信息。`检查连接` 重读当前接收状态和最后同步，不发测试消息。连接调用成功后等待真实 phase 更新。
- 时间覆盖、机器人、群列表变动时作废过期请求。后端读失败显示中断，禁止保留可误认成最新数据的成功标识。主界面单次轮询间隔约 2 秒，不叠加写请求。

### 3.2 前端共用边界

- `desk/ui.js` 提供按名导出的 `$, $$, clean, icon, act, btn, label, status, check, block, segmented, tabs, options, empty, distinct, clock, since, range, accountIcon, chainLogo, colors, pages, choices, sources, opt, themeControl, metrics, findBox, textInput, field, footer, coin, short, usd, changeText`。同第二稿函数参数。`coin(ca,slim=false,count=1)` 用真实报价或短地址，直接传 CA。历史提醒与当前链冲突时仅使用提醒自身的标识与地址。`choices` 键为 period/chain/mode/order，`sources` 按原型六项，索引 0 至 5。凡插入 HTML 的外部文本均需 clean，act、btn、empty、block 的正文接受已转义 HTML。opt/label 自动转义选项。
- 每个功能模块按名导出工厂 `createBoards(ctx)`、`createFocus(ctx)`、`createAdmin(ctx)`，均返回 `{render(),action(a,id,b),change(key,value),input(el)}`，可省略未用方法。render 返回 HTML。data-id 字符串，change 接收自绘下拉值字符串。各自未知动作忽略，由主控统一分发。路由 `ctx.route` 为 home/stream/focus/groups/settings，`ctx.tab` 数字，`ctx.data` 即快照。
- `ctx.home={period,chain,groups}` 和 `ctx.stream={mode,order,source,chain,groups}` 可直接修改，groups 为 null 或 number[]。`ctx.prefs={period,chain,mode,order,source}`。`ctx.groups()` 返回全部群数组，每项继承原字段及 `name,category,active`。`ctx.groupName(id)` 返回未转义显示名。`ctx.savePrefs(patch)` 持久化并更新相应视图，调用方再刷新。`ctx.setTheme(value)` 即时应用。`ctx.navigate(route,tab=0)`、`ctx.render()`、`await ctx.refresh()` 分别用于导航、本地重绘、重新拉取。
- `ctx.get(path)`、`ctx.post(path,body)` 为异步 JSON 接口，错误抛出 Error 由主控 toast，写入的 bot 由调用方传入。`ctx.openSheet(title,html,key,action='',text='')`、`ctx.modal(title,html,kind='',cls='')`、`ctx.closeSheet()`、`ctx.closePop()`、`ctx.toast(text)` 按原型渲染。`ctx.layer` 为当前抽屉 key。主控接管 nav、closeSheet、closePop、copy、appearance、pause、picker、apply、pickCat、saveOrder。通用 data-a 约定 token 的 id 为 CA，profile/editPerson 为 personKey，editGroup 为群 ID，focusTab/settings 为数字页签。原型 DOM id 和 class 尽量保留。


## 4. 实施顺序

T1 到 T4 按固定边界拆分，T5 负责公共接口和集成。先跑能失败的局部用例，记录差异，再实现并在包目录复验。验收记录按 T 编号回填，未验证的外部行为单独标记。

### T1 · 以太坊链识别及行情

文件 `market.ts`、`rpc.ts`、`reference.ts`、`ticker.ts`、`ranking.ts`、`stats.ts`、`baseline.ts`、`sidepanel.ts` 及 `ethereum.test.ts`。输入为归一化 CA、公开 RPC 和行情结果，输出为 Quote.chain 和对应查询参数。
- [x] 先覆盖 ETH 单链、BSC 单链、同址两链、RPC 失败、低流动性、网络混价、参数拒绝及旧榜单兼容。执行 `bun test ethereum.test.ts radar.test.ts sidepanel.test.ts`。
- [x] 识别 EVM 的实际网络及基础代币，沿用流动性与双源校验，避免把未确认地址自动归入 BSC。既有 Solana 和 BSC 新币路径不能回退。未判定 EVM 统一 chain=evm，只有全部链展示。
- [x] 三榜筛选按结果链，旧侧栏只展示其支持的链。核对价格缓存、主池与首笔比较不能跨链复用。外网不可用时覆盖本地输入和失败分支，公开链实测另列。

### T2 · 榜单、实时信号及详情

文件 `desk/boards.js`，必要时同目录拆分 `token.js`、`stream.js`，导出 createBoards。
- [x] 对照图 01/02/03/07/08/16/17/18 先列出无数据、时间边界、筛选及排序预期。沿用第二稿首页结构，默认主榜 9 条、右侧各 4 条。支持全部榜单展开、返回、按列排序、热度构成和口径解释、无数据引导。筛选变化调用 refresh。
- [x] 实时信号全部/成员/机器人/重点/首次/待验证，可按代币合并、逐条、时间正倒序、加载更多、快捷设默认。使用 events 全量窗口，禁止以旧接口的最近 30 条代替。菜单 key 为 streamChain、streamOrder。人员按钮传真实 personKey。
- [x] 详情抽屉展示真实链、完整 CA 复制、价格/市值/5 分钟变动、来源拆分、关注人员和外部站点。报价缺失、过期、分歧与未验证明确区分。关闭返回原位置。复核选群后数据口径和深链接。`bun build desk/boards.js --target browser --external ./ui.js --outdir /tmp/radar-boards`。

### T3 · 重点追踪及规则

文件 `desk/tracking.js`，导出 createFocus。保留原服务端的身份、监控范围与生效时间。
- [x] 对照图 04/09/13/19，验证分页、个人与共同提醒、取消关注和服务不可用。四个 tab 对应关注人员、人员动态、共同提及、面板提醒。保留搜索、等级、分组和侧栏快捷入口。
- [x] 对接人员详情、添加、编辑、取消、备注、范围、等级、提醒。人员历史和候选按接口翻页。共同提及按不同人员去重。设置 tab=1 的提醒规则内容由 createFocus 返回的 `rules()` 输出，含完整 .settingsGrid，阈值 2 至 10，保存后刷新。主控调用 `ctx.rules()`。处理 ruleNum 等菜单。仅本机面板提醒。EVM 需有当前链证据，提醒 JSON 保留触发时的链。历史无链记录禁止关联当前网络报价。
- [x] `bun test focus.test.ts`，构建 tracking.js，检查错误时不显示保存成功、未选择范围不放宽、无数据和角色区分。

### T4 · 群聊管理与系统设置

文件 `desk/admin.js`，导出 createAdmin。另返回 `groups()` 供主控的 ctx.groups 转发。ctx.groupName 从此数组读取。
- [x] 对照图 05/06/10/11/12/14/15/20。接入、检查、断开需使用真实返回。接入新群说明真实邀请步骤、刷新发现和检查权限，不能制造群聊或模拟权限。按状态筛选群，允许修改本地备注、管理分组、搜索、检查角色和监控开关。停用或退出群不再纳入范围。
- [x] 设置 tab=0/1/2/3 对应机器人连接、提醒规则（调用 ctx.rules）、看板偏好、数据与隐私。保存默认链、首页时间、信号模式、来源和排序，主题立即生效。恢复默认只作用于外观和偏好。不得在 localStorage 留下机器人凭据。
- [x] 构建 admin.js，复核角色 left/kicked、仅本机更名、机器人切换、权限失败、Token 不回显、断开二次确认和分组刷新持久化。

### T5 · 服务、公共组件与导航

文件 `feed.ts`、`focus-api.ts`、`desk-api.ts`、`desk/index.html`、`desk/app.js`、`desk/ui.js`、`desk/style.css`、`desk.test.ts`、`check.ts`、启动入口及根构建脚本。
- [x] 先用隔离 SQLite 验证真实消息投影、跨币人数、群范围与显式空选、时间、首见、匿名身份和管理请求边界。`bun test desk.test.ts`。
- [x] 完成 3.1 与 3.2。保留 3765 旧版兼容路径。端口、数据目录和上游支持隔离验证，默认值不变。保持本机约束，外部头像限定已支持来源，页面不执行外部脚本。
- [x] 统一导航、跨视图搜索、主题、分段控件、抽屉、键盘和弹窗。上方暂停只冻结当前阅读，恢复后追上。接收中断、未接入、无监控、暂无数据、无行情、覆盖不足均可辨认。刷新不清空表单。
- [x] 联调模块事件，用户操作写后重新取数。旧侧栏深链按 chain、token 和 window 打开详情。双击启动器直达统一入口，已有接收进程时不得二次轮询。

### T6 · 验收、回滚和交付

- [x] 从 `packages/telegram` 与 `packages/sidepanel` 分别执行 `bun test`，根目录 `bun run check`。无 packages/client 和 opencode HttpApi 生成流程，未修改公共 SDK。当前仓库无 .opencode/skills，使用包内已有测试方式。
- [x] 用独立临时目录、测试端口、合成接收记录和隔离浏览器验证真实服务及 UI，不操作用户真实监控。核对 1560、1020、390 宽度和两种主题，包括弹层、键盘、偏好重载、数据更新、断连和空状态。
- [x] 子代理报告、整体验收和人工复核汇总到同目录的 [验收记录](2026-12-16-workbench-verification.md)。列明本机接口、模拟边界、未确认的外部实测。回退保留原接收、行情与关注库，前端可回到旧版独立页面，原 3770 仍作离线参照。仅切换独立前端/行情服务，禁止终止持有会话的接收进程。

