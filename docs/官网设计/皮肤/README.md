# Meme 雷达 · 界面皮肤与版本对照

V2.1.2 在未绑定时也可以从工作台和 Chrome 侧栏的皮肤菜单双向切换。当前标签需打开同版本工作台。未绑定选择随页面刷新重置，不保存到账号。绑定后沿用原有偏好。两端热度榜和信号流共用代币头像、链标签、合约入口与复制按钮。详见[本机验收说明](../../本机V2发布.md)。

下表保留此前版本的本机内存演示和独立 Chromium 侧栏实拍截图。点击表格中的图片可查看原图。榜单、账户和时间均为模拟数据。

| 页面 | 雷达猫 | 科技蓝 | 暗色雷达 |
| --- | --- | --- | --- |
| 官网 | [![雷达猫官网](cat-site-1440.png)](cat-site-1440.png) | [![科技蓝官网](blue-site-1440.png)](blue-site-1440.png) | [![暗色雷达官网](scope-site-1440.png)](scope-site-1440.png) |
| 工作台 | [![雷达猫工作台](cat-desk-1440.png)](cat-desk-1440.png) | [![科技蓝工作台](blue-desk-1440.png)](blue-desk-1440.png) | [![暗色雷达工作台](scope-desk-1440.png)](scope-desk-1440.png) |
| 管理后台 | [![雷达猫后台](cat-admin-1440.png)](cat-admin-1440.png) | [![科技蓝后台](blue-admin-1440.png)](blue-admin-1440.png) | [![暗色雷达后台](scope-admin-1440.png)](scope-admin-1440.png) |
| Chrome 侧栏 | [![雷达猫侧栏](cat-panel.png)](cat-panel.png) | [![科技蓝侧栏](blue-panel.png)](blue-panel.png) | [![暗色雷达侧栏](scope-panel.png)](scope-panel.png) |
| 手机工作台 | [![雷达猫手机](cat-desk-390.png)](cat-desk-390.png) | [![科技蓝手机](blue-desk-390.png)](blue-desk-390.png) | [![暗色雷达手机](scope-desk-390.png)](scope-desk-390.png) |

[登录页](login-1440.png) · [皮肤菜单](scope-picker-390.png) · [实时信号](scope-feed-1440.png) · [原始设计依据](../官网设计说明.md)

## 体验路径

1. 在根目录安装锁定版本的依赖，双击 [启动官网预览.command](../../../启动官网预览.command)，或运行根目录 README 中的演示命令。
2. 在右上角选择 [雷达猫](http://127.0.0.1:4386/site/cat.html)、[科技蓝](http://127.0.0.1:4386/site/blue.html) 或 [暗色雷达](http://127.0.0.1:4386/site/scope.html)。点击「进入工作台」并选择模拟用户「陆遥」。可通过官网页脚进入 [管理后台](http://127.0.0.1:4386/admin)。
3. 工作台右上角可固定皮肤。想恢复入口的配色时选择「跟随官网」。经典浅色和经典深色使用与侧栏一致的主题色。日月按钮直接切到经典浅深色。系统设置也保留皮肤选项。
4. 在工作台或 Chrome 侧栏手动选择后，同一账号通过原有偏好接口同步。更改管理后台皮肤只影响当前浏览器的后台。交易页弹窗按链色和站点配置独立显示。

## 保存与兼容规则

| 场景 | 行为 |
| --- | --- |
| 无已保存偏好 | 使用 `auto`。入口通过 `?skin=cat`、`?skin=blue` 或 `?skin=scope` 传递。直接打开和无效参数返回雷达猫。仅访问页面不会写账号偏好 |
| 账号偏好 | `/api/v2/preferences` 的 `prefs.theme` 支持 `auto / cat / blue / scope / light / dark`。保留旧值，修改时使用版本号，冲突需重读。仅切换皮肤时只提交主题字段 |
| 已绑定插件跟随 | 读取当前已获权限的同源官网或工作台入口。没有有效入口时使用雷达猫。手动指定皮肤后跨站保留。不新增插件权限 |
| 管理后台 | 选择保存在当前站点的浏览器本地存储中。存储不可用时仍可在当前页切换 |
| 身份与交易 | 入口参数只控制显示，沿用现有登录、授权、会员和弹窗逻辑。登录回跳只暂存皮肤代号。未接触真实账号和资金 |

## 开发与复验

- [共用配色和选择菜单](../../../packages/v2/web/site/palette.css) 与 [各端组件](../../../packages/v2/web/skins.css) 分开维护。三套官网沿用原有布局。雷达猫插画用于官网和登录引导，数据页采用同一标志与配色。
- [浏览器逻辑](../../../packages/v2/web/skins.js) · [偏好读写](../../../packages/v2/access.js) · [跨端验收](../../../packages/v2/skins-e2e.mjs) · [偏好单测](../../../packages/v2/workbench.test.js)。
- 在 `packages/v2` 下配置本机 `PLAYWRIGHT_CORE` 模块路径、`TEST_CHROME` 可执行文件路径，执行 `bun --no-env-file panel-e2e.mjs --demo --skins`。可指定 `OUT` 留存截图。测试使用临时扩展和内存数据库，仅允许本机回环连接。覆盖三版跳转、无效入口、模拟回跳、跨端保存、后台独立、窄屏、主题颜色和页面脚本错误。
- 截图为 Chromium 视口及原生侧栏验证。未部署、未升级日常 Chrome。真实 Telegram 登录回跳、其他浏览器和手机真机仍需在相应环境复验。
