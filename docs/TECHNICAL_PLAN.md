# Nexora 技术方案与开发计划

## 1. 总体架构（Manifest V3）

- 平台：Chromium Manifest V3，目标 Chrome / Edge。
- 构建：无构建步骤，原生 JavaScript ES 模块，与 flip-for-x 项目风格一致。
- 国际化：`_locales/zh_CN`、`_locales/en`，`manifest.json` 设 `default_locale: en`。
- 组成：
  - `src/background.js`：Service Worker（`type: module`），消息路由、功能注册表、右键菜单、下载汇总。
  - `src/content/content.js`：页面入口，按设置动态启用各功能模块，`MutationObserver` 处理动态内容。
  - `src/core/settings.js`：设置默认值与 `chrome.storage` 读写。
  - `src/core/i18n.js`：`chrome.i18n` 的薄封装，无扩展环境时回退为键名。
  - `src/features/<feature>/`：每项功能一个独立目录。
  - `src/ui/`：Popup 与 Options 页。

### Content Script 的模块加载方案（可真实加载）

Manifest V3 的 `content_scripts` 不支持静态 ESM `import`，也没有 `type: module` 字段。因此：

- `src/content/content.js` 写成**无静态 import / export 的单文件**，作为普通脚本注入；
- 它在运行时用 `import(chrome.runtime.getURL('src/features/...'))` 动态加载扩展内模块；
- 被动态加载的路径必须列入 `manifest.json` 的 `web_accessible_resources`（本项目已声明 `src/core/*.js` 与 `src/features/*/*.js`，匹配 http/https）；
- 动态加载逐个包裹 `try/catch`，单个模块加载失败只跳过该功能。

其余上下文（Service Worker、Popup、Options）均可直接使用原生 ESM：Service Worker 在 manifest 中声明 `"type": "module"`，页面用 `<script type="module">`。

## 2. 模块隔离原则

- 每项功能独立目录、独立模块、独立开关（`settings.features.<name>`）。
- 每个功能的初始化、消息 handler、动态加载均包裹 `try/catch`，异常只记录并跳过该功能。
- 功能之间不共享可变状态；共享能力只经 `src/core/`（设置、i18n）与 background 消息路由。
- 样式使用功能前缀类名，避免与页面及彼此冲突；倍速 OSD、翻译节点等均带 `data-nexora-*` 标记。

## 3. 权限最小化清单

常驻 `permissions`（仅以下五项）：

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存设置、隐藏规则、倍速等 |
| `activeTab` | 用户主动触发时访问当前标签页 |
| `scripting` | 按需注入功能脚本 |
| `downloads` | 剪藏导出、截图与媒体下载 |
| `contextMenus` | 右键菜单入口 |

站点访问不常驻授予：`optional_host_permissions: ["https://*/*", "http://*/*"]`，在用户启用需要跨站读取的功能时再申请。`content_scripts` 仅匹配 `http://*/*`、`https://*/*` 并注入核心入口。不申请 `tabs`、`history`、`cookies`、`webRequest` 等与当前功能无关的权限；Phase 3 若需更深的网络嗅探，再单独评估并说明新增权限的必要性。

API Key 仅存 `chrome.storage.local`，不上传、不写入文件；调用第三方 AI 服务前在界面上明示将发送的内容范围。

## 4. 分阶段计划

### Phase 0 — 骨架（本阶段）

工程结构、manifest、i18n、设置系统、Popup / Options、消息路由、纯逻辑模块与冒烟测试。各功能的真实可用 / 占位状态见各模块与交付说明，不把占位描述为已实现。

### Phase 1 — 翻译 + 倍速 + 截图 + 隐藏

- 翻译：文本节点收集与跳过规则、对照 / 覆盖双模式、BYOK 供应商接口接入与分批请求、动态内容增量翻译。
- 倍速：快捷键、OSD、多播放器与动态加载适配（骨架已含核心逻辑，本阶段做站点兼容验证）。
- 截图：原始分辨率 PNG 导出（骨架已实现核心路径），补平台兼容与失败提示验证。
- 隐藏：点选模式、按域名规则、规则管理（骨架已含核心逻辑），补动态加载下的规则重应用。

### Phase 2 — 剪藏导出 + AI 总结

- 正文提取器完善：文本密度选主节点，保留标题层级、段落、列表、表格、图片、链接与来源信息。
- 导出：HTML 与 Markdown（骨架已可下载）；PDF 走打印通道落地；DOCX 引入库待评估（见第 5 节）。
- AI 总结：同一 BYOK 接口，分段总结再合并，提取完整性标注。

