# Nexora

Chromium Manifest V3 浏览器扩展：网页翻译、视频倍速与帧截图、元素隐藏、媒体嗅探。面向 Chrome / Edge，无构建步骤，原生 JavaScript ES 模块，全部功能常开（没有功能开关）。

## 功能

- 网页翻译：块级单元翻译，译文直接替换原文显示（原文保留，一键还原）。引擎二选一——Google 免费翻译（无 Key，默认）或自配的 AI 供应商链（按顺序故障顶替，每家可单独测试连接）。逐单元方向判定（外文→目标语言 / 目标语言→外文），简繁之间走本地转换不调模型；可屏蔽谩骂内容（仅 AI 引擎）；有不翻译名单与本站自动翻译（新内容自动翻；X 的截断长帖会先自动展开再翻全文）；可穿透开放的 Shadow DOM，Reddit 等组件化站点的正文也能翻；翻译快捷键的修饰键（Alt/Ctrl/Shift）与按键都可自定义；输入框可右键翻译。
- 视频倍速：A 减速、D 加速、S 在 1.0 与上次速度间切换（每步 0.1），键位可在设置页改。
- 视频帧截图：只在有正经视频的播放器上注入截图按钮（氛围背景、隐藏或小尺寸视频不挂）；按视频原始分辨率（`videoWidth` × `videoHeight`）存 PNG，受跨域 / DRM 限制时明确报错。
- 元素隐藏：点选隐藏，规则按域名存在本机；设置页可开通用预设规则、可查看与清空全部规则。
- 媒体嗅探：统计当前页的视频 / 音频 / 流媒体资源数量（面板顶部计数，不提供下载）；不处理 DRM 或其他受保护内容。

面板是独立悬浮窗（单页布局）：点工具栏图标或按 Alt+N 开关，位置与大小会记住，重开回到原处。

## 开发与加载

要求：Chrome 或 Edge（支持 Manifest V3）；Node.js 仅用于运行测试，无运行时依赖。

```bash
node --test tests/*.test.mjs
```

本地加载：

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓库根目录。
4. （可选）在扩展的「选项」页配置 AI 供应商与 API Key；不配也能用 Google 免费引擎翻译。

## 技术介绍

- Manifest V3，`background` 为 `type: module` 的 Service Worker，负责消息路由、设置存取、媒体计数、悬浮窗与右键菜单。
- Content Script 入口为无静态 `import` 的单文件，通过 `chrome.runtime.getURL()` + 动态 `import()` 加载扩展内模块，模块路径声明在 `web_accessible_resources` 中。
- 翻译渲染：译文用克隆顶替原文并隐藏原文，布局中始终只有一个元素，不会挤动宿主的 flex/grid 排版；克隆保留原文的 slot 等属性，组件化站点的投影不受影响。关掉翻译时精确恢复原 DOM（含原 inline 样式），不留残迹。翻译进行中，原文末尾有加载圈提示；译文落地后带一个浅灰小标识「译」。
- 权限：`storage`、`activeTab`、`scripting`、`contextMenus`、`webRequest`，加 `http://*/*`、`https://*/*` 站点权限（内容脚本与网络层媒体捕获需要）。
- 设置保存在本机 `chrome.storage.local`；API Key 只存本机，不经过任何服务器。
- 国际化：`_locales/zh_CN` 与 `_locales/en`（扩展名与描述）。
- 模块隔离：每项功能独立目录，初始化与消息处理均包裹 `try/catch`，单个模块异常不影响其他功能。

## 参考项目与许可证

- 翻译引擎的架构（块级单元、[[L]] 令牌、@@ 批量协议、骨架缓存）与批量提示词改编自 Flip for X（MIT），详见 [docs/LICENSE_AUDIT.md](docs/LICENSE_AUDIT.md)。
- Immersive Translate、Cat Catch（猫抓）仅作功能研究，未复用代码。

本项目许可证：MIT，见 [LICENSE](LICENSE)。
