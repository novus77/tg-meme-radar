# Meme 雷达 V2.1 隔离接口

[SPACE](../../docs/superpowers/plans/2026-12-18-meme-radar-v2.1.SPACE.md) · [验收记录](evidence/v2.1/README.md)

沿用下方 V2 前缀和 JSON 编码。涉及本地综合版变动以末节为准。默认工作台通过 Telegram 绑定。演示账号、旧申请和运营流程保留用于回归。正式配置不启用演示登录。

| 相对路径 | 请求与响应 |
|---|---|
| GET /config | demo、botUrl、features。只返回公开入口和功能开关 |
| POST /auth/code/exchange | JSON {target:"web" 或 "extension",code:"01234567",deviceName}。单端码 300 秒有效，发新码作废同端旧码。Web 返回 HttpOnly Cookie 与 device，扩展仅接受已登记 Origin，返回 token 与 expiresAt。不可重放 |
| GET /me、GET /sources | 增加 quota {plan,used,limit,remaining}、accessVersion。来源带 version、validUntil、state、pauseReason、nextAction。可筛选 q、visibility、status |
| GET /devices | items 增加 deviceName、expiresAt。DELETE /devices/{id} 仅本人 |
| POST /group-intents | {mode:"invite" 或 "reuse"} 返回 intentId、botUrl、state、reason、expiresAt、nextAction。GET 或 DELETE /group-intents/{id} 查询或取消，限本人 |
| POST /sources/{id}/verify | 验证个人资格，无法确认时可能进入 pending_challenge。不会自动开启。选择器确认添加包含显式开启操作 |
| PUT /sources/{id}/monitor | {enabled,version}。从该来源最近一次读取获取版本。修改后返回当前 quota、version、accessVersion。公共订阅独立计算 |
| POST /membership/redeem | {code}。正式配置拒绝演示码。默认免费 3、进阶 10、专业 20，试点旧 VIP 按专业版读取，见 quota_plans |
| GET、PATCH /preferences | {version,prefs}。站点开关 alerts.gmgn、alerts.debot、alerts.dex、alerts.okx 独立于总开关 alertsEnabled。版本冲突需重新读取。 |

工作台与插件使用同一份偏好。docking.gmgn 和 docking.debot 各包含 mode（follow / fixed）、side（left / right / auto）、width（compact / match）、gap（4 / 8 / 12）及 background（panel / token / native）。旧版顶层 side 和 background 用于兼容既有偏好。DEX Screener 和 OKX 指定页面仅使用固定位置。共享设置为 position（tl / tc / tr / bl / bc / br）、size（compact / standard / large）、types（normal / person / joint 的非空子集）、newest（top / bottom）、max（1 至 5）、seconds（0 手动关闭或 1 至 60）、safe、merge、sound。模拟面板链及模拟原生通知不写入偏好。

行情视图按 chain 和 ca 提供可选 name、icon 及 symbol。只显示成功加载的 DexScreener CDN 头像。cap 表示上游提供的美元市值，缺失为 null，禁止用单价或 FDV 代填。updated 是行情缓存时间，区别于提及时间。非演示缓存超过 60 秒显示 stale。

写请求携带 X-Radar v2。创建选群请求、兑换和监控开关支持 Idempotency-Key，相同账号、操作、键、请求体返回最初回执，改参数返回 409。回执不能替代当前权限，重试后重读 /sources。错误字段为 error、code、requestId。限流返回 429 和 Retry-After，名额已满返回 409 QUOTA_FULL 与 quota。设备码、会话、验证挑战均不得写入客户端日志。

Telegram 由 webhook 或轮询二选一接收 message、edited_message、my_chat_member、callback_query。私聊 /start 创建或找回账号，chat_shared 仅选群，无法查询时用本人群内 /verify 完成挑战。新群许可写入 bot_permits，撤销用 revoked_at。设备绑定、挑选群聊、会员兑换相互独立。

## Telegram 收信状态

| 接口 | 字段和访问范围 |
|---|---|
| GET /me | 保留 bot 作为服务开关，新增 reception 对象供工作台和扩展使用 |
| GET /admin/overview、GET /admin/reception | 管理员概览包含 reception，独立接口直接返回该对象。沿用管理员会话和角色检查 |
| POST /alerts/pull | reception 仅为状态字符串，供扩展图标使用。交易网页不接收收信诊断信息 |
| 本机独立联调 /health 和 /control | 新增 reception。active 仅表示轮询任务存活，不能据此判断收信是否畅通 |

轮询接收器在进程内维护最近一次完成整批处理的时间。reception 包含 state，轮询运行时还提供 lastSuccess、failures、failedSince 和 reason。两个时间均为毫秒时间戳，暂无记录用 null。失败原因限定为 credentials、conflict、rate_limit、unavailable，正常时为 null。禁止将原始异常、地址、消息正文和 Token 放入状态对象。

