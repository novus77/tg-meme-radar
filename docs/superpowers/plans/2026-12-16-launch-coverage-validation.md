# Meme 雷达 V1.4.0 候选版验收

2026-12-16，上海时间。依据 [SPACE](2026-12-16-launch-coverage.SPACE.md) 与工作台、侧栏原型。**仅交付隔离候选版，正式版继续使用 V1.3.0。**

## 实现与限制

- T1、T4 以公链和规范化 CA 共享详情任务。协议、版本、实例及修订号跟随快照。时间核验与进度刷新独立。活跃默认 15 秒，已核验且近目标的 Solana 样本在预算允许时 10 秒，明确未命中按 15、30、60、180 秒复查。超过 30 秒提示延迟，超过 45 秒过期。超时、429 不作为未注册依据。仅详情读数续租，榜单显示缓存，打开新币前榜单可能没有进度。
- 详情每分钟最多 20 次 RPC，并发 2。Ethereum RPC 子预算 10 次，索引 4 次，并发 1。按批内子调用计数。已核曲线可短时提供给旧报价，旧报价不能充当新进度证据。独立报价先发起时仍可能有额外读取，全部外呼成本及首屏性能待压测。
- T2 读取同一 finalized slot 的曲线、配置及 Mint，优先创建事件。全局配置只提供估算。Mayhem 与创建量冲突时撤下比例，保留时间和原因。
- T3 Four.meme 以代币数量计算已售比例，募集上限仅展示金额。Flap 使用协议比例。按区块哈希固定读取，不支持哈希时以区块号和二次核对降级。仍缺实现版本指纹及真实直接池样本。
- T5 [Meteora DBC 试点](launch-pilot.md) 仅支持五个已核配置。1009 组 5 枚确认初始化，其中 2 枚可读活跃进度，3 枚迁移目的池待核。1014 组 1 枚保持未知。尚无全量未知工厂排名，不能据此推算新增覆盖率。
- T6 Doppler 已回放 9 份历史快照，其中 5 份拍卖中、4 份提前结束。完整取证每实例 15–16 次 RPC，超过实时子预算。退款及迁移仅有合成测试。实时销售入口硬关闭，部署时间保留原开关。
- T7 详情支持计算说明、来源与时间、双指标和无池状态，榜单只展示已核快照。链上读数与平台参考分开，缺少同语义证明时不比较。没有新增 K 线、插件权限或群聊写入。

## T0 与 T8 证据

[冻结样本](../../../packages/telegram/fixtures/token-data/coverage/baseline.json) 中每链各 100 个唯一地址。冻结时 Solana 已取证 86 枚，81 枚 Pump.fun、5 枚未知。BSC 已取证 85 枚，64 枚 Flap、21 枚 Four.meme。其余 29 枚在该切片待处理。Ethereum 的 100 枚来自新池，39 枚有部署回执，5 枚时间未核实，56 枚请求失败，其中 27 枚出现 HTTP 500。新池不等于新发币。原始响应行以 SHA-256 对应采集目录，冻结后新记录单列。

[真实复查](../../../packages/telegram/fixtures/token-data/coverage/live.jsonl) 共 11 枚，全部进入两端组件离线回放，测试时钟移至观察起点。独立 Python 解析原始事件和合约字段，5 枚 Mayhem 均证实余额大于创建可售量，正确隐藏比例。3 枚 Four 与 3 枚 Flap 均核对了哈希及原始整数，包含真零和小于 0.01% 的读数。此为同一节点响应的第二种解码，缺少独立节点交叉验证。与旧取证时间不同，不能作为同块增量。采集器限频等待导致其中 2 次耗时超过 8 秒，保留记录，不作为实时成功。

[组件验收](../../../packages/telegram/acceptance/launch-coverage-ui-tbpqnN/report.json) 使用 32 组合成输入、两种主题，工作台宽 360 / 1280，侧栏宽 320 / 380 / 480。320 项全部通过。另用临时 Chromium 与独立端口通过无 Bot 查询、同址切链、Debot 跟随和锁定、20 次深链刷新及非授权来源拒绝。30 次隔离 HTTP 固定数据读取 P95 约 26.1 ms，不能代替真实上游冷读和线上首屏对照。

[Flap 公开连续读取](../../../packages/telegram/fixtures/token-data/coverage/watch.jsonl) 在 BSC 区块 139624037、139624072、139624105 均返回 242588030402694 / 10¹⁸，显示 0.02%。三轮调用分别为 5、3、3 次。未观察到实际变化，卖出回落仅有合成测试。

## 构建与回退

- telegram 包内执行 `bun test`，194 项通过。sidepanel 包内 39 项通过。telegram 包内 `bun typecheck` 及根目录 `bun run check` 通过。
- [V1.4.0 候选 ZIP](../../../dist/Meme雷达-Chrome侧栏-V1.4.0.zip) 含 11 个文件，逐项与源码一致。对比 V1.3.0 清单只有版本号变化。SHA-256 为 `f005cdb91346c3c87c060dd081b4125f4ec9c0660cfbcf6ded8d956ea609a2a1`。
- 在 packages/telegram 下执行 `bun acceptance/launch-coverage-samples.ts`、`bun acceptance/launch-coverage-watch.ts`、`python3 acceptance/launch-coverage-audit.py` 进行离线回放。前两者显式加 `--public` 才会访问公开节点，输出写入独立临时目录。使用 `python3 acceptance/launch-coverage-switches.py` 检查 ZIP 与本机五组开关。全部通过。
- 隔离服务用 `RADAR_LAUNCH_PROGRESS_V1=1` 启用增强。默认允许列表为 `RADAR_LAUNCH_ADAPTERS=pump,four,flap`，可缩小。试点须额外加入 `meteora-dbc-v1` 并设置 `RADAR_LAUNCH_PILOT=1`。ETH 销售仍需注册放行，当前无法通过环境变量绕过。时间开关 `RADAR_ETH_TIME` 独立。
- 关闭增强并重启隔离服务即回到 V1.3 读数路径，`RADAR_TOKEN_DETAILS=0` 优先。已验证增强、时间、两者组合、关闭详情及全关状态。正式服务和日常 Chrome 未执行切换或回滚。

## 放行结论

**暂不放行实时进度和新增平台。** 仍需完成连续 72 小时统计、分时追踪、未知工厂排序、分协议独立真值和真实变化样本、30 次冷读与首屏 P95 对照。先解决 Ethereum 失败来源及 BSC 版本证明，再按协议单独评审。正式灰度 30 分钟和次日 24 小时复核均未开展。
