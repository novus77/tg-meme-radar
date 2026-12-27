# Meme 雷达 V1.5.0 候选版 · 网页讨论弹窗开发与验收

2026-12-16 · 对照 [SPACE](2026-12-16-web-toast.SPACE.md) · 隔离环境通过核心场景，正式发布待验收。

## 使用方式

- 工作台进入「系统设置 → 提醒规则 → 网页弹窗 → 设置弹窗」，侧栏点「网页弹窗」。两端共用一份偏好。预览使用模拟消息，保存后生效。
- 服务能力由 `RADAR_WEB_TOAST=1` 开启。核对 `RADAR_EXTENSION_ID` 与加载目录的实际扩展 ID。初始总开关关闭，只预选 Debot。可单独勾选 GMGN、DEX Screener 和工作台。
- 支持普通讨论、重点关注、多人共提，可多选。三档宽度 298 / 356 / 420 px、六个位置、右侧避让、明暗主题、上下排序、1–4 张、5 / 8 / 15 秒或手动关闭、30 秒合并与可选提示音。默认标准、右上、避让、最新在上、3 张、8 秒、合并、静音。尺寸和位置全站共用。
- 卡片展示发言人或匿名标识、群名、讨论人数和次数、缩略 CA 与可用行情。只在主动点击时打开代币页。链未确认时保留复制。网页上可能显示群名和成员信息，录屏或共享屏幕前可关闭。

## 并行交付

T1 从现有有效提及和关注规则生成事件，T2 提供本机偏好及增量接口，T3 管理 Chrome 前台标签与 iframe，T4 实现卡片与合并，T5 实现设置和预览，T6 独立验证扩展。主线完成服务接入、工作台、打包和跨端检查。仅消费已有行情缓存。接收时间取首次观察时间，延迟测试另从本机注入时刻计起。撤回以本机数据源观察到的变更为限。

## 本轮证据

|范围|结果|证据|
|---|---|---|
|公开 Debot SHIB 页面|隔离 Chrome，工作台与侧栏均关闭。无历史卡，3 条本地模拟 BSC 提及分别在 1291、810、1289 ms 被检测到。展开、关闭、URL 不变、停用后卸载通过|[截图](../../../packages/telegram/acceptance/discussion-debot-YlByae/debot.png) · [原始记录](../../../packages/telegram/acceptance/discussion-debot-YlByae/report.json)|
|工作台|本地合成 Telegram 记录经 SQLite 和 feed 到界面，100 条逐条可见，P95 1798 ms。补充前台修订过滤后再测 6 条，停群后清空通过|[100 条](../../../packages/telegram/acceptance/discussion-results-F1tXf7/report.json) · [复测](../../../packages/telegram/acceptance/discussion-results-ZNIpwl/report.json) · [设置](../../../packages/telegram/acceptance/discussion-results-ZNIpwl/settings.png)|
|模拟三站|7 种类型组合、72 组布局、144 条合成事件 P95 1013 ms。1 与 10 标签各 5 秒均拉取 5 次。此项从接口事件开始计时|[独立报告与复现](../../../packages/telegram/acceptance/web-toast.md)|
|真实 GMGN 和 DEX Screener|均返回 HTTP 403，未进入行情页，暂不放行|[GMGN](../../../packages/telegram/acceptance/discussion-gmgn-yCYQGb/failure.png) · [DEX](../../../packages/telegram/acceptance/discussion-dex-4HOwdP/failure.png)|
|检查与回归|telegram 包 210 通过，跳过的浏览器专项已独立通过。sidepanel 包带 Chrome 52 通过。telegram 类型检查和根目录 bun run check 通过。关闭功能后独立行情、20 次深链刷新、Debot 跟随和锁定通过|[回归脚本](../../../packages/telegram/acceptance/independent-market.cjs)|

## 包与发布边界

[候选 ZIP](../../../dist/Meme雷达-Chrome侧栏-V1.5.0.zip) 共 17 个文件，逐项与源文件比对一致。SHA-256 与独立验收包一致。浏览器测试仅在临时解压副本替换本机端口。与 V1.4 相比权限和主机清单不变，新增三站 HTTPS 顶层内容脚本及可访问的 web-frame.html。脚本随站点加载，关闭提醒会移除卡片并停止事件订阅。

|版本|SHA-256|
|---|---|
|1.5.0|66b9e4cd1828fc6b86384255ca04c87088d03be2de6500cb2572c5c03614dcb9|
|1.4.0|f005cdb91346c3c87c060dd081b4125f4ec9c0660cfbcf6ded8d956ea609a2a1|
|1.3.0|4e2f71ebddcedaa61998a830d08d24d10317e41f024eb67aed533385c232adc3|

放行前仍需在 Debot 前台连续观察 30 分钟，核对一条真实 Telegram 新消息、输入中和切币时焦点、实际多窗口、缩放、全屏、系统剪贴板和声音。真实上游耗时与长期稳定性尚无结论。其他站点分别补测。未操作正式服务、日常插件或群聊。

正式升级需单独确认。备份服务和原插件后，启用服务开关并重启，重新加载扩展及已打开的行情页。若接收器仍与服务同进程且 Token 仅驻内存，重启会中断收信，需在本机重新连接。先单开 Debot，异常时关闭站点或总开关，必要时恢复旧程序与扩展，保留群聊数据并复核收信、榜单与行情。
