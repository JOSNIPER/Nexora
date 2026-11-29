# Nexora

Chromium Manifest V3 浏览器扩展，提供网页翻译、AI 内容处理、网页剪藏、视频播放增强、网页元素管理和媒体资源识别等能力。面向 Chrome / Edge，无构建步骤，使用原生 JavaScript ES 模块。

## 功能

- 网页翻译：对照 / 覆盖两种模式，自动识别原文语言，用户可设置默认目标语言并手动切换。
- AI 内容处理：全文提取、结构化总结；提取不完整时会明确标注，不以部分内容冒充全文。
- 剪藏与导出：导出 HTML、Markdown（PDF / DOCX 不做）。
- 网页保存：整页或选中文字直接下载为 Markdown 文件。
- 视频下载：点视频进度条上的按钮，把页面交给 Mister Download Manager 下载（需先在设置里与它配对）。
- 视频倍速：快捷键控制播放速度，默认 A 减小、D 增加、S 在 1.0 与上次速度间切换，键位可自定义。
- 视频帧截图：按视频原始分辨率（`videoWidth` × `videoHeight`）导出 PNG，受跨域 / DRM 限制时明确报错。
- 网页元素隐藏：点选隐藏指定元素，规则按域名保存，可恢复与管理。
- 媒体资源识别：识别页面中的视频、音频与流媒体资源并提供下载入口；不处理 DRM 或其他受保护内容。

各功能为独立模块，带独立开关，单个模块异常不影响其他功能。

## 开发与加载

要求：Chrome 或 Edge（支持 Manifest V3），Node.js 仅用于运行测试，无运行时依赖。

```bash
node --test tests/
```

本地加载：

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓库根目录。
4. 在扩展详情中打开「选项」页配置翻译 / AI 供应商与 API Key（可选，未配置时相关功能会明确提示）。

## 技术介绍

- Manifest V3，`background` 为 `type: module` 的 Service Worker。
- Content Script 入口为无静态 `import` 的单文件，通过 `chrome.runtime.getURL()` + 动态 `import()` 加载扩展内模块，并声明在 `web_accessible_resources` 中；其余代码为原生 ES 模块。
- 权限最小化：常驻权限仅 `storage`、`activeTab`、`scripting`、`downloads`、`contextMenus`；站点访问为 `optional_host_permissions`，按需申请。
- 设置保存在 `chrome.storage`；API Key 仅保存在本机 `chrome.storage.local`。
- 国际化：`_locales/zh_CN` 与 `_locales/en`。
- 模块隔离：每项功能独立目录、独立开关，消息处理与初始化均包裹 `try/catch`。

详细设计见 [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md)，需求见 [docs/PRD.md](docs/PRD.md)，界面设计规范见 [docs/DESIGN.md](docs/DESIGN.md)。

## 参考项目与许可证

参考项目仅用于功能研究，未复用其代码：

- Flip for X、Immersive Translate：翻译功能与体验参考。
- Cat Catch（猫抓）、yt-dlp：媒体资源识别与下载能力边界参考。

各参考项目的许可证核查结论见 [docs/LICENSE_AUDIT.md](docs/LICENSE_AUDIT.md)。

本项目许可证：MIT，见 [LICENSE](LICENSE)。
