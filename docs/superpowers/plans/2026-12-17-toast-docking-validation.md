# Meme 雷达 V1.6.0｜交易面板弹窗开发验收

2026-12-17 · [开发 SPACE](2026-12-17-toast-docking.SPACE.md) · [候选包](../../../dist/Meme雷达-Chrome侧栏-V1.6.0.zip)

已完成服务偏好、工作台、Chrome 侧栏、网页浮层及隔离联调。尚未部署到日常环境。真实原生通知定位需要单独验收。

## 使用

工作台「系统设置 → 提醒规则 → 网页弹窗 → 设置弹窗」或侧栏「网页弹窗」中，先勾选允许显示的站点，再选 GMGN 或 Debot 配置。选择预览平台不会自动开启网站。升级前已保存的偏好沿用固定原色。点击「恢复本平台默认」即可试用左侧 268 px、8 px 间隔、跟随当前链。点击「保存偏好」生效。原有工作台、DEX Screener 保持固定布局。

[工作台设置截图](../../../packages/telegram/acceptance/discussion-results-1MXZXj/settings.png) · [金色左侧](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/gmgn-dock.png) · [切换 Solana 配色](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/gmgn-sol.png) · [右侧跟随代币链](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/gmgn-right.png)

## 隔离验证

- 最终包 SHA-256 为 `5bf0aceb418c435aaada304eff336216e04d17db9d8cd24b9629e6cf400148cc`。17 个文件与源文件逐项一致。对比 V1.5.0 清单仅版本号变化。[测试包清单](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/candidate.json)与下面的 Debot 记录使用同一哈希。浏览器测试在解压副本中替换本机端口。
- 服务端常规 212 项通过，浏览器专项单列。插件包带 Chrome 59 项通过。telegram 类型检查和根目录 bun run check 通过。设置迁移覆盖老客户端保留独立偏好、保存冲突、无效配置及重启读回。
- [模拟两站定位](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/docking.json)使用结构化通知元素，GMGN 采用用户截图作背景。首卡位于 (570,14)，329 × 70。左吸附 8 px 测得 (294,14)，右吸附 12 px 测得 (911,14)，同宽左吸附 4 px 测得 (237,14)。切换链色时 ETH 地址和链标不变，点击详情不触发宿主页，原生通知消失仍保留位置。另有 432 组纯布局组合覆盖六种宽度、双站、三方向、两档尺寸、三档间距及上下堆叠。
- [工作台模拟收信](../../../packages/telegram/acceptance/discussion-results-1MXZXj/report.json)使用临时 SQLite，保存 GMGN 偏好后验证没有自动开启该站，Debot 配置独立。6 条新记录全部出现，停群后清空。关闭新功能后，原三链独立行情、20 次深链重载及 Debot 跟随与锁定回归通过。
- [旧固定模式矩阵](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/matrix.json) · [延迟](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/latency.json) · [单标签和十标签](../../../packages/telegram/acceptance/web-toast-results-pxyN3P/subscriptions.json)。72 组通过，144 条模拟事件 P95 为 1,009 ms，最大 1,065 ms。单标签和十标签各 5 秒均拉取 5 次。时延从模拟事件生成到 iframe 布局可测，不包含真实 Telegram 网络时间。

## 真实页面的验证边界

- [Debot 实际页面截图](../../../packages/telegram/acceptance/discussion-debot-zZYT5x/debot.png)和[原始记录](../../../packages/telegram/acceptance/discussion-debot-zZYT5x/report.json)。公开 Ethereum SHIB 页面，关闭侧栏，显示三条模拟 BSC 消息，背景跟随 Ethereum。未识别到原生消息，使用备用位置，三张卡均为 268 × 70。详情、关闭、停用、页面地址保持通过。仅有此场景的短时验证。
- [GMGN 访问结果](../../../packages/telegram/acceptance/discussion-gmgn-9geSBx/failure.png)。本轮首次公开页检查返回 403，未进入行情页。没有尝试绕过验证。该结果只说明访问受限，不能证明最终包适配。
- 当前按 Sonner、Ant Design、Toastify 等可识别结构测量，真实 GMGN 与 Debot 自定义通知及操作区的选择器仍待确认。链背景依赖明确路径或 chain 参数，未知回退中性。仅对已识别的区域避让。各站需补测真实原生通知与真实群消息同屏、不同缩放与主题、操作区、输入焦点、前台持续 30 分钟。禁止把模拟站点、历史版本或接口时长计入现场通过。
- 正式升级前备份服务与插件、设置。工作台需启用 RADAR_WEB_TOAST=1 并匹配 RADAR_EXTENSION_ID。重新加载扩展后刷新现有行情页。需回退时先选固定原色或停用站点，旧服务恢复前使用原偏好备份。无群聊数据库迁移。