- connecting 等待首次成功。空批次也可进入 online。
- 已有成功记录时，35 秒内单次网络失败保留 online 或原有 recovered，后台可查失败计数。静默重试成功不触发或延长恢复提醒。首次连接失败或限流立即显示 retrying。连续两次失败或已有失败且距上次成功达到 35 秒为 interrupted。没有失败但 35 秒未完成检查为 delayed。尚无成功记录时从开始轮询算起。
- recovered 从异常后的首次成功起保留 10 秒，随后为 online。401、409 触发 stopped，需管理员排查后重启接收器。
- paused、demo、webhook、unknown 分别表示暂停、演示、Webhook 未提供轮询心跳、状态未知。service 与 unavailable 仅由客户端显示，分别表示无法访问雷达服务及雷达服务返回 5xx。

# V2 isolation contract
Bun ESM JavaScript. All new code in packages/v2. Isolated local SQLite (bun:sqlite) with FK and transactions. Epoch ms, string ids. No V1 changes. Port 4260. API root /api/v2. Handler modules export async functions taking ctx = {db,req,url,path,method,body,user,session,config,now} (path WITHOUT prefix e.g. /me, body parsed plain object, user/session rows or null). Return JSON object, Response, or undefined if not handled. Throw imported fail(status,message) from ./lib.js (it throws). db.query(sql).get/all/run positional ?. import {id,fail,audit,bump,hash} from "./lib.js", id() random UUID, audit(db,actorId,action,target), bump(db,userId) raises users.version, bump(db) all users. hash(str) SHA256 hex. Parent owns schema.sql, db.js exports openDb(file=":memory:") initialized empty, seed(db) fixtures. Use transactions for mutations. config.demo true only for explicit isolated demo, config.origin, config.extensionOrigin string. demo identities id u1 陆遥 (vip), u2 陈安 (basic), u3 许夏 (vip), ops 管理员. source ids s1..s5. demo code DEMO-2026. Admin is separate account. Static files parent serves /, /admin, /assets/<file>. No raw HTML user input. 
## Client
All JSON, fetch same origin cookie; POST/PUT/PATCH/DELETE set Content-Type application/json and X-Radar: v2, errors {error:string}. GET /config -> {demo:boolean}. POST /auth/demo {userId} -> {token} + cookie; GET /auth/telegram/start; POST /auth/logout. GET /me -> {id,name,role:'user'|'admin',vip:boolean,expiresAt:number,accessVersion:string,bot:boolean,market:boolean}. GET /devices -> {items:[{id,kind,lastSeen,current}]}; DELETE /devices/:id. POST /membership/redeem {code}. GET /sources -> {items:[{id,name,visibility:'private'|'public',verified,subscribed,enabled,allowed,reason}]}; PUT /sources/:id/monitor or /subscription {enabled:boolean}; POST /sources/:id/verify {}. GET /source-requests -> {items:[{id,name,status,bindCode?}]}, POST /source-requests {name} -> {id,bindCode}. demo only POST /demo/leave {sourceId}, POST /demo/signal {sourceId,chain,ca} with chain solana|bsc|ethereum and valid CA. GET /boards?window=15&chain=all&source=all -> {asOf,accessVersion,stats:{mentions,people,tokens,sources},items:[{chain,ca,symbol,cap:number|null,heat,mentions,people,groups,firstAt,lastAt,growth:number|null,previous:number,watched:boolean}],events:[event]}. growth ratio. event={id,chain,ca,symbol,cap,sourceId,sourceName,visibility,actor,actorId:string|null,at:number,watched:boolean}. /signals same. GET /tokens/:chain/:ca same query -> {market:{symbol,cap,chain,ca},discussion:board}. GET /search?q=... same shape as boards. GET /watchlists -> {items:[{kind:'token'|'private_member',id,name}]}; PUT or DELETE /watchlists/:kind/:id (token id=chain:ca) {}. GET /preferences -> {version,prefs:{window:15,chain:'all',theme:'light',alerts:{gmgn:true,debot:true,dex:false},background:'panel'|'token'|'native',side:'left'|'right'|'auto',max:3,seconds:8,threshold:2}} PATCH /preferences {version,prefs:partial}. POST /alerts/pull {session:null|string,cursor:null|string,accessVersion?:string} -> V1.6.2 shape {prefs,reset,session,cursor,events,hasMore,accessVersion,deliveryId} compatible with web-cards.js, POST /alerts/ack {deliveryId}. Bearer token extension only. 
## Admin
GET /admin/overview -> {users:[{id,name,disabled,vip,expiresAt}],sources:[{id,name,visibility,on,granted,chatId}],requests:[{id,name,status,userId}],codes:[{id,mask,status,days}],services:{bot,market},audit:[{at,actor,action,target}],counts:{mentions,users,vip,sources},series:number[12]}. POST /admin/requests/:id/decision {approve:boolean,reason}, /admin/sources/:id/publication {enabled}, /admin/grants/:id/revoke {reason} (id=sourceId), /admin/code-batches {plan,days,count,purpose} -> {codes:string[]}, /admin/codes/:id/void {}, /admin/users/:id/status {disabled}, /admin/users/:id/entitlements {plan,mode,days,version,reason}, /admin/services/:id/state {enabled} (bot|market). 

