# T5 · Meteora DBC 隔离试点

**保持关闭。** 调用端只在增强总开关与 `meteora-dbc-v1` 均允许时调 `readPilot`，由主代理接线。此次只做公开只读取证和离线回放，未达到 E2。不得将下表作为运行时数据。

## 选择依据

CT_501.json 100 条中 94 条为 1001，本次仅对另外 6 条去重 CA 追溯。1009 的 5/5 均有 Meteora Dynamic Bonding Curve 初始化指令，含 3 个 SPL Token 和 2 个 Token-2022。按本组可量化曲线实例计 DBC 2，其他候选无确证。本组用于选型和配置发现，有选择偏差，不能代替 T0 三链排名、独立留出验证或 V1.3 增量对照。

1014 仅 1 条。按签名倒序分页 1000、1000、1000、17，最早[交易](https://solscan.io/tx/zd2QCjNFvG4MmQsn8s2hQENZrgga6nZ8qgLYNZqScSGTaAS8DjAgiGyAggQQEKr65guHBjZYyU2GdwEhsXYR6dw)在 482078619 见 Token-2022 初始化、铸币和权限变更。后续 DAMM v2 Swap2 仅证明交易。482084249 试点五个配置均未命中，发行平台未知，不能判为直接池或毕业。

## 注册与计算

主网程序 [dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN](https://solscan.io/account/dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN)。ProgramData 最近部署槽位 457502600，原始创建槽位、部署二进制与源码一致性待核。[官方 IDL 0.1.6](https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve/4d8f638bca11ddd6e9a84bde3d8077abd4fbc127/scripts/idl/release_0.1.6.json) 用于核初始化账户顺序和 discriminator，布局依据同提交 [PoolConfig](https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve/4d8f638bca11ddd6e9a84bde3d8077abd4fbc127/programs/dynamic-bonding-curve/src/state/config.rs)、[PoolState](https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve/4d8f638bca11ddd6e9a84bde3d8077abd4fbc127/programs/dynamic-bonding-curve/src/state/virtual_pool.rs) 和 [常量](https://raw.githubusercontent.com/MeteoraAg/dynamic-bonding-curve/4d8f638bca11ddd6e9a84bde3d8077abd4fbc127/programs/dynamic-bonding-curve/src/constants.rs)。输出版本 1 指配置版本。限定 VirtualPool 424 字节、PoolConfig 1048 字节、迁往 DAMM v2、WSOL 报价。ProgramData 槽位或布局不符即停读。

按初始化指令索引 0、3、4、5 取配置、基币、报价、实例。仅用这五个公开配置作为注册表，按 pool、配置、两 Mint 字节降序推导 PDA。每次 1 个 finalized getMultipleAccounts，14 个账户，读取前 424 字节，校验程序、Mint、配置、时钟、实例绑定。每 15 秒约 4 次/分钟，需与其他适配器共享预算。未命中只代表注册表范围，不能全局负缓存。

按[官方公式](https://github.com/MeteoraAg/docs/blob/main/core-products/dbc/formulas.mdx)，比较 quote_reserve 与 migration_quote_threshold。含鉴别符偏移分别为 240 和 264，小端 u64，不加手续费或虚拟储备。按 Clock 和 activation_type 判开售。达标撤比例，超出阈值不输出超募比例。迁移标记缺目的池证明时仅返回 migration_unverified。

## 公开证据

首批同槽 482083520，原始账户见 [dbc-samples.json](../../../packages/telegram/launch-adapters/dbc-samples.json)。另用实际适配器请求录制 [dbc-replay.json](../../../packages/telegram/launch-adapters/dbc-replay.json)。下表按首批原始字节用 Python int.from_bytes 单独解码，第二批结果一致。两批未见数值变化。

|创建交易与 Mint|创建槽位|储备 / 阈值（lamports）|第二批槽位|输出|
|---|---:|---:|---:|---|
|[DbeXB1TcAaFTfKrj8j3rzBD6EeRscYpJGFP8Hpkw7vzi](https://solscan.io/tx/66WW9YYmfuSJAboYsQZWH1eTs7nJDg3Q1MC2RrotigKXgzmME2jLwvNsVugNAzJBqQ7PsgXxh9eWfKSn7NhjpdDC)|482078568|1 / 85000000000|482083959|活跃，<0.01%|
|[4pciVP4pqxyuDkJ44ZmkpZsGc6y6EE6QR8LkeefKKUyx](https://solscan.io/tx/2nPM4wgTVvGs4odKncfDM3XnNEtwNyenLqe6SBuy1E3AaGuXUoXGnrHXhLx15rYSZFjMUxNrrQaxdatzEgwgp4Dc)|482078132|15000000000 / 15000000000|482083960|迁移待核|
|[5LUDLfFZgvr4tWrmD6ZKZj2Y8sQA9WK8YFkkcQ2jkrV3](https://solscan.io/tx/2NAxGYgfoktj5aHvwenVAHscTkMwEsg9Fbbr99h3SE63b3sybThFV6tL4orNtEZKpij72UzbcSJC97zCxfXry4Ti)|482078029|27 / 85994066487|482083960|活跃，<0.01%|
|[A6V5YNrSD9CGoPyUZso5tuXyEH4nfthGmkiDe6LczRZg](https://solscan.io/tx/5vMAGzBcGak7d4yi3DxLQobbuZyvCv4mRr8NmemcbftLgrtgPAf1THEdfpEdCXush24RA6BaxPQkUh59HP2NTEfR)|482078012|15000000000 / 15000000000|482083961|迁移待核|
|[7CtBR5D4h2nLvzm2cBoH7rJA9HBbkzrJJrWJeF4jXZKv](https://solscan.io/tx/5bBQwZyhHz6QNupocQPgxnCyZ79ok1MfUEe6gFNbpPJfYdg1zUbGZmrehNCjqPpTRu4kXJfXV2mLT6EWvdDcJ8Q1)|482077569|10000000018 / 10000000000|482083962|迁移待核|

SHA-256

- CT_501.json `973ecbbf55ccbb8da1258019298ebff1901d7626d4a03a5a7be2405d2263e05a`
- dbc-samples.json `bfabbd2cea95667bd4c9e56135327282b699ff7cc6dcad3ac7a123549ccda319`
- dbc-replay.json `694f70b7649080cf5b9312e6f4027cc0e4cf8842bd786a61e37f2472cb13d7f2`

包内 `bun test ./launch-adapters` 回放五个真实实例，另用变异样本测回落、零值、达标、待开售、版本与身份冲突、限流和超时。尚缺独立第三个活跃复算、连续三高度和变化、迁移目的池、自然样本增量、性能与双端回退验收。未放行新增平台数为 1，已放行新增平台数为 0。
