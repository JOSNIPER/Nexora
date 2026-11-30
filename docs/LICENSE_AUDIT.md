# 第三方项目许可证核查（LICENSE_AUDIT）

核查日期以本文件落档时为准。下表为逐项已核实结论。

| 项目 | 许可证（已核实） | 是否复用代码 | 说明 |
| --- | --- | --- | --- |
| Flip for X（alchaincyf/flip-for-x） | MIT | 架构与提示词改编（代码为本项目实现） | 翻译引擎 v2 的架构（块级单元、[[L]] 链接占位符、@@ 批量协议、克隆渲染、骨架缓存）、批量协议提示词（改编自其 READ_SYSTEM：母语化风格规则、俚语按意思译、输入头回抄容错、末尾提醒 trailer 与泄漏剥离）、多供应商思路、简繁本地转换思路、Google gtx 无 Key 兜底与谩骂判定（BLOCK）均改编自该项目。MIT 允许复用、修改与商用，条件是保留版权声明与许可证文本；来源已在源码注释（translate.js、providers.js）与本文件中注明。 |
| Immersive Translate（immersive-translate/immersive-translate） | 现行版本为非自由许可证，历史版本曾涉及 AGPL 争议 | 否 | 只研究其功能、用户体验与适用场景，不复用任何代码，避免许可证不确定性传染本项目。 |
| Cat Catch 猫抓（xifangczy/cat-catch） | GPL-3.0 | 否 | 只研究媒体嗅探思路；v0.1.29 按其功能形态（资源列表、条目详情、批量下载、媒体控制）自行实现，未复用代码。GPL-3.0 具有传染性：复用其代码将使整个项目须以 GPL-3.0 发布，故不复用代码。 |
| yt-dlp（yt-dlp/yt-dlp） | 源码为 Unlicense；但其发行二进制捆绑了 GPL 组件（如 ffmpeg 等外部件随发行版分发时的情形） | 否 | 除许可证因素外，yt-dlp 是 Python CLI，技术上无法嵌入浏览器扩展。仅作能力边界参考；视频下载功能已于 v0.1.18 整体删除。 |
| mux.js（videojs/mux.js）7.0.3 | Apache-2.0 | 是（vendored） | v0.1.11 曾 vendored 7.0.0 用于 TS→MP4 转封装，v0.1.17 随视频下载代码删除；v0.1.29 随 HLS 合并下载重新引入 7.0.3 至 `src/vendor/mux.min.js`，许可证全文见 `src/vendor/MUX-LICENSE.txt`，文件头保留其 Apache-2.0 banner。 |
| Obsidian Clipper（obsidianmd/obsidian-clipper） | MIT | 已移除 | v0.1.16 曾按其功能形态自写剪藏集成；v0.1.17 按用户要求整体移除，改为直接下载 MD 文件。 |
| Mister Download Manager（anefzaoui/misterdownloadmanager） | GPL-3.0 | 否（曾仅调用公开接口） | v0.1.17 曾集成其远程控制 HTTPS API（POST /api/pair、POST /api/add）；v0.1.18 按用户要求删除视频下载功能，集成一并移除。 |

## 处理原则

- 在使用、集成、修改或复用任何第三方代码之前，先确认：实际许可证、商业使用与再分发条件、修改及衍生作品的许可证义务、第三方依赖的许可证、必须保留的版权声明、与目标发布渠道的兼容性。
- 不默认开源项目可以自由合并或商用；copyleft（GPL / AGPL）代码默认不进入本项目。
- 后续若引入新的第三方库，在本文件追加一行核查记录后再合入。
- 本项目自身以 MIT 发布，见根目录 `LICENSE`。

## 变更记录

- 2026-11-29（v0.1.7）：翻译引擎 v2 架构与批量协议改编自 flip-for-x（MIT），见上表。
- 2026-11-29（v0.1.11）：翻译提示词改编自 flip-for-x 的 READ_SYSTEM（MIT）；引入 mux.js 7.0.0（Apache-2.0）至 `src/vendor/mux.min.js`（已于 v0.1.17 删除）。
- 2026-11-30（v0.1.21）：全仓按现行需求重写为最小实现，无新增第三方依赖；flip-for-x 的署名与改编说明保留如上。
- 2026-11-30（v0.1.29）：按猫抓功能形态自行实现媒体列表/下载/控制（未复用其 GPL-3.0 代码）；重新引入 mux.js 7.0.3（Apache-2.0）至 `src/vendor/` 并附许可证全文。