## V2.1.1 群聊续验和异常提醒

Telegram 整体收信状态与账号的单群监控状态独立。即使 `reception.state` 为 `online`，也要检查群聊监控。工作台和插件不把群名、成员、失败详情发送到交易页面。

| 接口 | 返回内容 |
|---|---|
| `GET /me`、`POST /alerts/pull` | `monitoring.paused` 为当前账号异常暂停的私人群监控数，主动关闭不计入。连续两次暂时性失败才计入 `monitoring.retrying`，这些群在原验证有效期内继续计入监控额度 |
| `GET /sources` | 本人可见的群返回 `pauseReason`、`validUntil`、`nextAction`。首次暂时性失败后即可查看 `retry`，字段为 `stage`、`cause`、`attempts`、`nextAt`。没有待重试任务时为 null，时间采用毫秒时间戳 |
| `GET /admin/overview`、`GET /admin/reception?monitors=1` | 管理员可查看 `monitoring.active`、`retrying` 和 `paused`。以账号和私人群的监控关系计数，重试中属于有效监控的子集。原有收信接口不带查询参数时保持原结构 |
| `POST /alerts/pull` | `quotes` 可包含按 `eventId` 和 `revision` 关联的迟到行情。只更新待展示或仍可见的同版本卡片，不单独生成投递或确认。仅追踪最近 30 秒内至多 100 条未补全记录，读取时重新检查可见范围 |

普通群成员模式下，成员证明有效期为 5 分钟。进入最后 90 秒后按到期顺序复查，单批最多 12 项。同一批可共享机器人身份和同群机器人成员状态，用户身份逐人查询。一次调度完成前不启动重叠任务。

- 超时、网络错误、限流或上游服务异常按 15、30、60 秒退避。遇到限流遵守更长的 retry_after，实际执行按调度轮次取整。重试不延长证明，不推进访问版本。续验成功清除提醒。
- 明确离群、身份不符合要求、无法证明成员资格或证明过期时，停止对应访问。到期后返回的结果不能恢复旧权限。重验成功仍需用户明确开启，暂停期间消息不回填。
- 异常暂停原因包括 `MEMBER_REQUIRED`、`SOURCE_UNAVAILABLE` 和 `QUOTA_FULL`。工作台 `/#monitor` 清空搜索和筛选并将异常群排在前面。侧栏和插件角标区分重试和中断。机器人“我的群聊”页面显示状态，不主动群发。
- 审计记录 `renew.<stage>.<cause>`、`renew.recovered` 等动作。阶段区分机器人身份、机器人在群状态和本人在群状态。禁止记录 Telegram 原始响应、Token 和消息正文。

### 交易面板外观

GMGN 和 Debot 优先使用交易页明确标记的深浅主题，其次参考页面声明的配色方案和不透明背景，无法判断时保留浏览器默认值。页面脚本只传递可选的 `scheme` 枚举值 `dark` 或 `light`，不传页面样式、正文或交易数据。切换主题只更新当前卡片的颜色，不重新拉取、投递或改变吸附位置。背景跟随面板链或代币链仍由用户偏好决定。

## 本地综合版增量契约

[综合 SPACE](../../docs/superpowers/plans/2026-12-26-meme-radar-integrated.SPACE.md) · [验收记录](../../docs/综合验收/验收记录.md)。本节覆盖旧版中的会员、订单及管理接口。时间均为毫秒。以下路径相对 /api/v2。写操作使用 JSON 和 X-Radar 标记。客户端为同次提交保留一个 Idempotency-Key，创建订单必须提供，最多 128 字符。跨角色访问返回 403。会话失效返回 401。

### 工作台、群权限及插件

