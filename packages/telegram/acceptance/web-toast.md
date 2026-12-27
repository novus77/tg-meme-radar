# T6 · 网页弹窗扩展隔离验收

## 2026-12-16 · V1.5.0 结果

包内专项 bun test 通过，1 项，130.26 秒。packages/telegram 的 bun typecheck 通过。只统计 [JNAyQf 本轮清单](web-toast-results-JNAyQf/candidate.json)，其余目录是开发中间记录。临时打包 ZIP 的 SHA-256 为 `66b9e4cd1828fc6b86384255ca04c87088d03be2de6500cb2572c5c03614dcb9`，解压后隔离端口 61205。17 个文件，权限 sidePanel 和 storage，主机范围三站和 127.0.0.1，仅三站 HTTPS 顶层注入，公开资源仅 web-frame.html。

- [72 组几何验证](web-toast-results-JNAyQf/matrix.json) 全部通过。1440×950，关闭右侧预留，298、356、420 px × 六个位置 × 两种顺序 × 明暗主题，两卡分别检查发言人、宽度、位置与先后顺序。
- [144 条合成信号](web-toast-results-JNAyQf/latency.json) 每批两条，72 批。P50 990 ms，P95 1013 ms，最大 1046 ms。从合成事件 receivedAtMs 到扩展 iframe 动画帧中可测到卡片布局，未测屏幕实际呈现、初次激活或 Telegram 时延。
- [单订阅对比](web-toast-results-JNAyQf/subscriptions.json) 单标签及十标签各观察 5 秒，均为 5 次成功拉取，后台九个标签均无扩展卡片框架。

## 复现

从 packages/telegram 运行。未指定以下两个浏览器变量时，常规 bun test 会跳过该集成测试。每次写入新的 web-toast-results-* 目录。

```sh
PLAYWRIGHT_CORE=$HOME/node_modules/playwright-core \
TEST_CHROME="/Users/a77/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" \
RADAR_WEB_TOAST=1 bun test acceptance/web-toast.test.ts
```

[包内入口](web-toast.test.ts) 用 package.js 生成 ZIP，解压到临时目录后仅替换端口，3766 指向随机回环服务，3765 指向禁用端口 1。临时目录包含偏好文件，测试结束后删除。独立服务直接挂载 T2 createToastApi，按实际临时扩展 ID 登记，调用 publish 注入合成 BSC 事件。没有启动 feed.ts，未验证其环境开关、接收器或真实存储。

[浏览器断言](web-toast.cjs) 使用独立的无界面 Chrome for Testing 和临时用户目录。模拟 HTTPS 文档由 Playwright 拦截提供，其他网络请求由路由或无效代理阻断，仅放行本轮随机回环地址。没有打开侧栏或工作台。偏好由验收进程调用接口修改。

## 范围

| 模拟站点 | 实测项 |
| --- | --- |
| [Debot](web-toast-results-JNAyQf/debot.png) | 侧栏关闭、输入焦点和滚动保持、SPA、卡间隙及右侧点击穿透、关闭不误点、迟到修订、重复投递、撤回、七种选择的优先级、普通类型排除重点独占事件 |
| [GMGN](web-toast-results-JNAyQf/gmgn.ai.png) 与 [DEX Screener](web-toast-results-JNAyQf/dexscreener.com.png) | 切到前台后新事件可见，展开详情核对完整 CA，无自动跳转。返回 Debot 后旧 iframe 移除、无历史补弹 |
| example.invalid | 无扩展 iframe，2.2 秒内无成功拉取 |
| [窄屏](web-toast-results-JNAyQf/narrow.png) | 360×650 开启右侧预留时折叠，恢复宽屏后继续测试 |

宿主 DOM 和页面 message 未发现测试昵称和群名。宿主自行加载相同资源的未绑定 iframe 未展示卡片。总开关关闭后移除 iframe，5.5 秒内成功拉取为 0，重开后仅显示新信号。[切换记录](web-toast-results-JNAyQf/navigation.json)

观察到 Chrome 扩展首次偏好 GET 缺少 Origin，T2 返回 403，T3 已改为用带来源的偏好 POST 读取，后续功能可用。此处统计仅计成功的事件拉取，关闭时仍有偏好探测。

## 未覆盖

真实网站布局、真实 Telegram、工作台去重、启停正式服务、侧栏设置 UI、系统多窗口和锁屏、全屏与真实缩放、声音、复制与外链、长时运行、断线重连和服务重启均未在本轮证明。模拟站点通过不构成正式放行。
