# Meme 雷达 V2.1 独立 Chrome 扩展

以下命令从 packages/v2 运行，使用 Bun 和系统 zip。输出在 extension/dist，保留旧版 unpacked 和 radar-v2.zip。不要加载到日用浏览器或覆盖已安装目录。

- `bun extension/build.js` 生成 demo-21 和 radar-v2.1-demo.zip。仅此构建带本机 4260、模拟用户、工作台 PKCE 入口及 identity 权限。
- `bun extension/build.js --candidate https://radar.invalid` 生成 candidate-21 和 radar-v2.1-candidate.zip，并打印 SHA-256。该占位域名不可用。确定服务源后用实际 HTTPS origin 重新构建，登记对应 chrome-extension://ID，重新核验包摘要。工作台入口为同源根路径，接口前缀 /api/v2。
- `bun test extension/extension.test.js` 运行订阅、队列、权限与 PKCE 测试。
- 设置 PLAYWRIGHT_CORE 和 TEST_CHROME 为 playwright-core/index.mjs 和 Chrome for Testing 的绝对路径后运行 `bun panel-e2e.mjs`，演示入口另跑 `bun panel-e2e.mjs --demo`。测试独立构建临时回环地址包，使用临时 Chrome 配置、随机端口、内存数据库和拦截交易页。不会启动真实 Bot 或加载 dist 中的安装包。真实网页吸附、网络及生产域名不在覆盖范围。

候选构建使用 sidePanel、storage、alarms 和服务源及 GMGN、Debot、DEX Screener 主机访问权。沿用 1.6.4 交易页脚本。仅真正侧栏可向后台发账号请求。登录码由私聊机器人提供，8 位、5 分钟、仅插件使用。后台使用独立 Bearer，省略 Cookie，令牌存于 chrome.storage.session，不随侧栏消息返回，浏览器退出后需重新绑定。

热度榜保留飙升与首次发现，实时信号独立于提醒设置。账号页展示方案、额度、设备和工作台入口，可修改提醒总开关、站点、主题等偏好。版本冲突后重新编辑。确认解绑只退出当前插件，离线时可在工作台另行核实撤销结果。账号变化清理显示、队列和偏好。短断线隐藏卡片，恢复时由服务端校验权限版本和游标，最长补发 30 秒。


### 后台同步与最小化回归

绑定后由后台维护唯一的提醒订阅。正常情况下每秒拉取一次，提醒关闭时每 5 秒检查一次设置。每分钟的 alarms 事件用于唤醒已停止的后台。退出账号时停止轮询并移除定时任务。侧栏隐藏时清空可见数据，还原时重新读取并校验权限。没有交易页时不显示图标告警。

浏览器会话内保存待处理事件 ID、已确认 ID 和时间、权限版本及恢复游标。恢复时从服务端重读最早未确认批次，重新检查授权，跳过已确认、撤回及超过 30 秒的提醒。不会将群名、消息正文或 CA 写入恢复记录。浏览器退出、设备休眠或后台长时间被终止时，超时消息需要从实时信号列表查看。

在 packages/v2 下配置上述 Chrome 环境变量后运行 `bun --no-env-file panel-e2e.mjs --minimized`。该测试最小化独立窗口，核对无交易页时的拉取次数、还原后的实时信号和首次进入前台交易页的补弹确认，最后重载页面检查重复。使用本地样本，真实 Telegram 单独验收。
