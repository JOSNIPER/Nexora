# 第三方项目许可证核查（LICENSE_AUDIT）

核查日期以本文件落档时为准。结论：本项目不直接合并任何参考项目的代码；参考仅限功能研究与思路借鉴。下表为逐项已核实结论。

| 项目 | 许可证（已核实） | 是否复用代码 | 说明 |
| --- | --- | --- | --- |
| Flip for X（alchaincyf/flip-for-x） | MIT | 否（本项目代码自写） | MIT 允许复用、修改与商用，条件是保留版权声明与许可证文本。若将来复用其代码，必须保留其声明。本项目复用的是其多供应商配置思路，不复制代码。 |
| Immersive Translate（immersive-translate/immersive-translate） | 现行版本为非自由许可证，历史版本曾涉及 AGPL 争议 | 否 | 只研究其功能、用户体验与适用场景，不复用任何代码，避免许可证不确定性传染本项目。 |
| Cat Catch 猫抓（xifangczy/cat-catch） | GPL-3.0 | 否 | 只研究媒体嗅探思路。GPL-3.0 具有传染性：复用其代码将使整个项目须以 GPL-3.0 发布，故不复用代码。 |
| yt-dlp（yt-dlp/yt-dlp） | 源码为 Unlicense；但其发行二进制捆绑了 GPL 组件（如 ffmpeg 等外部件随发行版分发时的情形） | 否 | 除许可证因素外，yt-dlp 是 Python CLI，技术上无法嵌入浏览器扩展（见 TECHNICAL_PLAN.md 第 5.2 节）。仅作能力边界参考；本地伴侣等桥接方案已取消，不做。 |
| mux.js（videojs/mux.js）7.0.0 | Apache-2.0 | 已移除 | v0.1.11 曾 vendored 用于 TS→MP4 转封装；v0.1.17 起视频下载整体交给 Mister Download Manager，本文件与 HLS 合成代码一并删除。 |
| Obsidian Clipper（obsidianmd/obsidian-clipper） | MIT | 已移除 | v0.1.16 曾按其功能形态自写剪藏集成；v0.1.17 按用户要求整体移除，剪藏改为直接下载 MD 文件，相关模块已删除。 |
| Mister Download Manager（anefzaoui/misterdownloadmanager） | GPL-3.0 | 否（仅调用公开接口） | v0.1.17 集成：不使用其任何代码，只调用它文档化的远程控制 HTTPS API（POST /api/pair 配对、POST /api/add 交页面地址），与其官方扩展的远程模式同路。MDM 本体由用户自行安装。 |

## 处理原则

- 在使用、集成、修改或复用任何第三方代码之前，先确认：实际许可证、商业使用与再分发条件、修改及衍生作品的许可证义务、第三方依赖的许可证、必须保留的版权声明、与目标发布渠道的兼容性。
- 不默认开源项目可以自由合并或商用； copyleft（GPL / AGPL）代码默认不进入本项目。
- 后续若引入新的第三方库，在本文件追加一行核查记录后再合入。
- 本项目自身以 MIT 发布，见根目录 `LICENSE`。

- 2026-11-29（v0.1.7）：翻译引擎 v2 的架构（块级单元、[[L]] 链接占位符、@@ 批量协议、克隆渲染、骨架缓存）与批量协议提示词借鉴自 flip-for-x（MIT），代码为本项目自行实现，已在此与源码注释中注明来源。
- 2026-11-29（v0.1.11）：翻译提示词按用户要求改编自 flip-for-x 的 READ_SYSTEM（MIT）：母语化风格规则（中文输出的术语保留英文、全角标点、中英文间不加空格；俚语按意思译）、输入头回抄容错、末尾提醒 trailer 与泄漏剥离均取自其设计；已按 Nexora 的通用网页场景改写，并去掉其 X 专用辱骂判定（BLOCK）。改编点在 providers.js 注释中注明。
- 2026-11-29（v0.1.11）：引入 mux.js 7.0.0（Apache-2.0）原文件至 `src/vendor/mux.min.js`，仅用于 TS→MP4 转封装。