- GET /me 保留 vip 作为有付费权益的兼容标记。区分三档用 quota.plan 和 planName。expiresAt 是当期截止时间。next 为 null 或 {plan, until}。三档分别为 free、plus、vip，默认同时监控 3、10、20 个私人群。旧 VIP 未写入 plan_terms 时按 vip 读取。旧库已有额度不覆盖。
- GET /sources 以账号为单位投影。公开源要求有效且未撤销的采集许可、已上架、匿名分发规则 anonymous-v1、别名一致、许可已开始且未到期。演示模式只为缺失授权记录的旧种子保留展示兼容。订阅与私人群名额分开。GET /source-requests 返回本人申请状态及处理说明，绑定超时返回 expired。
- PATCH /preferences 的 alerts.okx 默认为 false。OKX 仅接受 web3.okx.com 上 /token/x-layer、/dex-swap 及其 zh-hans 前缀，可带尾斜杠、查询和片段。仅固定提醒，不推断当前连接的链。GMGN 和 Debot 的原生定位仍使用各自 docking。DEX Screener 继续使用固定位置。不将未确认名称映射到域名。
- GET /pairs/{chain}/{pool} 限本人登录与三链合法交易池。返回 {chain,ca}，歧义或查找失败时 ca 为空。缓存命中 5 分钟，空结果 15 秒，最多 500 项。未开启市场解析且未注入样本返回 503。异步请求完成后复核会话。

### 价格、订单与权益

- GET /membership 返回 {plans,active,orders,history,networks,cycle}，networks 固定为 bsc 和 solana，cycle 固定为 `{months:1,zone:"UTC"}`。plans 包含 plan、name、limit、monthly、currency、offers。免费版 3 群，monthly 为 "0"，currency 为空。进阶版 10 群，月价 9.9 USDT。专业版 20 群，月价 19.9 USDT。价格取 plans.js。旧 monthly 配置无效。active 为 {plan,from,until,next}。history 为本人最近 20 条权益变动。
- GET /orders 只返回本人最近 30 条。POST /orders 只接受 {plan,channel,network}，plan 为 plus 或 vip，channel 必须为 transfer，network 必须显式选择 bsc 或 solana。缺网络、其它渠道或自定金额等字段返回 422。账号与 Idempotency-Key 唯一，重放读取订单当前状态，不从通用缓存返回旧收款响应。重复键换链或换档、旧策略重试和下一期冲突返回 409。跨档追加排到当期结束。
- 只有 SQLite 内存库、checkout.sandbox 为 true 才能提供模拟报价。会员新订单按 1 个自然月计费。可省略 checkout.cycle，显式配置时只允许 `{months: 1, zone: "UTC"}`。首次从发放时刻计算，续费从有效期末尾顺延。按 UTC 保留时分秒，目标月缺少该日则截至当月最后一天。下次从截短后的日期顺延。旧权益、人工调整和兑换码保留原天数语义。旧 displayCurrency 如显式指定必须为 USDT，否则不报价。无有效报价返回 503。
- checkout.offers[plan].transfer[network] 按档位和网络独立设置 version、merchant、network、asset、unit 为 USDT、amount 和 1 至 36 位整数 decimals。network 应匹配索引。不能附带 days 或 cycle。amount 为 1 至 78 位正十进制整数字符串，兼容正安全整数输入，须精确匹配该档月价换算后的最小单位。asset 必须是独立的资产标识，不能只填 USDT。可选 expiresAt 为毫秒时间戳，订单截至报价到期与创建后 15 分钟二者较早的时刻。没有默认选链、默认合约、精度或真实地址。usdt-networks-v2 区分新快照与历史记录。旧记录 historical 为 true，按原渠道和单位只读。display、receivedDisplay 以小数显示，新订单 amount、received 为最小单位的整数字符串，未收款时 received 为空。新测试库 orders、payments、refund_state 的金额均用 TEXT，汇总用 BigInt 再转字符串。已有持久库不改列、不启用演练收款，真实写入前需独立迁移和核对。
- checkout.js 仅有内部沙箱转账适配。transferPayment 通过注入的 providers.transfer.receipt(network,tx) 核对网络、交易、商户、收款归属、资产标识、单位、精度、金额、成功及最终性。BSC 从 logs 读取唯一未移除的 Transfer。Solana 从 instructions 读取指定序号的归一化 SPL Transfer 或 TransferChecked，核对 program、destination、mint、精度和金额。此处的序号必须由受信适配器统一生成，回执为本地样本，没有直连节点。每单只使用 isolated 前缀标识。缺少最终性时保留游标。可选 refundId 触发只读 refundStatus(network,tx,index,refundId) 模拟查询，必须返回原交易、日志、订单、网络、资产、精度、单位及匹配的退款编号、金额与状态。pending 冻结发放，failed 可恢复，succeeded 进入冲正判定。没有发起转账或退款的接口。
- orders.js 按网络隔离事件及凭证，交易标识与日志或指令序号去重，Solana 签名保留大小写。未最终确认返回 confirming，保留待付，不占用最终入账凭证。未认证请求拒绝。已识别订单的金额、归属等异常记 review。受信沙箱来源的未知订单、无法唯一归属的回执按证据摘要进入 payment_reviews，不会发放权益。无可核验来源的输入拒绝。pending 超时按 expired 读取。成功先写 paid，发放成功再写 active。active 表示已记权益，实际可用时间以 active 期段和 next 为准。当前期可安全撤销的全额退款写 refunded，有后续变化写 refund_review，其余异常落审查记录。这里不向付款方实际转账。
- 履约失败保留入账。权益事务内同时写用户期限、plan_terms、entitlements、配额和访问版本。不能让用户从回跳页面直接改为已付。暂不对外开放支付回调。默认无可支付入口。

