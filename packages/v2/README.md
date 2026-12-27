# Meme 雷达 V2.1 · 个人接入与隔离验证

[开发验收](evidence/v2.1/README.md) · [接口契约](CONTRACT.md) · [插件构建](extension/README.md)

本节优先，下方 V2.0 内容供回归参考。以下命令在 packages/v2 执行。开发演示可用 `bun --no-env-file server.js --demo`，默认 4260，支持 RADAR_V2_PORT。仅操作内存样例账号，不能收取真实私聊。端口已有服务时改用独立端口，演示插件仅指向 4260。

- 执行 `bun --no-env-file test`，单独运行 `bun --no-env-file load.mjs 60 50`。设置 PLAYWRIGHT_CORE 和 TEST_CHROME 后执行 `bun e2e.mjs`、`bun desk-e2e.mjs`、`bun panel-e2e.mjs`。端到端测试使用临时配置。
- 在相同测试环境运行 `bun --no-env-file panel-e2e.mjs --reception`，可选用 RECEPTION_EVIDENCE 指定截图目录。独立 Chrome、内存库及本机模拟 Telegram 轮询覆盖持续 60 秒异常、自动恢复、雷达接口 503、接收器停止和图标清除。[连接状态验收记录](../../docs/讨论弹窗/V21实测/2026-12-19连接状态/README.md)
- 试点走 server.js。pilot.js 仅保留旧版单操作者回归，不可与新接收器共用 Bot。新进程使用独立 RADAR_V2_DB、RADAR_V2_ORIGIN、RADAR_V2_BOT_URL、RADAR_V2_EXTENSION 与随机独立 RADAR_V2_CODE_SECRET。Telegram 由平台配置 TELEGRAM_BOT_TOKEN。Webhook 使用 TELEGRAM_WEBHOOK_SECRET，轮询改用 RADAR_V21_POLL=1 且不设 Webhook 密钥，启动时校验测试 Bot、隐私模式与远端 Webhook 状态。仅在单进程运行。不得在命令行或日志记录密钥。
- 新群通过 bot_permits 记录已获许可的测试群、许可人、时间和证据引用，撤销时写 revoked_at。每位使用者独立验证在群，证明最长 5 分钟，查询失败暂停。只核验不会占用名额。免费 3 群，进阶 10 群，专业 20 群。
- 启动前设置 RADAR_V21_MENU、RADAR_V21_CODES、RADAR_V21_GROUPS、RADAR_V21_QUOTA、RADAR_V21_EXTENSION 任一为 0，可暂停相应入口。QUOTA 关闭时停止个人访问与收信，避免无限额放行。
- 在停止写入的隔离库上执行 `bun migrate.js upgrade old.db candidate.db`。仅创建全新副本，保留源库。故障停机后可用 `bun migrate.js rollback candidate.db suspended.db` 生成停用副本，保留收信位置，关闭 Bot 服务和监控、撤销会话与设备码。保留 V2.1 权限逻辑，在隔离环境核验后再恢复。不要用缺省开监控的旧逻辑读取副本。

### 本机管理后台填写收款地址

