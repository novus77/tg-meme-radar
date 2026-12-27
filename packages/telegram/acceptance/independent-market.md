# T6 独立行情隔离验收

2026-12-16 北京时间 11:30，Chrome for Testing 153.0.8010.12，临时打包 1.2.0。两轮通过。测试在各自的临时用户目录中加载真实 MV3 服务工作线程和 side.html 标签页，未操作浏览器原生侧栏按钮。仅在解压目录副本替换服务端口。工作台使用真实 /radar 页面。未连接正式接收器、日常 Chrome、公开供应商或真实群。

在 packages/telegram 下运行。需要 Bun、Node、zip、playwright-core 和支持加载未打包扩展的 Chromium 测试版。若 Playwright 已能解析依赖和匹配的 Chromium，可省略两个路径变量。

```sh
PLAYWRIGHT_CORE=/path/to/playwright-core TEST_CHROME="/path/to/Chrome for Testing" node acceptance/independent-market.cjs
```

脚本创建随机回环端口、临时 ZIP 和空存储，按工作线程 URL 注入 RADAR_EXTENSION_ID，打开 RADAR_MARKET_LOOKUP=1。独立子进程使用 serveFeed 第六参数和 exampleDetail，接收器只返回未连接或 503。结束后清理临时目录。端口 57840、58145 两轮各做 30 次浏览器 HTTP 回放，P95 分别为 3.6、2.6 ms，仅代表固定样本响应。先前等待断连时曾读到 200，现分别核实服务和扩展收到的状态码。

两轮原 ZIP SHA-256 均为 `2596c6b3775417755fcb004e7f46573aa97a415331502b4c73be1781ae15f5dc`。清单含 manifest.json、background.js、client.js、detail.js、follow.js、market.js、radar.png、side.css、side.html、side.js、target.js。权限为 sidePanel、storage，站点限 Debot、GMGN、DEX Screener、127.0.0.1。

## 双端固定样本

第二轮 quoteAtMs 和 holders.fetchedAtMs 均为 1797391855282。比较完整 quote、detail，并核对可见价格、市值、持币数及两个周期买卖笔数与金额。两端有效提及、参与账号和覆盖群聊均显示 —。

|链及地址前缀|接收器|价格|持币|5 分钟 / 1 小时买入笔数|
|---|---|---:|---:|---:|
|ETH 0xabab|无 Bot|3.456|6241|41 / 416|
|BSC 0xabab|无 Bot|2.345|1286|84 / 402|
|SOL AAAAAA|503|1.234|934|126 / 824|

## T7 证据边界

|项|结果|
|---|---|
|01|仅三链模拟样本。公开报价和完整覆盖下的零提及未测|
|02|通过。两端在无 Bot 和 503 下可查，提示分别为机器人未连接和接收中断|
|03|固定样本通过。主池、发行证据按响应字段比较，未核验供应商|
|04|BSC 深链重载 20 次，空快照不变，未生成 SQLite。无 Bot 时无榜单，未测有群基线|
|05|未测真实首提|
|06|同址 ETH 与 BSC 价格分离。未测链上归属|
|07|离线 Debot 标签 ETH、锁定后换 BSC、解锁、SOL 通过。手输三链与 15 分钟深链通过，未测浏览器返回|
|08|未测 GMGN 和 DEX 池解析|
|09|未测供应商故障|
|10|未测真实调度回收|
|11|未测并发预算。HTTP 回放不代表缓存命中率|
|12|权限核对通过。未测跨版本组合和关闭开关|
|13|浏览器原始 POST Origin、严格请求体、no-store 通过。单独发送 OPTIONS 验证授权来源，普通网页跨源请求失败，未授权网页及扩展 Origin 返回 403，均未进入查询。扩展 local 存储未发现样本 CA，未测实际外呼|

共享工作区开发期间曾出现首提退避、链归属及历史过滤测试失败。最后复跑 telegram 131 通过、sidepanel 29 通过，均为 0 失败，根目录 bun run check 通过。11:32 再次执行完整浏览器验收通过，端口 58577，ZIP 校验值相同，样本时间 1797391928484，30 次回放 P95 为 6 ms。未作正式发布判定。
