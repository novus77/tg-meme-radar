# Meme 雷达 V1.3.0 候选版 · Ethereum 发行数据验收

2026-12-16 上海时间。按 [SPACE](2026-12-16-ethereum-launch.SPACE.md) 并行开发。时间增强可进入灰度评审。实时拍卖进度未过样本门槛。本轮未重启正式服务、未变更 Telegram 数据或重新加载日常插件。工作台静态资源位于源码目录，旧服务如直接读取文件，刷新可能看到兼容界面。

## 能力与证据

- 在独立行情、工作台、侧栏共用资产缓存。保留旧 sale、launch 的含义。合约部署需主网交易回执、CA、规范块和时间一致，工厂创建另验 trace。无有效创建证明时保留索引线索并排除主时间。finalized 不可用时标记待确认，重组撤值。平台参考与当前池创建单列，不推断开放交易、直接建池或毕业。
- [Doppler 证据表](eth-registry.md) 的 9 个注册实例按创建块后 100 块冻结为[计算输入](../../../packages/telegram/fixtures/token-data/ethereum/doppler.json)。5 个窗口内样本中，4 个为 0.00%，1 个小于 0.01%。另 4 个提前结束不输出比例。实际计算函数离线复算 9/9 通过。另用合成向量验证 75%、100%、120%、90% 及退款、迁移等情形。历史注册与进度分步核验。定向样本不足 12，联调时仍活跃 0/9，退款和迁移无完整链上回放。尚无生产实时进度采集器。
- 历史主网取证使用 dRPC 与 Blockscout。PublicNode 对 SHIB 历史创建回执返回空，改用 dRPC 后能验证创建区块 [10569013](https://etherscan.io/block/10569013)。隔离验证的 SHIB 时间依次为部署 1596220363000、平台参考 1596228120000、当次主池创建 1625545149000，单位毫秒。三者不混用。未确认实际开售。
- 公开读请求限于公开合约与交易标识。ETH 详情并发 1，每分钟最多 10 次 RPC，纳入详情共享 20 次预算，索引每分钟 4 次。超时或限流保留其他字段，重试复用候选交易。双端不直连 RPC，无新增权限。

## 隔离验证

1. packages/telegram 执行 bun test，156 通过。packages/sidepanel 执行 bun test，32 通过。包内 bun typecheck、根目录 bun run check 通过。[双端离线报告](../../../packages/telegram/acceptance/eth-launch.md) 覆盖 270 项检查，窄屏排版修复后全部通过。
2. 在 packages/telegram 执行 node acceptance/independent-market.cjs，独立 Chrome 配置加载候选 ZIP 的临时副本，仅替换本机端口。三链、无 Bot、接收器中断、同址跨链、20 次深链刷新、Debot 锁定和解锁通过。合成 HTTP 热读 30 次 P95 为 2 ms。
3. 在 packages/telegram 执行 bun --no-env-file acceptance/market-live.ts 3880 --public --eth-time，临时 SQLite、合成群聊和公网行情。首轮 3879 的 ETH 报价异常，部署核对仍通过。3880 重测三链报价成功，SHIB 市值分歧仅展示价格，Solana 持币字段此次读取失败。群聊首提前无排名和首见价格，首提后为 1 条信号、1 个排名。三个接口 SHIB 部署证据一致。30 次热读 P95 为 0.68 ms。未完成与 V1.2.0 同批次冷启动 P95 增幅对照。未连接真实 Telegram 或日常 Chrome。
4. bun run package:sidepanel 生成[候选 ZIP](../../../dist/Meme雷达-Chrome侧栏-V1.3.0.zip)，逐文件比对源码、校验压缩包，通过。与隔离 Chrome 测试的包 SHA-256 相同。Manifest 仅版本号变动。

|版本|SHA-256|
|---|---|
|1.3.0|4e2f71ebddcedaa61998a830d08d24d10317e41f024eb67aed533385c232adc3|
|1.2.0|2596c6b3775417755fcb004e7f46573aa97a415331502b4c73be1781ae15f5dc|

## 开关与回退

默认不启用。仅行情服务启动时设置 RADAR_ETH_TIME=1 开启部署与时间轴，保留 RADAR_MARKET_LOOKUP=1。RADAR_ETH_SALE=1 仍受 dopplerLive=false 限制，即使误开也不展示历史进度。RADAR_TOKEN_DETAILS=0 优先。关闭两项并重启独立行情进程即可撤去增量字段，必要时恢复 1.2.0 包。无需操作接收器或迁移数据库。

## 公网部署样本

[冻结的 30 个新池](../../../packages/telegram/fixtures/token-data/ethereum/pools.json) 按 GeckoTerminal Ethereum new_pools 前两页 base token 顺序去重。新池可能包含旧币。与定向 9 个注册 CA 交集为 0，不能据此推断其他发行平台。另有 10 个普通代币对照，组间去重。[逐项结果、区块、交易及核对入口](../../../packages/telegram/fixtures/token-data/ethereum/deployment.json) 已保留，未将失败项从分母扣除。

|组别|RPC|部署回执核验|仅索引线索|未核验|请求失败|
|---|---|---|---|---|---|
|新池初测|PublicNode|14/30|0|13|3|
|普通代币复测|dRPC|6/10|0|0|4|

各组确认实际开售均为 0。单独的部署脚本未查询平台参考，不能给出仅参考率。第一组是换节点前基线，不作为候选节点覆盖率。两个样本任务单独限速，未用于证明生产进程全局预算。候选 dRPC 未对全部新池重跑。包内可执行 `bun --no-env-file acceptance/ethereum-samples.ts --public --publicnode` 复测新池基线，去掉 --publicnode 使用候选节点，改用 --controls 复测 10 个对照。脚本按单请求限时，集成服务另有限制总耗时。公开样本结果会随节点可用性变化。