### Phase 3 — 媒体嗅探下载 + Obsidian

- 媒体嗅探：标签扫描 + Performance 条目（骨架已含），评估是否需要更深的网络层识别及相应权限。
- 下载：`chrome.downloads` 任务管理与进度；可选本地伴侣（Native Messaging）方案再评估（见第 5 节）。
- Obsidian：`obsidian://` URI + 本地文件夹导出落地；本地桥方案再评估（见第 5 节）。

## 5. 可行性边界（逐项）

### 5.1 视频帧截图

- 实现路径：把 `video` 绘制到尺寸为 `videoWidth × videoHeight` 的 canvas，再导出 PNG，可得到原始分辨率而非播放器显示尺寸。
- 限制：跨域视频未做 CORS 授权时 canvas 会被污染，`toBlob` / `toDataURL` 抛 `SecurityError`；EME / DRM 保护的视频绘制结果可能为黑屏或直接失败。
- 要求：捕获异常时必须明确报错（如「受跨域或 DRM 保护限制，无法获取原始画面」），**不得假装成功**，不得把黑屏图当作截图交付。

### 5.2 yt-dlp 与浏览器扩展

- yt-dlp 是 Python CLI，**不能嵌入浏览器扩展**运行，扩展沙箱内没有 Python 运行时与文件系统能力。
- 可行替代：可选的本地伴侣程序 + Native Messaging，由用户在本机另行安装 yt-dlp 与伴侣程序，扩展只负责传递任务与展示状态。该方案增加安装成本与审核 / 维护负担，**Phase 3 再评估**，不作为扩展本体能力承诺。
- 扩展本体只做页面内可达媒体资源的识别与 `chrome.downloads` 下载；不处理 DRM、不绕过访问控制。

### 5.3 Obsidian 集成

- 优先方案：`obsidian://` URI 打开 / 新建笔记 + 导出 Markdown 到本地文件夹（用户自行指定为 vault 的 clipping 文件夹）。
- Obsidian MCP 是运行在本机的 MCP 服务，**浏览器扩展不能直接调用 MCP**（扩展无权任意连接本地服务、也无 MCP 客户端通道）；如需直连，必须另做本地桥（Native Messaging 或本地 HTTP 服务），涉及额外安装与权限，Phase 3 评估。
- 导入内容保留 Markdown、图片链接、原文链接、来源信息与 frontmatter 元数据。

### 5.4 PDF 与 DOCX 导出

- PDF：走打印通道——生成干净的排版页后调用 `window.print()`，由用户在打印对话框中选「另存为 PDF」。不引入服务端渲染。
- DOCX：扩展内生成 DOCX 需要引入打包库（如 docx / html-docx 类库），体积与许可证需评估，**Phase 2 待评估**；骨架阶段只保留接口并明确标注未实现，不提供假导出。

### 5.5 A / S / D 快捷键决策

PRD 原文 A 与 D 均为「增加 0.1 倍」系笔误，S 的表述也有歧义。定版如下：

- A：速度 **-0.1**
- D：速度 **+0.1**
- S：在 **1.0 与上一次设定的速度之间切换**
- 速度范围钳制在 0.1–4.0，结果保留一位小数避免浮点误差。
- 快捷键**全部可自定义**（Options 页修改，存入设置）。
- 在输入框、文本域、`contentEditable` 编辑区内**自动禁用**，不影响正常打字；与页面已有快捷键冲突时以可自定义键位让用户避让。

### 5.6 网页全文提取的完整性

正文提取是启发式算法：懒加载、分页、付费墙、强脚本渲染的页面可能提取不全。提取器会给出完整性信号（如正文过短、主节点置信度低）；AI 总结与剪藏在提取不完整时必须明确标注「内容可能不完整」，不得将部分内容总结伪装成全文总结。

### 5.7 翻译供应商

采用 OpenAI 兼容接口的 BYOK（Bring Your Own Key）结构：用户自备 `baseURL`、`apiKey`、`model`，可配置多个供应商并切换——复用的是用户在 flip-for-x 中已验证的多供应商思路，代码全部自写（见 LICENSE_AUDIT.md）。无 Key 时功能明确提示「未配置」，不发请求、不假装翻译。语言自动检测在骨架阶段为占位（优先用页面 `lang` 属性与目标语言设置），完整检测在 Phase 1 接入。

## 6. 测试

`node --test tests/` 运行纯逻辑冒烟测试：正文提取（HTML → 结构）、Markdown 转换、CSS selector 生成、倍速计算。纯逻辑从 DOM / chrome API 中抽离，可被 Node 直接 `import`，以便无浏览器环境下验证。
