# Meme 雷达

从已授权的 Telegram 群聊提取代币合约提及，在工作台和 Chrome 侧栏查看热度、实时信号、来源与市值。当前主线为 V2，默认开发分支为 `dev`。

[三套皮肤与各端截图](docs/官网设计/皮肤/) · [官网设计](docs/官网设计/官网设计说明.md) · [V2 开发说明](packages/v2/README.md) · [SPACE 方案](docs/superpowers/plans/) · [提交历史](https://github.com/novus77/tg-meme-radar/commits/dev/)

| 雷达猫 · 默认 | 科技蓝 | 暗色雷达 |
| --- | --- | --- |
| ![雷达猫](docs/官网设计/皮肤/cat-desk-1440.png) | ![科技蓝](docs/官网设计/皮肤/blue-desk-1440.png) | ![暗色雷达](docs/官网设计/皮肤/scope-desk-1440.png) |

## 本机正式版

[本机 V2 安装、运行范围与回退](docs/本机V2发布.md) · [启动已安装的 V2](启动V2正式版.command) · [工作台](http://127.0.0.1:4261/) · [官网](http://127.0.0.1:4261/site/)。Telegram 收信和实收暂未开启。

## 本机演示

在根目录安装依赖。macOS 用户也可在安装后双击 [启动官网预览.command](启动官网预览.command)。

```sh
bun install --frozen-lockfile
cd packages/v2
RADAR_V2_PORT=4386 bun --no-env-file server.js --demo
```

打开 [官网](http://127.0.0.1:4386/site/cat.html)，选择皮肤后进入 [工作台](http://127.0.0.1:4386/)，选择「陆遥」体验模拟数据。[管理后台](http://127.0.0.1:4386/admin) 使用独立演示账号。演示数据仅保留在当前进程内。

## 版本管理与验证

- `packages/v2/web/site` 为官网，`packages/v2/web` 为工作台和后台，`packages/v2/extension` 为 V2 Chrome 侧栏。`packages/telegram` 和 `packages/sidepanel` 提供早期实现与复用组件。
- 以 `ee25dbe` 保留最早原型，`fcc396a` 记录皮肤改版前的项目快照。用 `git diff --stat fcc396a..HEAD` 查看后续改动。
- 根目录执行 `bun run check`，再在 `packages/v2` 运行 `bun --no-env-file test --timeout 30000`。浏览器验证见[皮肤验收说明](docs/官网设计/皮肤/)。
- 运行数据库、机器人的连接信息、本机收款配置、真实群聊验收数据、扩展构建产物和压缩包留在本机。历史文档中的本机安装包与联调记录不随源码分发。

## V1 及早期原型资料

[《Meme 雷达 V1.0｜产品设计方案》](Meme雷达-V1.0-产品设计方案.md) 是 V1 开发和验收依据。第十一章列出开发优先级，第十二章列出 11 项验收场景。

本机工作台通过 Telegram 机器人接收消息，支持 Solana、BSC 和以太坊。已安装的 Chrome 侧栏 V1.3.0 同步支持这三条链。TDLib 个人账号接入列为 P2。下方原型用于体验交互，功能完成情况以实际验收为准。

## Ethereum 时间核验 V1.3.0

[正式联调记录](docs/superpowers/plans/2026-12-16-ethereum-launch-deployment.md)

分别展示合约部署、平台参考和当前池创建时间。实时拍卖进度仍关闭。

## 独立行情 V1.2.0

[开发计划](docs/superpowers/plans/2026-12-16-independent-market.SPACE.md) · [验证记录](docs/superpowers/plans/2026-12-16-independent-market-verification.md)

启动启用了独立查询的工作台后，查看代币可以单独查询公开行情。无需先向群内发送地址。浏览不会创建群聊提及、首见记录或提醒。查询入口、启用开关、扩展 ID 和回退方法见[服务说明](packages/telegram/README.md)及[侧栏使用说明](packages/sidepanel/README.md)。本机工作台与日常 Chrome 已同步更新，见[正式联调记录](docs/superpowers/plans/2026-12-16-independent-market-deployment.md)。

## 双端代币详情 V1.1.0

[开发计划](docs/superpowers/plans/2026-12-16-token-data.SPACE.md) · [验收及未测范围](docs/superpowers/plans/2026-12-16-token-data-verification.md)

工作台和侧栏共用发行阶段、持币地址和 5 分钟、1 小时买卖数据。本机已切换，[正式联调记录与回退说明](docs/superpowers/plans/2026-12-16-token-data-deployment.md)列出了实测范围。

## 统一工作台

[雷达首页](http://127.0.0.1:3766/#home) · [实时信号](http://127.0.0.1:3766/#stream) · [重点追踪](http://127.0.0.1:3766/#focus) · [群聊管理](http://127.0.0.1:3766/#groups) · [系统设置](http://127.0.0.1:3766/#settings)

[SPACE 开发计划](docs/superpowers/plans/2026-12-16-meme-radar-workbench.SPACE.md) · [工作台验收记录](docs/superpowers/plans/2026-12-16-workbench-verification.md) · [早期三榜示例](docs/三榜验收/README.md)

首页固定以热度榜为主，可切换 5 分钟、15 分钟和 1 小时。实时信号展示近一小时的逐条记录，可合并同一代币。主题与看板偏好保存在当前浏览器。

[热度榜、飙升榜、首次发现与真实首页开发规格](docs/Meme雷达-V1.0-三榜与真实首页开发规格.md) · 已实现，真实多群及新消息时延仍待验证。包含计分示例、SQLite 迁移、接口、V2.2 页面接入和 15 项验收场景。

[V1.0.1 行情校验与 Debot 联动](docs/行情校验与Debot联动.md) · 选池和异常报价处理以此为准。

[代币行情数据接入开发规格](docs/Meme雷达-V1.0-代币行情数据接入开发规格.md) · 数字行情与首笔报价对比已接入。真实多群首见采样及端到端时延待验证。

[重点人员追踪与共同提及开发计划](docs/superpowers/plans/2026-12-15-focus-tracking.md) · [打开重点追踪](http://127.0.0.1:3766/focus) · [验收记录与合成示例](docs/重点追踪验收/README.md)。已接入本机，真实多人触发与延迟待验。

[Chrome 侧栏真实联动开发计划](docs/superpowers/plans/2026-12-15-chrome-sidepanel.md) · [安装说明](packages/sidepanel/README.md) · [验收记录](docs/Chrome侧栏验收/README.md)。新版已接入本机数据，已在日常 Chrome 验证 Solana 代币的 GMGN 站内切换、DEX Screener 跨站跟随和锁定解锁。

## Telegram 机器人接入

Mac 本机双击 [启动机器人接入.command](启动机器人接入.command)，或在安装依赖后运行 `bun run telegram`。在[系统设置](http://127.0.0.1:3766/#settings)接入专用机器人，在群聊管理里选择监控范围。打开[实时信号](http://127.0.0.1:3766/#stream)查看链上校验、主池行情和提及来源。详见[接入与验证说明](packages/telegram/README.md)。本机接入页与下方模拟热榜独立运行。

## 快速体验

1. 下载并解压仓库，双击打开 [双模式预览.html](双模式预览.html)，用示例数据体验看板和侧栏切换。
2. 要体验真实网页联动，在 Chrome 的 `chrome://extensions/` 开启开发者模式，点击「加载已解压的扩展程序」，选择 [Meme雷达-插件演示](Meme雷达-插件演示/)。
3. 参考[双模式使用说明](双模式使用说明.md)测试 GMGN 和 DEX Screener 页面联动。侧栏演示中的群聊热度不代表真实 Telegram 统计。

## 开发资料

- [早期实现方案（历史参考）](TG群聊CA热度面板-实现方案.md)
- [预览源码](预览源码/) 和 [提及记录示例](提及记录示例.json)
- [本机验证源码](本机验证/源码/) 和 [使用说明](本机验证/使用说明.md)。仓库不包含编译好的应用、验证进度或登录数据。

[链上内盘数据与验收](docs/链上内盘数据.md) · Four.meme、Pump.fun 发行进度和实际储备。

[新币行情覆盖与验收](docs/新币行情覆盖.md) · 发行进度、聚合参考报价、首分钟复查及主池切换。
