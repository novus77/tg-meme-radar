# V1.4.0 隔离环境真实行情联调

2026-12-16 13:21–13:25，上海时间。**双端数据一致，暂缓正式升级。** 7 个不同 CA，三轮共 12 组。每组选取两端同期请求各一份，仅 asOfMs 不同。对照页面价格、持币地址、5 分钟买卖笔数和金额，以及有比例时的平台与百分比，均一致。限流、冲突和缺值保留在分母内，12 组一致不代表 12 组都有可用进度。行情为当时快照。

|公链和样本|实测结果|
|---|---|
|Solana · Pump.fun POPCAT|估算 2.72%，创建分母未核实。低流动性暂停报价。|
|Solana · Meteora DBC STAIR|首轮受限，隔离复测读到 0.000000001 / 85 SOL，显示小于 0.01%。|
|Solana · Mayhem|首轮受限，复测确认创建量冲突。两端均撤下比例，保留创建时间。|
|BSC · Flap 火羊|区块 139624574 显示 11.32%，后续 139624681、139624714、139624748 均为 9.56%。两轮价格从 0.000004056 美元变到 0.000003775 美元。观察到跨轮回落，未归因到单笔交易。|
|BSC · Four.meme 鲍勃|已售 5.99%，低流动性暂停报价。募集金额和上限单列。|
|BSC · CAKE|两轮均为 1.38 美元。首轮受限，复测发行方式待确认，未误判已毕业。|
|Ethereum · SHIB|两轮价格均为 0.000003158 美元。市值存在分歧，隐藏。复测约 58 秒后仍只显示平台参考时间，链上部署时间未通过。|

## 遗留问题

1. 快速切换后 DBC、Mayhem、CAKE 均返回 limited。该状态同时包含服务预算耗尽和上游限流，现有响应无法区分。独立新进程复查恢复，尚未证明同进程自动恢复。建议先区分原因，再调度初次识别和刷新。
2. SHIB 复测返回 source_error。独立追踪 dRPC 的 eth_chainId 成功，耗时 260 ms。接下来调用 Blockscout 查询创建交易，5 秒超时。未取得回执。工作台只提示部分数据缺失，插件多显示读取失败。
3. 同一笔 Mayhem 链上创建时间，工作台标注平台创建和链上，插件标注发行时间和旧版记录。Four.meme 工作台重复显示暂停报价，插件仅显示一次。应统一文案后复测。

## 隔离与证据

候选包 SHA-256 为 f005cdb91346c3c87c060dd081b4125f4ec9c0660cfbcf6ded8d956ea609a2a1。临时解压后仅替换本机服务地址，独立 Chrome for Testing 153 加载 MV3 的 side.html，宽 380px。工作台使用真实服务 /radar。临时接收器返回未连接，行情服务直接查询公开数据。未接入 Telegram、未加载用户配置、未操作正式服务或日常 Chrome。三次均检查无 Bot、空信号和空榜单报价，临时服务和浏览器已退出。

- [首轮手动选择](../../../packages/telegram/acceptance/live14-bcM4rd/report.json) 使用端口 60741。前三个发行平台样本从当时公开新币列表按平台选择进度靠前者，另有已知地址对照，存在选择偏差。
- [Flap 和 SHIB 复测](../../../packages/telegram/acceptance/live14-5jGBwp/report.json) 使用端口 60977。[SHIB 节点记录](../../../packages/telegram/acceptance/live14-5jGBwp/shib-diagnostic.jsonl) 仅记录已返回响应。
- [三枚受限代币复测](../../../packages/telegram/acceptance/live14-a7zWPK/report.json) 使用端口 61351。以本地空白页模拟 Debot URL 变化，验证自动识别、插件工作台链接和真实查询。未测试真实 Debot 网站内容、Chrome 原生侧栏容器及正式收信。
- [运行脚本](../../../packages/telegram/acceptance/launch-coverage-live.cjs) 需显式 --public，三个目录均含每次响应和双端截图。[离线比对脚本](../../../packages/telegram/acceptance/launch-coverage-compare.py) 12 项通过，根目录 bun run check 通过。未修改运行时代码、分发包及正式开关。

本次未覆盖连续 72 小时统计、独立真值复算和 30 次冷读性能门槛。沿用[上一轮放行条件](2026-12-16-launch-coverage-validation.md)。