### 本地接入与复验接口

- 结算准备只读入口为 GET /admin/orders 和 GET /admin/overview 的 business。readiness.live 恒为 false，currency 固定为 USDT，cycle 为 UTC 逐月，offers 按两条网络各列两档 transfer，共四项。不可用的原因包括 currency、cycle、disabled、missing、invalid、expired、asset、price。已确认金额、成功退款的 display 和收退汇总的 paidDisplay、refundedDisplay 使用订单精度。异常回执的 display 为空，保留原始整数及原始单位。
- signature.js 保留早期离线签名样本的独立验证。旧官网及 Telegram 支付事件不能建单、对账或开通会员。机器人绑定、信号及兑换码权限不变。
- createSettlement(ctx,network,readPage) 仅允许 bsc 或 solana，游标、失败重试和补发分别按网络隔离，只在单进程内存演练使用。注入的只读 readPage(cursor,50) 返回 {items,next}，每条包含 channel、reference、transaction、index 和可选 refundId。tick 运行一次，start(intervalMs) 立即启动，stop() 结束并等待在途任务。服务启动不自动注册。失败保留游标、指数退避。receipt_sources 区分账单复查与单笔转账复查。单次最多恢复 50 个到期的 paid 订单。未最终确认的转账保留游标重读，无法匹配的已核验记录只登记异常。
- payment_reviews 只保留证据摘要和原因，不落回调原文。refund_state 记录 pending、failed、succeeded 或 review。部分退款、顺序异常和有后续权益的退款不自动扣回。支持处理受信回执，无出款接口。
- POST /admin/reviews/{id}/vote 限 full、billing。输入 decision 为 hold 或 investigate，reason 最多 160 字且必填。open → first → held、investigate 或 conflict。两人意见不一致或异常终态需另行调查，拒绝同一人复投。只记录意见，不改余额、权益和收款状态。账单汇总按渠道、网络、单位、精度拆分，金额为最小单位。
- metrics.delivery 限 full 和 operations，含当前进程近 120 秒有效流数量、30 秒窗待确认批次和已确认事件版本数。一个批次可以含多个版本，不能用它们相除推算送达率。metrics.lookups 按链统计本进程最近一小时内最新 256 次真实执行的行情调用，排除未配置和命中缓存。含失败耗时，无供应商分项。进程退出即清空。
- xlayer 仅表示主网 196。V2 的订阅偏好、信号、看板、详情、复制和卡片可用。带明确 X Layer 标签的 CA 提及不构成链上已部署证明。裸地址在注入 evmRpc(chainId,method,params) 时同时核对 1、56、196 的 eth_chainId 和 eth_getCode，再检查唯一命中地址的 totalSupply、decimals。未注入时保持旧双网判链。调用方负责受控网络、超时、认证和限流。
- config.xLayerMarket([{chainIndex:"196",tokenContractAddress:ca}]) 需返回 code 为字符串 0、只有一条同址同链 data 记录的结果。time 为 13 位毫秒字符串，不能来自未来或早于 60 秒，marketCap 和 price 分别解析。行情缺失保持未知，主网数据不会回退给旧三链行情接口。无默认请求配置。X Layer 详情仅跳转当前 V2 服务的 /#token/xlayer/{ca}，无第三方交易跳转。
- OKX 仍默认关闭、固定位置。verify-local.mjs 在标准输入读取 site、anchor、receiver、panel3 或 panel4 对应的离线输入。待确认站点无自动注册或联网请求。匿名几何复算不能改变运行中的原生识别逻辑。被类型偏好排除的提醒不会保留在补弹队列。

### 管理会话与操作

独立管理会话使用 X-Radar-Admin 标记。full 为全量，billing 为账号权益、订单和授权码，review 为群聊、公共源及账号安全，operations 为服务诊断和开关，audit 为审计只读。角色变化后重放管理回执仍需鉴权。

