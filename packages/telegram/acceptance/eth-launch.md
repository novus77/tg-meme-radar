# V1.3 T7 双端离线验收

2026-12-16，Chromium 153，合成快照。**270/270 通过。** 本次结果只适用于 [JSON 报告](eth-launch-results/report.json) 中 SHA-256 对应的组件版本。报告含逐项主卡文字、来源、链接及失败项。

|端|尺寸|浅深合计|结果|
|---|---|---:|---|
|工作台|360、1280|108|108 通过|
|侧栏|320、380、480|162|162 通过|

首轮工作台 360px 的“约定开售”逐字换成四行，相对时间也被挤成三行。[浅色](eth-launch-results/desk-light-360-active.png) · [深色](eth-launch-results/desk-dark-360-active.png) · [宽屏对照](eth-launch-results/desk-light-1280-active.png)。检查规则将标签超过两行记为排版失败，文字仍完整可见。已在 desk/style.css 为 .ethMeta 子项显式指定块布局，浅深主题复测均通过。上方截图为修复后结果。

- 同一快照分别调用真实 desk/token.js 和 sidepanel/detail.js，加载各自生产 CSS。工作台仅在内存追加私有函数导出。测试容器负责挂载和侧栏弹窗事件。UTC 浏览器固定时钟，检查上海时间到秒。页面请求全部拦截，无服务端口。
- 27 个场景覆盖最低额 75%、100%、120%、卖出回落 90%、零值、极小值、零目标、6 位精度、未来计划、结束、未达标、退款、迁移、直接建池、仅发现池、部署待确认、池创建、平台创建、分歧、过期、重组、限流、异常哈希、旧 ETH 参考和三种非 ETH 平台。按相同预期检查两端，不要求全文逐字相同。各场景检查持币数、成交额和横向溢出。
- [工作台来源](eth-launch-results/desk-light-360-active-sources.png) · [侧栏来源](eth-launch-results/side-light-320-active-sources.png) · [达到最低额](eth-launch-results/side-light-320-above.png) · [到期](eth-launch-results/side-light-320-ended.png)
- 分别在包内运行 bun test。[telegram](eth-launch-telegram.log) 156 通过，[sidepanel](eth-launch-sidepanel.log) 32 通过。
- 在 packages/telegram 设置 PLAYWRIGHT_CORE 为本机 playwright-core 模块路径，运行 `node acceptance/eth-launch.cjs`。失败时返回非零，复跑更新同名报告和截图。
- 未覆盖完整应用路由、扩展安装与锁定联动、异步切币、旧插件接新服务、跨服务开关组合、真实群聊、外呼性能与主网验证。合成数据仅验证展示，不证明链上算法或实时协议覆盖。另见[集成验收](../../../docs/superpowers/plans/2026-12-16-ethereum-launch-validation.md)。