在 packages/v2 执行 `RADAR_V2_PORT=4319 bun --no-env-file server.js --demo --receivers`，用安装钱包的浏览器打开[收款地址](http://127.0.0.1:4319/admin#receivers)。选择“以管理员 ops 登录”。此模式和 `--fixed`、`--example` 分开使用，其他启动模式不展示此页。限可信个人电脑上的本地隔离使用。

- 每条链分别保存一个公开地址。BSC 为 0x 地址，Solana 为钱包持有人公钥。数据在项目根目录 `.radar/receiver-admin.sqlite`，按本机浏览器、站点地址和管理员范围区分配置。清理 Cookie 或换浏览器后不会自动恢复。同一个地址可重新填写并自行验签。清理站点数据前如需移除已保存地址，请先在页面移除。
- 点击“只读核验”才查询所选公开节点。Solana 的 USDT 关联代币账户需已存在且状态正常。失败后可换节点再查。该动作不会创建账户、扫描历史、写订单或开启收款。
- “验证控制权”展示有效期两分钟的挑战。可用兼容的 EVM、Solana 浏览器钱包，或复制原文由本人签署并粘贴消息签名。请确认来源、网络、地址、用途，拒绝转账、授权额度和密钥输入。超过五分钟需重新登录管理员才能更改配置或重新核验。
- [验收与截图](../../docs/收款地址配置验收/验收记录.md) · [接口契约](CONTRACT.md#receiver-admin)

### 固定地址与只读核验

在本目录按用途单独执行。默认演示不自动查询公开节点，不读取商户配置。

- `bun --no-env-file fixed-replay.mjs` 在内存中回放同额订单。合成转账与临时密钥签名只用于验证归属与会员开通。
- `bun --no-env-file watch-rpc.js --probe` 联网读取公开资产，输出各入口的网络、资产、历史方法结果。任一链没有可用入口时返回非零。不会查询商户收款地址。
- `bun --no-env-file server.js --demo --fixed --public-check` 先做一次上述查询，再打开本机演示服务。通过后台的「订单与权益」查看只读快照。去掉 `--public-check` 可完全离线演示。切勿将演示登录开放到公网。
- 单独的 `watch.js` 仅在明确提供获准的公开观察目标时使用。它会向所选节点提交相应的公开地址或代币账户。观察文件含链上明细，请存放在项目与共享目录外。该进程不能写入会员库。

[当期 SPACE](../../docs/superpowers/plans/2026-12-26-meme-radar-watch.SPACE.md) · [命令与字段](CONTRACT.md#watch-readonly) · [验收及截图](../../docs/双链只读接入验收/验收记录.md)

---

# Meme 雷达 V2.0 · 隔离开发与验收记录

2026-12-17 ｜ [SPACE](../../docs/superpowers/plans/2026-12-17-meme-radar-v2.SPACE.md) ｜ [接口约定](CONTRACT.md) ｜ [扩展说明](extension/README.md)

当前交付为本机、单进程、合成数据版本。正式 V1.6.2、日常 Chrome、真实 Telegram 及历史数据不参与。演示模式开放本机测试身份选择，禁止将 4260 暴露到公网或装载任何真实群数据。

## 体验

在本目录运行 `bun run demo`，打开 [工作台](http://127.0.0.1:4260/) 和 [后台](http://127.0.0.1:4260/admin)。模拟消息每 15 秒产生一次，账号、监控、授权码、模拟行情和时间均为测试数据。停止后内存数据清空。重复体验可重启。扩展在独立测试配置加载 [解压目录](extension/dist/unpacked)，本地测试包 [ZIP](extension/dist/radar-v2.zip) 新增 identity 权限，站点范围沿用 V1.6.2。

1. 以陆遥进入信号源管理，在链上研究所点击生成群接入码。复制后退出，改用陈安，在我的群聊输入接入码。仅从验证成功时开始看到该群新信号。许夏在演示数据中不在此群，使用同一码会被拒绝。接入码有效 15 分钟，可供多个成员验证，重新生成后旧码失效。
2. 陈安可在会员中心兑换 DEMO-2026，再主动订阅公共源。私群会员校验独立。公共别名下仅显示匿名成员。重新启用或恢复会员不会回填停用期内容。
3. 申请新群，模拟群主授权，在管理后台用 ops 审核，再回工作台验证本人。群主可在私人群下另签 30 天匿名许可，管理后台复核并上架后开放给已订阅会员。仅演示后台另有模拟授权入口。30 天为开发默认值。
4. 打开同账号侧栏，在工作台设备管理中撤销该设备。验证侧栏和网页提醒清空。以上流程无需私人 Bot Token。真实 OIDC 和 getChatMember 在隔离演示中均禁用。

## 实现与边界

- auth、ingest 分别处理独立会话、OIDC、扩展一次性票据和 Telegram Webhook、成员变化、群主绑定、消息编辑。后台按 full、review、billing、operations、audit 限制操作。对外没有创建管理员或任意赋予私人群成员身份的入口。
- access、projection 在时间与身份范围内去重再算榜。复用 V1 热度规则，EVM 未确认链的消息不计入。公共成员仅在源内去重。详情支持独立查询，行情模块在试点模式可显式启用，演示报价为合成数据。未覆盖 V1 全部行情字段。
- alerts 在本进程维护设备游标和回执。重连 30 秒内重查权限。换会话或版本变化建立新基线。进程重启会丢失待确认队列。没有跨实例投递、分页和全量历史迁移。管理请求支持 Idempotency-Key，一次性码明文不保存，重试仅返回已签发状态。
- 非演示入口需要独立 RADAR_V2_DB、RADAR_V2_ORIGIN、RADAR_V2_EXTENSION。Telegram 另需专用测试 Bot、Webhook 密钥和 OIDC 客户端配置。真实部署前需完成域名、回调、管理员初始配置、数据库迁移、限流退避、审计细化、保留与删除策略、故障恢复和授权文案审核。不能复用正式机器人并行收信。

## 验收范围

Bun 1.3.10、Chrome for Testing 153.0.8010.12，执行人为本次并行开发组与主线。测试结果仅覆盖表中输入。浏览器使用独立临时配置，测试交易页面为本机拦截的空白页面。

| SPACE | 输入及预期 | 本次实测与证据 |
|---|---|---|
| E01–04 | 同群重复接入、身份、设备撤销、退群与机器人权限变化 | 本地用例通过，含两次申请复用同群、旧码拒绝、非成员拒绝和失效重置。[单元与接口](evidence/unit.log) · [工作台](evidence/desk.log)。真实群未测 |
| E05–08 | 公共许可、双路径、隔离、兑换 | 三账号模拟去重与撤权、过期、幂等重试通过。[接口测试](server.test.js)。未验证多进程竞争与大规模隐私差分 |
| E09–10 | 同地址跨链、编辑、偏好冲突、换号 | [本机用例通过](evidence/unit.log)。真实行情未测 |
| E11–13 | 短断线、确认、撤销与吸附 | [侧栏收到 BSC 金豆并确认一次](evidence/panel.log)，撤权后预期 401，框架清除。仅备用位。[布局回归](evidence/sidepanel.log) 22 项通过。双站各 30 分钟、原生弹窗、十标签未测 |
| E14–15 | 管理员操作、角色边界与影响范围 | 审核员切换机器人被拒绝、公开授权失效保留私群等本地测试通过。尚缺细分角色界面与完整拒绝审计 |
| E16 | 合成 100 群、200 设备、10 条每秒 | [10 秒进程内短测](evidence/load.json)，100 条均入库，400 次读榜，2000 次拉取。串行调用真实处理器，不含网络、Telegram、浏览器与数据库持久化开销。持续负载、突发、恢复演练未验收 |

V2 包测试 29 项通过，旧版 [Telegram 回归](evidence/telegram.log) 25 项通过，根目录 [构建检查](evidence/check.log) 通过。ZIP SHA-256 为 `04104ee0d86f19aea62fc5bc31481563bd087ef2034382b5179867dc04f7e1f9`。

## 复验

在 packages/v2 运行 `bun test` 和 `bun load.mjs 10 10`。可用 `bun load.mjs 1800 10` 和 `bun load.mjs 60 50` 做更长的处理器回放。设置 PLAYWRIGHT_CORE 和 TEST_CHROME 后执行 `bun e2e.mjs`。预留 4260 后执行 `bun panel-e2e.mjs`。根目录执行 `bun run check`。扩展打包在 extension 目录执行 `bun run package`。隔离版回退只需停止该服务并移除测试配置内的 V2 扩展。

### 裸 CA 与行情联调

- 真实隔离入口 `live21.mjs` 开启行情。独立服务设置 `RADAR_V2_MARKET=1` 生效，离线演示不联网。只向节点和行情商查询公开 CA，不附群名、成员、消息或 Bot 凭据。
- 无链名的 0x 地址并查 BSC 和 Ethereum，核验链 ID、合约代码和代币接口。仅在另一条链明确无代码时自动归链。未确认时约 3 秒、18 秒后再试，仍不明确则不计入榜单。同一行写明 BSC 或 ETH 可指定链。Solana 地址按原大小写处理。
- 补全异步进行，延迟结果写入前复查消息版本和监控资格。行情按链和 CA 合并请求，60 秒过期，失败后 15 秒内不重复请求，浏览列表或详情时可再次刷新。重启会丢弃内存中的待处理任务，不回溯此前未记录的群消息。
- 在本目录配置 PLAYWRIGHT_CORE、TEST_CHROME、TEST_BSC 和 TEST_SOL（后两项为有行情的公开 CA），运行 `bun --no-env-file panel-e2e.mjs --market`。使用独立内存库、临时 Chrome 和真实行情，回放两条 Telegram 更新，验证双端实时列表与详情，不连接 Telegram。

### V2.1 行情分歧展示

工作台和插件的热度榜、实时信号、代币详情使用同一份报价。主交易池通过链、合约及流动性校验后，优先显示 DexScreener 的市值。无有效池时沿用原有的发行平台数据补全规则。市值只对同池数据做比较。两份有效数据的较大值超过较小值的 1.2 倍时，保留主源值，标注「数据存在分歧」，详情区分价格、市值或两项。缺失市值时显示「市值未知」，不以 FDV 替代。新报价更新时同步替换标记。未标记不代表一定有第二来源。

此策略仅用于 V2 展示。其他调用默认维持严格校验。首次打开旧库会给 quotes 增加可空的 dispute 列。真实行情回放同时检查实时列表及详情提示。

### 三链弹窗回归

在本目录配置 PLAYWRIGHT_CORE 和 TEST_CHROME 后单独执行 `bun --no-env-file panel-e2e.mjs --docking`。临时 Chrome 加载实际扩展，站点内容和原生通知用本地样例，信号从内存库经订阅投递。覆盖两站三链、跟随面板切色、保留代币链标识、左侧间距、空间不足时右侧避让、通知消失后回到备用位和手动关闭。真实网站、Telegram 实群投递需另验。