| 资源 | 行为 |
|---|---|
| GET /admin/overview | 根据角色裁剪用户、来源、许可、请求、码、运营指标、财务及审计。共同返回服务、收信和监控摘要。启用、符合条件和实际投递是不同指标 |
| POST /admin/users/{id}/preview | 输入 mode、plan、days、version。返回 current、result、limit、devices、paused、version。非 full 的财务只看到受影响群数量和脱敏占位，不缓存预览 |
| POST /admin/users/{id}/entitlements | 同预览并要求当前版本和 reason。extend 顺延，reset 重设，revoke 撤销并传 days 为 0。付费期为 1 至 3650 天。旧版本冲突返回 409 |
| POST /admin/code-batches | 必传 plan、days、count、purpose。仅 plus 或 vip。数量 1 至 100，创建后 90 天内可兑换。只在首次响应返回明文。重放不返回明文。未使用未过期支持作废。旧码缺档次元数据时按 vip 处理 |
| POST /admin/requests/{id}/decision | 仅待审记录可处理。approve 为布尔值，拒绝必须有 reason。通过前复查群许可、撤销时间及机器人状态 |
| GET /admin/orders | 最近 200 单、200 条收款记录及 100 条权益流水。POST /admin/orders/{id}/retry 只重试已经有确认凭据的履约，不创建支付凭据 |
| GET /admin/audit | q 最多 120 字符，查询主体、动作、目标、请求和理由。before 是排他递减整数游标，每次最多 50 条 |

新增表和索引由 commerce.sql 随 openDb 在事务内幂等创建。升级与回退只使用 migrate.js 的新路径副本。回退副本暂停机器人、撤回设备会话和个人监控，不撤回外部支付，也不允许旧版按单一 VIP 字段接管新档位。

### 双链监听接口（本地内存回放）

[SPACE 计划](../../docs/superpowers/plans/2026-12-26-meme-radar-collections.SPACE.md) · [实际验收与截图](../../docs/链上监听验收/验收记录.md)

- 在 packages/v2 执行 `bun --no-env-file collection-replay.mjs`。仅使用内存 SQLite 和合成 RPC 响应。终端输出两条订单的网络、档次、金额、状态、群额度和 UTC 起止时间，退出时关闭。未读取真实账号，未签名或转账。
- 开发入口为 `createCollectionMonitor({db,config},{bsc,solana,fromBlock,fromSlot})`。config.checkout 取自 replayCheckout()。仅内存回放允许 sandbox 与 replay 同时开启。两个起点分别是包含边界的区块号与槽号，必须显式提供。bsc 与 solana 为受信测试函数，输入 method 和 params，返回 JSON-RPC result。localRpc 只支持 http://127.0.0.1 加显式端口的只读回放，不允许凭据、重定向或交易方法。
- `await job.tick()` 返回 bsc、solana 各自的 processed、fulfilled、deferred、retry 和可选 error，重叠时返回 busy。processed 是经账本入口处理的转账数，包含重复凭证与金额异常，不能当作到账金额或新增会员数。start(intervalMs) 从当前轮开始轮询，失败时退避，上限为 32 倍间隔且不超过一天。stop() 等待在途任务。生产 server、pilot 和浏览器均不会启动监听。
- quote 的 receiver 延用隔离标识。collection_watch 的 order_id、network、destination 在隔离库内建立一单一目标映射。模拟标识仅用于构造原始响应。attempt 为调度顺序，checkpoint 为核验进度，problem 仅存受限分类。BSC 按高度与哈希保存，Solana 按槽号与签名保存。每轮每链最多入队 50 个新目标、读取 1 个目标、处理 50 条记录并尝试补发 50 单。仅内存数据库含此表，无正式迁移。
- 付款 deadline 为不含终点的毫秒时间戳。原始链证据在 observedAt 提供秒级起点转成的毫秒时间。缺失、未来、跨截止秒以及金额和身份不匹配均无法自动开通。有效 paid 是经核实的链上时间，payments.at 是本机记录时间，applied 为权益实际发放时间。旧版隔离手工回执未携带区块时间时保留原演练语义。
- 财务和完整管理员 GET /admin/orders 原 checks 列表在回放库增加 blocked（仍待重试目标数）、error（identity、evidence、unavailable 或 null）。失败次数属于最近网络任务，blocked 可能含更早未恢复的其它订单。未返回节点地址、签名、哈希、目标账户或断点。用户 GET /membership 与 /orders 仍仅返回本人可见数据。未增加公开付款或确认接口。

<a id="fixed-demo"></a>

## 固定地址演练

此节仅适用于 `server.js --demo --fixed` 及 `fixedCheckout()` 内存演练。先前的每单一个目标仅用于旧回归。固定模式要求 demo、sandbox、fixed 均为真，replay 为假，库无文件路径。两条链默认关闭。加 --example 时预置 BSC 待核样本。仅固定演示提供第二个财务账号 fin。只接受 `DEMO-BSC-A`、`DEMO-BSC-B`、`DEMO-SOLANA-A`、`DEMO-SOLANA-B`，不接受外部地址。网页不会自动启动监听或索要任何私钥。

所有 HTTP 路径均带 `/api/v2` 前缀，沿用现有会话、来源和写操作校验。

| 方法与路径 | 输入和权限 | 返回与约束 |
|---|---|---|
| GET /membership、GET /orders | 本人 | 本模式的会员响应增加 fixed，只提供已启用的 networks 和报价。订单的 fixed 标志用于回看，不在列表公开地址 |
| POST /orders | 本人，Idempotency-Key，plan、channel=transfer、network | 冻结权益人、链、报价、资产、有效窗口和 walletId。重放同一请求返回原单，不随改址变化 |
| GET /orders/{id}/instructions | 本人 web | beneficiary、plan、network、assetLabel、display、deadline、now、status、address、submitted、located、pendingReview。已提交线索、已有独立佐证、过期或完成均隐藏代号 |
| POST /orders/{id}/lookup | 本人 web，tx 可空 | 非空仅存交易标识摘要。located 只表示可定位候选，pendingReview 表示独立凭据已关联待审订单，discrepancy 表示已定位的少付、多付、迟付或跨截止秒。仅提交哈希不会生成凭证、复核任务或权益 |
| GET /admin/orders | full 或 billing | 订单最多 200 条，已付待开通优先。fixed.wallets 以 version 表示配置修订，以 addressVersion 表示当前代号版本。billing 只见尾部。fixed.deposits 返回至多 200 笔流水、截断交易标识与序号、凭据编号和复核阶段。checks 取固定目标断点 |
| POST /admin/fixed/wallets | full，登录不超过 5 分钟，network、address、enabled、version、confirmed=true | 只影响新订单。改回已替换的目标、修订号过旧返回 409。暂停可恢复，原目标保持补查 |
| POST /admin/fixed/confirm | full 或 billing，evidenceId 和 expectedStage | ready 表示提交初核，first 表示第二人复核。过期阶段、同人复投、凭据或权限变更时不入账。成功返回 first 或 matched，后者再尝试发放 |

- `fixed.sql` 定义地址版本、开关、独立入账、证据、一次性挑战、查询摘要、双人复核及归属。监听器在内存中建立 fixed_watch、fixed_transfer_accounts。重复事件校验来源摘要、目标、金额、付款人和时间，异常回滚整页并保留断点。旧内存快照若缺少来源摘要，需要重新核验，不可直接视为相同事件。
- `createCollectionMonitor` 在固定模式按目标读取，processed 仅计新增流水。终局入账先于订单匹配。每笔分别使用网络、交易标识、事件序号作为唯一键。fixed_matches 对订单和流水均唯一。未证明归属的记录不写 payments。
- `payerChallenge`、`provePayment`、`recordWithdrawal` 只供内部模拟。挑战有效 120 秒，限定来源站点、账号、订单、价格、资产、收款目标、付款人和具体事件。`provePayment(ctx,key,signature)` 仅接受原始签名，不接受调用方传入的验证函数。测试使用一次性密钥签署原文，交易所详情仍为注入式演练。未提供真实钱包交互，验签不代表收款。浏览器无签发证据、标记已付、退款或转账入口。
- `fixed-replay.mjs` 演练双链同额订单，`fixed-e2e.mjs` 使用内存会话和隔离 Chromium。见[固定地址初验](../../docs/固定地址收款验收/验收记录.md)与[只读接入复验](../../docs/双链只读接入验收/验收记录.md)。

<a id="watch-readonly"></a>
## 公开资产查询与专用观察库

三条路径互相独立。此处的固定地址演示仅接受代号。另行启动的[收款地址核验](#receiver-admin)可由本人填写公开地址。观察任务不导入业务库。只读查询通过不改变 `readiness.live=false`。

| 路径 | 输入 | 可见结果 |
|---|---|---|
| `watch-rpc.js --probe` | 内置主网与资产标识，无用户参数 | `scope=public-asset-only`、采样时刻 at、每个入口的 network、provider、identity、asset、history、stage、可选 height、slot、problem |
| `server.js --demo --fixed --public-check` | 显式启动参数 | 一次快照，经 GET /admin/orders 的 fixed.probe 或 GET /admin/overview 的 business.fixed.probe 提供。仅 full 和 billing 可见，未探测时字段缺省 |
| `watch.js --once <独立库路径>` 或 `--follow` | 从标准输入读取 JSON 数组。每条链最多一个目标，不从命令行或环境变量获取钱包地址 | 一次扫描或持续扫描。每轮仅打印时间、链、计数及重试状态，不返回钱包、交易、签名或节点原文 |

观察配置上限 2048 个字符。每个对象只含以下四个字段。

| 字段 | BSC | Solana |
|---|---|---|
| network | bsc | solana |
| provider | official 或 publicnode | official 或 legacy |
| address | 公开收款地址。混合大小写需通过校验，排除低位保留范围、候选合约和有代码地址 | 持有人公钥。验证曲线点，派生并读取已初始化的 USDT 关联代币账户。不可填 mint 或代币账户代替持有人 |
| start | 起始块高，非负安全整数 | 起始槽位，非负安全整数 |

- `--once` 每链读取一页，不能代表所有历史均已读完。任一链失败时返回非零。`--follow` 立即执行，自上轮完成起等待 30 秒。每链独立串行，连续失败指数退避至最多 32 倍。SIGINT 或 SIGTERM 等待当前任务退出并关闭文件。地址校验只判定观测条件，无控制权结论。
- 公开 RPC 仅允许写在代码内的 HTTPS 地址与查询方法。单次请求上限 10 秒，响应不超过 4 MiB。重定向、版本不符、请求 ID 错误、异常结构均不算通过。单次探测不能证明完整历史、服务等级或实际入账。限流、方法不可用、参数不受支持、超时、证据矛盾和其他失败分别标注。
- 独立 SQLite 新文件权限 0600，应用标识 MRWD，版本 1001。watch_targets 固定链、观察目标、持有人、起点与断点。watch_entries 以链、交易和事件序号唯一，金额为最小单位整数字符串。watch_issues 记录不能解释的交易。整页与断点同一事务落盘。重复内容不再记入，旧写者、冲突与回退拒绝提交。不得把该库作为 RADAR_V2_DB 使用。
- 业务演练使用独立内存库。挑战签名采用 UTF-8 原文，BSC 为 personal_sign，要求 65 字节、低 S、v 为 27 或 28。Solana 为 Base58 编码的 Ed25519 消息签名。限定已观察的实际付款钱包。有效期 120 秒且只消费一次。正式商户地址控制权核验属于另一条流程。
- `fixed.deposits[].state=verifying` 表示单独的钱包证据等待系统核对，禁止人工投票。多张重叠同价单已有同源多笔转账时，单方先签名不触发发放。已知证据冲突经 fixed_holds 暂停该链新单、归属、复核与补发，后续掉线不能解除。证据重新核实后才恢复。此保护只适用于已观察的凭据，不对未来尚未出现的转账作判断。
- 观察库没有写入业务库的 API。无线上交易广播、退款、签名采集或收款钱包管理入口。

<a id="receiver-admin"></a>
## 本机收款地址配置与控制权

独立本地模式 `--demo --receivers`，仅 `http://127.0.0.1:<端口>`。前端入口 `/admin#receivers`。不能和固定收款演示或实际业务库共用，未启用时无对应页面与数据。GET /config 在此模式返回 receivers=true。所有接口使用 /api/v2 前缀，仅 full 管理员。独立管理员 Cookie，不覆盖常规 admin 会话。首次查询分配单独的 HttpOnly、SameSite=Strict 浏览器标识，仅限 /api/v2/admin/receivers，过期时间为 365 天，与管理员及当前 origin 一起确定本机配置范围。此模式保留演示登录，不能用作生产鉴权。

| 方法 | 内容 | 约束 |
|---|---|---|
| GET /admin/receivers | live=false，items 含 bsc、solana 的 network、version、address、provider、checked、status、target、verified | GET 只读本机状态，不访问钱包或 RPC |
| POST /admin/receivers/save | network、version、address | 每链一个公开钱包，服务端校验编码，更换地址清空检查和所有权结果，版本递增 |
| POST /admin/receivers/clear | network、version | 仅清除当前链，保留递增的版本，暂停中的旧请求无法覆盖 |
| POST /admin/receivers/check | network、version、provider | 只访问所选主网入口，结果 ok、invalid 或 offline。校验通过才返回 target，Solana 为已核对的关联账户。失败后仍保留独立的签名时间 |
| POST /admin/receivers/challenge | network、version | 生成带来源、用途、地址、网络、版本、签发和截止时间的 UTF-8 原文，返回 nonce、message、expires。未发起签名 |
| POST /admin/receivers/verify | network、version、nonce、signature | 只接受服务器已签发且当前会话未消费的原文。BSC 为 EIP-191 消息签名，Solana 为 Ed25519 的 Base58 或带 base64: 标记的 64 字节编码。成功后原挑战作废，仅保存 verified 时间 |

所有 POST 需同源、X-Radar=v2、X-Radar-Admin=1、五分钟内的管理登录及匹配版本，不采用通用幂等响应缓存。401 会话失效，403 权限、来源或登录时间问题，409 配置已变、检查进行中或挑战失效，422 格式、节点或签名不符。异步核验完成时重查登录、权限、地址版本。挑战两分钟后、重新签发、更换地址或重启后失效。验证时间证明曾完成签名，不代表当前接收状态。

独立库版本 1002，新文件权限 0600，按设备与管理员分区存储公开地址和快照，未加密。原文、签名和钱包密钥不落盘。运营日志只记操作、网络和版本。普通用户、财务、审核、一般工作台、订单和会员履约均没有读取或导入路径。钱包授权仅由本人在浏览器操作。
