# Nexora 技术方案与开发计划

> 现行范围以 PRD 顶部「现行范围（2026-11-30 修订）」为准；本文中总结、剪藏、Obsidian、媒体下载等章节为历史记录，对应代码已删除。
>
> 2026-11-30 真机（Edge）压力测试后的两处架构定版：①对照（bilingual）模式译文改为包进原文元素内部的块级子元素，不再用同级克隆——同级克隆会成为 flex/grid 的新成员，把面包屑、导航、表格行挤爆；覆盖（replace）模式仍用同级克隆顶替（原文隐藏，布局中只有一个元素）。②面板与背景向内容脚本发消息带「接收端不存在」重试（重型页面内容脚本注册晚，首发消息易丢）。
>
> v0.1.44（2026-12-02）：B 站按钮位置真机仍不对（v0.1.43 只在静态夹具上成立）：B 站播放器会在初始化/切清晰度时重排控制条，把外来按钮挤到后面。改位置强制——每遍扫描核对哔哩哔哩按钮是否紧贴清晰度正前方，不在就挪回去，播放器再重排也会被下一遍扫描纠正（夹具模拟重排后复验自动归位）。另处理用户贴的 YouTube 控制台：模块动态加载偶发被浏览器以 WAR 不匹配拒掉（Unsafe attempt，页面启动瞬间），load() 加 600ms 后重试一次自恢复；TierFlow 的 20s 超时日志是故障顶替在工作（供应商挂死→超时→切下一家），非新故障。B 站/YouTube 云端均被反爬挡死，真机结论待用户。测试 110/110。
> v0.1.43（2026-12-02）：两项用户指定。①B 站截图按钮放清晰度前面：哔哩哔哩分支改锚 .bpx-player-ctrl-quality 元素本身、插到它前面（此前插右侧组首，到不了清晰度前面，真机截图里落在音量与设置之间）。②全屏里按钮与控制条严格同步：xgplayer 绝对定位路径改把按钮挂进控制条本体（坐标按条矩形算），条淡出/隐藏时按钮作为子元素同进同出（此前挂在最近已定位祖先上，条隐藏了按钮还独自留着）；另加扫描自愈——播放器重建控制条把按钮连带销毁时（全屏切清晰度等），旧逻辑因 video 上的已挂载标记在而永不补挂、按钮永久消失，现扫描时核对标记与按钮存活状态、缺失即清标记重挂。夹具复验：B 站按钮紧贴清晰度前一位；抖音双布局按钮均在条内、条 visibility:hidden 时按钮同步 hidden、手动销毁按钮后下一遍扫描自动补回。测试 110/110。
> v0.1.42（2026-12-02）：v0.1.41 在抖音真机上按钮落到最左与播放键重叠（用户截图实报）：抖音控制条的子元素是各自定位的布局，把按钮塞进条的流里它停在左上角。改以全屏按钮为锚放右侧：流式布局时作全屏的左邻兄弟插入；全屏为绝对定位时按钮进同一坐标系（最近已定位祖先），按全屏的矩形算 right/top 贴其左侧、尺寸跟随。两种布局各建夹具复验：均在全屏左邻、同高、不与播放键重叠。测试 110/110。
> v0.1.41（2026-12-02）：截图按钮嵌入进度条（用户抖音实报：通用悬浮落在右侧操作栏上）：新增 xgplayer 已知播放器分支（抖音等字节系）——按钮作为子元素嵌进 .xgplayer-controls 控制条、插在全屏按钮之前，40×40 与原生按钮同尺寸，随控制条一起淡入淡出；类名失效时以「根内底部、全宽、多子元素」几何特征兜底找条。isButtonWorthy 的已知播放器名单同步加 xgplayer（否则 muted+loop 的信息流视频会被氛围守卫提前杀掉、分支根本走不到）。云端抖音被反爬挡住无页面，结构按 xgplayer 公开 DOM 建夹具复验：按钮在条内、全屏前一位、static 在流布局。测试 110/110。
> v0.1.40（2026-12-01）：倍速提示标全屏不显示：OSD 原挂 documentElement，全屏时浏览器只渲染全屏元素子树、被整体挡掉。改挂全屏元素（osdHost：全屏元素非裸 video 时用它），每次显示时按当前全屏状态迁位，并监听 fullscreenchange 把正显示的 OSD 迁进/迁出。Edge 真实全屏复验：OSD 位于全屏容器内、可见。测试 109/109。
> v0.1.39（2026-12-01）：用户在 X 实报仍不能用：截图里排最前的 4 条「视频」是 749B/842B 的 mp4——X 给的占位/预览小文件，被按类型排成首选，下完自然播不了，真正的视频是下面的 m3u8 主列表。修：已知体积 <20KB 的「完整视频/音频」判定为体积异常——排序降到播放列表之后、副行标注「体积异常小，可能不是完整视频」、点下载先警告（点明完整版在列表里）确认才下；体积未知、落盘后才发现 <20KB 的在状态里提示。Edge 用 749B 桩文件复验：排序在列表之后、首点零下载。测试 109/109。
> v0.1.38（2026-12-01）：用户实报三连修。①嗅探列表认不出谁是谁 + 下载全是播不了的假文件：列表头加构成汇总（完整视频/音频/播放列表/分段各几个）；分段行副行明示「分段不能单独播放」，点下载先警告、确认才下；m3u8 展开区异步探测（档数/清晰度/分片数/总时长/加密类型）；直链下载改为本页 fetch 校验后落盘——HTTP 错误或返回 HTML（防盗链/登录页）直接报错不存文件，>300MB 才走浏览器直下。合并产物经 ffprobe 复核本身无问题（h264+aac、时长正确），坏文件来自裸直下与分段误下。②侧边栏每开新页重翻：单元译文缓存持久化到 storage.local（nexoraTxCacheV1，键含引擎/目标/简繁/屏蔽位，2000 条 FIFO、写入节流 1.5s），内容脚本启动先注水——Edge 实测杀掉 AI 服务后整页仍靠缓存全译。③下滑新内容不翻、圈残留、手动没动静（X 截图满屏圈）：根因是 v0.1.36 中转路径漏了超时赛跑——callChatModel 直连有 20s 超时，中转分支直接 return 无赛跑，sendMessage 在 SW 被杀/响应丢失时永不 settle，整批连同运行标志一起挂死（120s 看门狗也救不回来不及）。中转补同款超时赛跑；看门狗 120s→45s；新增 forceAutoPass 与 translate-hotkey 动作：快捷键/右键在已开启时是「立刻补一遍」而非关掉（面板开关仍是开关）。Edge 实测：供应商挂死 45s 后圈全清、恢复后快捷键补翻成功。测试 109/109。
> v0.1.37（2026-11-30）：按用户图示清单优化。①【高】用户名/时间戳误翻：列表拆解后 alice_dev、2h、1h 这类独立单元因继承 <html lang> 落入 detectUnitLang 兜底被送译——新增 isNonLinguistic 前置拦截（@句柄、下划线标识、相对时间戳、纯数字符号一律不送译，与 lang 无关），正文照常翻。②免费引擎双通道：新增微软翻译通道（microsoft.js：edge.microsoft.com 换 JWT + cognitive translator 端点，免 Key），freeTranslateText 在 Google/微软间粘性切换——Google 不可达（国内直连常挂、新手首翻即失败）时自动走微软，输入框翻译同享；UI 文案改「免费引擎」。③媒体控制模块整体移除（用户图示批注）：删媒体页控制卡、media.js 全部 mc 逻辑、content 的 media-videos/media-control 两个 action 与 src/features/video/control.js；播放器内截图按钮与倍速不受影响。④HLS 进阶（P2）：主列表变体带 RESOLUTION 解析，媒体页点下载先探测、多档时展开区选清晰度（variantLabel 如 1080p · 4.2Mbps）再合并，不再写死最高码率；合并可取消（signal 令牌贯穿清单/分片抓取，行内出「取消」按钮）；标准 AES-128 解密支持（EXT-X-KEY 明文 key URI，WebCrypto AES-CBC，IV 用标签值或媒体序列号；SAMPLE-AES/DRM 仍明确拒绝）；下载文件名智能命名（playlist/index 等通用名时改用网页标题）；只捕捉到分段时媒体页给 MSE/音视频分流说明。测试 107/107（新增变体选择、AES 解密合并、非语言拦截、双通道粘性切换 4 条）。
> v0.1.36（2026-11-30）：第二轮外部 QA（GLM 18 项 + Kimi 7 项，去重 22 项）逐项核实后全修。①悬浮窗聚焦时 Alt+T 失效：commands 改取最近聚焦的普通窗口活动标签。②【v0.1.35 回归】isSafeSelector 先剥属性选择器内部再判通配/组——预置规则 4 条全过闸（加 PRESET_SELECTORS.every 单测；Edge 实测 4 类目标全藏）。③译文克隆全量拷属性（colspan/rowspan/title/aria/role/style 等）；id 经评估不迁移（迁走会让页面按 id 更新内容写错节点，展开长帖的增量重翻会被打断，本仓 expand 测试实证）。④AI 请求迁后台：内容脚本经 nexora/translate/chat 中转，SW 按 providerId 查真 Key 发请求——不受网页 CORS 约束、Origin 为扩展源；settings/get 对内容脚本脱敏（判据 sender.url 协议，不能用 sender.tab：设置页开在标签里也带 tab；usableProviders 在中转模式下不按本地 Key 过滤）。Edge 实测：无 CORS 头的端点页面直连 Failed to fetch、经中转翻译成功。⑤zhconvert 义项：删 只隻/制製、饥饑→饥飢，补种種/团團/灯燈/担擔/胆膽/丛叢。⑥捕获配额按类别：清单/直链永不淘汰，分段限 200。⑦HLS：无 ENDLIST 的直播清单明确报错；主列表外挂音轨（EXT-X-MEDIA TYPE=AUDIO）一并拉取交错转封装，只合视频会没声音的情形改为报错（fMP4 外挂音轨/非 TS 音轨）；分片抓取 30s 超时+1 次重试；转封装产物按 EXTINF 总时长回写 mvhd/tkhd（修 ffprobe 报几万秒）。⑧截图黑帧检测：drawImage 后 8×8 网格采样，全黑/全透明即按 DRM/未解码报错，不交付黑屏图；readyState<2 先拦。⑨hider 还原保真：WeakMap 记原 inline display 值+优先级，restoreAll/unpreview 原样写回；content 的 storage.onChanged 只在 hider 切片变化时才重应用（调速写存储不再全站重藏）。⑩截图按钮：父容器 static 时不再改其 position（会让页面绝对定位浮层换包含块错位），按钮改 fixed 跟随视频矩形；已知播放器分支不再绕过直播时长门控（Kimi：YouTube 容器内 Infinity 时长曾被放行）。⑪嵌套行内重采集：含 [data-nexora-repl]/[data-nexora-tr] 后代的元素不再作单元（外层 a 包已译 span 时，还原会把译文当原文写回）。⑫快捷键：设置页拦 Alt+N 组合（与悬浮窗命令冲突）；内容脚本按键加 e.code 兜底（macOS Option+字母的 e.key 是特殊字符）；README 注明 chrome://extensions/shortcuts 是独立绑定。⑬sniffer 误报：.d.ts 永不收；.ts 按 performance initiatorType 判（script 加载的是源码、fetch/媒体的是分片，无线索时保持旧行为）；清单只认路径结尾或非 URL 型参数值（play?file=x.m3u8 收、player?url=https://… 不收）；mime subtype 截断 codecs 参数。⑭Google：全单元失败改为抛错（与 AI 分支同纪律，startAutoTranslate 据此关状态报错，loading 测试同步更新契约）；>800 字按句切块串行（GET URL 上限）。⑮saveSettings：写失败改为抛出（不再假报成功）；保存串行化队列防并发覆盖。⑯暂停捕捉时媒体页不再合并内容脚本通道的新资源。⑰媒体页「全屏」按钮改点后给说明（消息转发无用户激活、浏览器必拒）。⑱清理：README 权限行去 scripting；TECHNICAL_PLAN 删 i18n.js/scripting/optional_host_permissions 陈旧段；_locales 只留 appName/appDescription（其余 48 键无任何引用）；右键菜单标题改中文；设置页隐藏规则改逐条列表+逐条删除（不再只有全清）。测试 103/103（新增 10 处回归）。未采纳：GLM 建议的 id 迁移（理由见③）；GLM#11 的行内还原改文本节点写回未做（采集侧守卫已断掉触发路径，innerHTML 写回的 React 风险留观）。
> v0.1.35（2026-11-30）：外部 QA 报告 14 项逐项核实后全修（报告文件 nexora_qa_issues.md，14 项全部属实，其中 2 项 P0）。①P0 fillWithTokens 令牌正则少一个 ]（/^\[\[L(\d+)\]$/），[[L0]] 永远匹配不上——内联链接/code 被 scrub 擦除原位、兜底堆到段尾；改 ]\]$ 并导出函数加位置断言测试。②P0 HLS 合并：transmuxToMp4 在分片循环里逐片 flush，mux.js 每次 flush 触发 done，Promise 首片即 resolve 截断（实测 2 片应 81457 字节、旧逻辑只出 41109——v0.1.30 当时验的正是这个错误尺寸，两次同错互证成了假通过）；改全部 push 后只 flush 一次、initSegment 只收一次，假 mux 编排测试加 blob 内容断言，Edge 端到端复验下载 81457 complete。③倍速键适用范围：无 <video> 的页面不再吞 A/S/D（GitHub/Gmail/游戏各有自己的快捷键）、Shift 组合排除、composedPath 取影子内真实目标判输入框、storage 同步补 keys/step、MutationObserver 回调 200ms 节流；判定抽纯函数 shouldHandleSpeedKey。④popup 方向开关去掉陈旧 directions 展开，只传变更字段走深合并。⑤翻译缓存键纳入 engine/chineseScript/blockAbusive。⑥媒体页：mcCommand 返回成败、截图失败不再覆盖成成功文案；倍速步进改 0.1 与显示一致且写回 videoSpeed.currentRate 全局同步。⑦长静态页：startAutoTranslate 加滚动监听（capture+passive，scheduleAutoPass 自带防抖）触发增量遍，stop 时解绑；Edge 验 150 段长页全译完（注：渲染突变本身也会链式触发后续遍，滚动监听是兜底）。⑧hider：cssEscape 优先 CSS.escape、兜底处理首字符数字（\3<数字> 形式）；isSafeSelector 拒含 , 与 * 的选择器；预览改用 data-nexora-preview-hidden 独立标记，取消预览不再放出规则已藏元素。⑨content.js：快捷键每次读当前设置；storage.onChanged 刷新本地 settings 并对隐藏规则先 restoreAll 再重应用（删规则立即生效）。⑩background：clear{all} 连 session 持久层按前缀全清（加跨重启回归测试）；capturePaused 初始化 Promise 化，report/list/webRequest 关键路径先等它；右键菜单 onInstalled 先 removeAll 再建。⑪sniffer：collectMedia 先扫 <source> 子标签再判主地址，preload=none 的 video 不再漏扫。⑫options：新供应商标记 _draft，取消即移除、持久化时过滤草稿；键位保存校验三键不重复。⑬package.json 补 devDependencies jsdom（仅测试），README 改 npm install && npm test。⑭清理：manifest 删未使用的 scripting 权限（PRIVACY 同步），popup 删「总结全文」残留文案，_locales 删已下线功能的 10 个键（双语各 60→50），zhconvert 删 9 无效同字对与重复对、补图圖/机機/网網/数數/据據等 13 组高频对（445 对全有效）。GitHub 仓库 About 简介仍写着已下线的 AI summarization——连接器无改仓库元数据的工具，待用户在仓库页手动改（文案已备：见仓库 README 首行）。测试 93/93（新增/强化 4 处回归断言）。
> v0.1.34（2026-11-30）：倍速全局共享落到实处（用户定版：所有网页共享同一个倍速）。此前倍率只在页面打开时从设置读一次、改速只写回设置——已打开的其他标签要刷新才跟上，静态写在 HTML 里的 video 若之后无 DOM 变化也不会被 MutationObserver 碰到，iframe 嵌入播放器更是完全不在倍速范围内。现：①speed.js 监听 chrome.storage.onChanged，本页之外（别的标签/框架/设置页）改了 videoSpeed.currentRate 就实时 applyRate 到本页所有 video，数值相等自动跳过、同步路径不回写，无回环；②init 时立刻把全局倍率应用到页面已有的全部 video；③frame-media.js 子框架脚本在嗅探之外再 init 一份倍速（设置走 settings.js 直读 storage、改速走 saveSettings 写回），嵌入播放器跟同一倍率，焦点在框架内时 A/S/D 也由框架这份接管并吞站点的 seek。Edge 实测：A 标签连按两次 D 到 1.2，没碰过的 B 标签同步 1.2；新开标签初始即 1.2；iframe 内嵌 video 同为 1.2；在 B 按 A 减速，A 与 iframe 随之到 1.1。测试 90/90（新增 storage 同步与子框架接线源码断言）。
> v0.1.33（2026-11-30）：①面板排版（用户看截图点名红框处别扭）：hero 卡里「翻译此页」按钮与「始终翻译」开关挤在同一 flex 行——按钮被撑得与下方「点选隐藏元素」不对齐，开关还和翻译卡里的「本站始终翻译」重复出现两次。现删行内开关与 .tr-flex/.always-note 样式，「翻译此页」与「点选隐藏元素」同为整行按钮上下对齐；始终翻译只保留翻译卡里一处，hero 说明改为指路「去下面开『本站始终翻译』」。popup.js 的开关选择器随之只剩 #site-toggle-2。Edge 截图核验：两按钮同宽同 x（309px @ x=38）。②倍速键覆盖站点快进/快退（用户要求）：此前 speed.js 的捕获监听只调速不拦截，事件继续冒泡到页面，播放器若把 A/D（或用户改键后的同键）用作快退/快进，一次按键又调速又跳进度。现命中倍速键（非输入框、无修饰键）即 preventDefault+stopPropagation+stopImmediatePropagation 整段吞掉，keydown 调速、keypress/keyup 只吞不调速（防个别播放器在那两个阶段做 seek）；倍速键判定抽成纯函数 speedKeyAction 供单测。夹具实测（页面自带 A/D seek 处理）：按 A/D/D/S 后倍率 0.9→1.0→1.1→1.0，页面 seek 计数与 currentTime 全程 0 不动，keyup 亦未漏。测试 90/90。
> v0.1.32（2026-11-30）：①翻译开关机制重做（用户要求）：此前「翻译此页」/快捷键切换的是按站点持久的自动翻译，点一次就把整站记住、以后每次打开都翻。现拆成两层——手动翻译（面板「翻译此页」按钮、快捷键、右键菜单）只翻当前这一次打开的页面（新内容跟翻、关掉或离开即停，不写 autoSites）；「本站始终翻译」是面板里单独的开关（按钮旁与翻译卡各一个，同步），开了的站每次打开才自动翻译，关掉时连当前页一并还原。页面加载只对 autoSites 名单启动，translate-state 新增 always 字段、面板按钮文案随本页会话在「翻译此页/还原原文」间切换。开关判定用内容脚本内同步翻转的 sessionOn 目标状态，防快速连点竞态（startAutoTranslate 自身的 alreadyOn 守卫兜底）。②翻译快捷键默认 Alt+F 改 Alt+T：manifest commands、设置默认值同步更换；migrateSettings 把旧默认组合（alt+f，多为旧版整表存下的默认值）迁到 t，改过修饰键的自选组合不动。③视频嗅探三处加固（用户报「没法正常使用」后排查）：a) 捕获列表持久化——mediaByTab 原只存 SW 内存，MV3 service worker 闲置约 30 秒被杀即清零，用户看一会儿再开媒体页就是空列表；现写穿到 chrome.storage.session（浏览器关闭才清），list 时合并回内存，clear/关标签同步删；单测以「全新模块实例 + 同一 session 存储」证明跨重启不丢（注：chrome.runtime.reload 会连 session 一起清，那是重载语义、非闲置杀进程）。b) iframe 嵌入播放器盲区——新增 src/content/frame-media.js（manifest 第二个 content_scripts，all_frames，只在子框架运行），只做嗅探上报：嵌入式播放器的媒体主框架的 DOM/performance 都看不见，现由子框架自己报；Edge 夹具实测嵌入页的 m3u8 条目带上了元素时长（网络层条目没有此字段，证明子框架上报生效）。c) 分段呈现——classifyResource 对 mime 参数分段保留完整 mime 并把 itag 写进名字（videoplayback (itag 137)），媒体页副行标注「视频分段/音频分段」，列表按 视频>音频>列表>分段 排序，可下载的排前面。云电脑实测范围：本地夹具（直链 mp4/HLS/MSE 分段/iframe 嵌入）与 YouTube（分段带 itag/mime）、W3Schools 均正常；Bilibili、Vimeo 在云电脑出口 IP 下被站方弹错误页/空白页（页面本身没加载出播放器），未能取证，这两站的真机结论仍以用户浏览器为准。测试 90/90（新增 background-media 跨重启用例、settings 迁移与 manifest 断言、itag 分类断言）。
> v0.1.31（2026-11-30）：上架准备版——appDescription 改为现行功能口径（删已下线的 AI 总结/剪藏字样）、新增 PRIVACY.md 隐私政策；同日已提交 Microsoft Edge Add-ons 并过审上架（产品 ID ae1c1e76-850f-4bde-af65-4ad8ef760380，CRX ID mgpdmonlonodfkhbdmhikdgpoedcgaig）。
> v0.1.30（2026-11-30）：媒体资源单开一页（用户要求，别跟面板其他内容混在一起）。资源列表与媒体控制整体迁到独立标签页 src/ui/media.html（+media.js/media.css），从面板「打开媒体页」以 ?tab=<来源标签 id> 打开：列表/筛选/预览/批量下载/HLS 合并/视频控制都对来源标签工作，页面每 4 秒轻量刷新（展开预览或合并中暂停刷新，免打断播放）；mux.min.js 的加载点随之从 popup.html 移到 media.html。面板只保留 hero 媒体计数（双路合并计数逻辑不变）与入口卡。Edge 验证：HLS 夹具页来源下媒体页列出 playlist+2 分片、控制卡可见、m3u8 合并下载落盘 complete（41109 字节，与面板版一致）；面板已无旧列表/控制 DOM。
> v0.1.29（2026-11-30）：猫抓式媒体功能集成（用户明确要求恢复下载类功能，推翻此前删除决定）+ 四组实测修复。⓪翻译整页冻死（Reddit 实报，根因）：所有翻译请求（AI 供应商与 Google）均无超时，供应商接了请求永不响应时 Promise 永不 settle——故障顶替轮不到下一家、自动翻译的 running 标志永不清除、后续增量遍全被堵死，页面静默冻结（信息流译一半、帖子页全页不译都是这一冻的不同阶段；新开页面没赶上挂死则一切正常，与用户浏览器实测互证）。修复：callChatModel 加 20 秒超时（AbortController + Promise.race 双保险）、googleTranslateText 加 15 秒超时、scheduleAutoPass 加 120 秒看门狗强制复位卡死遍、stopAutoTranslate 清运行标志、renderBlockUnit 渲染幂等（先摘旧克隆，防卡死遍迟到结果与补遍相撞出双克隆）。复现与验证：Edge 让第一供应商永久挂死，旧代码 36 秒翻译数 0、修复后 20 秒顶替到第二家整页译完（Reddit 信息流夹具 7/7、残留仅 r/Wechat 站名）；超时单测 2 条。①YouTube 评论全不译（实报 1.9 万条）：评论正文是 <yt-formatted-string> 里的直属文本，叶子通道只查 div/span、其外层 div 又无直属文本节点，整片评论区被漏掉。修复：叶子通道候选扩到自定义元素（带 shadowRoot 的宿主跳过，其内容在 shadow 树单独收集）；自定义元素是某个 <a> 的全部内容时让路给链接通道（保住标题链接以链接本体为单元的既有语义）。②X 引用推文不译：引用卡是 div[role=link]，里面的 tweetText 被块通道的交互宿主守卫误杀、叶子通道又因块祖先守卫让路，无路可走。修复：带显式正文标记（[data-testid="tweetText"] 等）的元素不受交互宿主守卫拦截。③BBC 首页头条整排不译（用户截图实报，导航/摘要/标签都译、只有头条漏）：BBC 两套卡片结构都中招——bbc.co.uk 是 h3 > a > span > p.PromoHeadline（标题 p 被交互宿主守卫误杀、h3 又因外层让内层把位置让给它）；bbc.com 是 a 包住整个文本区、h2 标题与摘要都在链接里（标题占比不到八成、链接也不在标题内，两条既有判定都够不着）。修复：块通道新增 isHeadlineInLink（链接身处标题内、或块文本占链接八成以上）与 isCardLink（链接含标题即内容卡片；标题本体被收还要求链接里另有块级正文，保住「标题+12 comments」混合链接按导航处理的既有口径），摘要 p 随同卡片放行；另叶子通道对「块祖先是 li 且叶子身处链接/按钮」放行（BBC 最热榜 li > button > span 标题，否则 li 含块子元素永远成不了单元也不会被拆解）。验证：jsdom 回归 3 条 + 真实 bbc.co.uk 首页 HTML 收集探针 + Edge 实开 bbc.com 整页翻译，可见标题 54/54 全出译文克隆、英文标题残留 0。④快照按钮出现在 muse.ai：资格门再收紧——srcObject 实时流（摄像头/屏幕共享/WebRTC 实时视图）永不挂按钮；无控制条的通用路径要求有限时长（直播 Infinity、元数据未到 NaN 均不挂），initPlayerButtons 补 loadedmetadata 触发重扫。Edge 夹具（canvas 实时流 800×450 + 真视频并置）实测流无按钮、真视频有按钮。①媒体嗅探升级为全功能：webRequest 按 Content-Type 与扩展名分类（video/audio/stream/segment），记录大小/MIME/时长/分辨率/文件名，面板提供当前页列表、类型筛选、条目展开详情（内嵌预览、复制链接）、勾选批量下载、暂停捕捉与清空；HLS（m3u8）在面板内用 mux.js（Apache-2.0，vendored 于 src/vendor/，见 LICENSE_AUDIT）转封装合并为单个 MP4 后下载，fMP4 直接拼接、AES/字节范围明确报错；DASH 仅下载清单并提示不支持合并；新增页面视频媒体控制卡（选视频、进度、播放/暂停、倍速、音量、静音、循环、画中画、全屏、截图）。猫抓（GPL-3.0）只借鉴功能形态，代码全部自行实现。②译文融进背景回归（X 深色模式实报）：effectiveBackground 旧实现把第一个 alpha>0 的背景层当底色，深色页上常见的半透明白色悬浮层（rgba(255,255,255,.03) 级）被误判成白底、译文被改成近黑色压在黑底上。改法：从元素起逐层 alpha 合成至不透明再判定明暗，半透明层只按其 alpha 参与合成；jsdom 回归测试与 Edge 深色夹具（黑底+白色微透明层）双验证，克隆颜色保持近白 rgb(231,233,234)。
>
> v0.1.28（2026-11-30）：三处实测修复。①信息流/列表页标题不译：collectUnits 新增两条通道——链接只裹一个标题（文字全等）时标题走块通道（Reddit 信息流），纯文本标题链接本体走行内通道（链接直包 yt-formatted-string 等自定义文本元素亦放行）；YouTube 标题是 h3 里只裹一个 <a>，抽取后正文只剩 [[L0]] 令牌、语言判定无字可判必然跳过，改为在组装工作集时把这类「独占链接」单元降为行内单元、直接翻链接标签文字（链接与点击保留，CODE 令牌不降）。②AI 批次瞬时失败不再留原文空洞：批次异常不再中断整页，已落地单元照常渲染，未落地单元整页再补一轮，全部落空才抛错（手动翻译无观察器兜底，搜索结果页「只译几条」即此故）。③视频帧截图按钮加资格门（isButtonWorthy）：隐藏/未渲染的视频、muted+loop 无控制条的动图式氛围视频、小尺寸无控制条视频不挂按钮，视频被移除后按钮随 scan 一并撤除——没有正经视频的页面不出现截图按钮（用户要求）；已知播放器（YouTube/Bilibili）主视频与带控制条/大尺寸视频不受影响。设置页：供应商「测试」结果改到翻译服务卡片底部专区显示（原在页面最底部全局状态行），并删去已下线功能「保存为 MD」的隐私说明行。④「译」徽章尺寸统一：译文克隆复制原文 class，原文是 flex/grid 容器时徽章会被默认 stretch 拉成与多行文本等高（Reddit 规则列表忽方忽长）；徽章改固定高 15px 并加 flex:none + align-self:flex-start 拒绝拉伸，加载圈同理，实测 7 个徽章均为 18×15。⑤Instagram 评论整页不译：评论是 <li>「用户名＋正文＋中文元数据（赞/回复/周）」拼盘，整条抽取后语言判定被中文界面字拖成「已是中文」整条跳过、正文跟着遭殃。改法两层：collectUnits 重构出 collectUnitsIn（作用域内收集，叶子通道的块祖先守卫按作用域 relativize），<li> 一律先拆到内部单元各自判定（纯文本 li 无子单元时仍走整体）；其他块容器被语言门整体拒绝时也拆一层补位。拆解出的叶子另开短词宽松档（detectUnitLang 的 shortLatinWord，仅拆解路径、且链接本体不开，防用户名误判）：单个长拉丁词（Congratulations! 类短评论）不再被界面 lang 属性否决，Shorts/News 等界面保留词仍受保护。⑥翻译开关竞态（用户报「关了还在翻译」）：两处根因——startAutoTranslate 旧顺序是首遍跑完才置 autoState.on，首遍耗时几秒，期间点关会被 toggleSiteAuto 按内存状态误判成「开」再开一遍；且关的瞬间已排队/在途的自动遍跑完后会把译文刷回刚还原的页面。改法：开关判定改按设置里的 autoSites 名单（持久事实）不按内存状态；startAutoTranslate 先置 on 再跑首遍、首遍失败回滚、首遍期间被关则不再挂观察器；stopAutoTranslate 递增 autoEpoch，自动遍入口查 on、applyResult 落地前查代次，过期结果一律不渲染。
>
> v0.1.27（2026-11-30）：对照模式整体删除，只保留覆盖式渲染（renderBlockUnit 单一路径）。X/Twitter 自动翻译先点开「Show more」展开截断长帖再翻；已译块的内容指纹（processedText）让增量遍发现「译后内容变长」时摘掉旧克隆整段重翻，未变的块不重复请求。翻译快捷键改为修饰键可选（Alt/Ctrl/Shift）+ 自定义键，设置项 translate.toggleModifier。设置页下拉框脱离 .fld 的整行拉伸，改为紧凑药丸样式（theme.css .fld select）。另修复 Reddit 整站不译：detectUnitLang 旧实现让继承来的 lang 属性（用户 Reddit 界面为中文，<html lang="zh-CN">）直接定性，英文正文全被判「已是中文」而跳过；改为文本字形证据优先、lang 属性只在证据不足时当裁判（纯汉字串的中/日区分仍听属性）。

## 1. 总体架构（Manifest V3）

- 平台：Chromium Manifest V3，目标 Chrome / Edge。
- 构建：无构建步骤，原生 JavaScript ES 模块，与 flip-for-x 项目风格一致。
- 国际化：`_locales/zh_CN`、`_locales/en`，`manifest.json` 设 `default_locale: zh_CN`（面向中文用户，中文为默认语言）。
- 组成：
  - `src/background.js`：Service Worker（`type: module`），消息路由、功能注册表、右键菜单、下载汇总。
  - `src/content/content.js`：页面入口，按设置动态启用各功能模块，`MutationObserver` 处理动态内容。
  - `src/core/settings.js`：设置默认值与 `chrome.storage` 读写。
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
| `downloads` | 剪藏导出、截图与媒体下载 |
| `contextMenus` | 右键菜单入口 |

站点访问经 `host_permissions: ["http://*/*", "https://*/*"]` 常驻授予（网络层媒体捕获与内容脚本注入需要）。`content_scripts` 仅匹配 `http://*/*`、`https://*/*` 并注入核心入口。不申请 `tabs`、`history`、`cookies` 等与当前功能无关的权限。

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
- 导出：HTML 与 Markdown（骨架已可下载）。PDF / DOCX 导出已取消，不做（2026-11-29 产品决策）。
- AI 总结：同一 BYOK 接口，分段总结再合并，提取完整性标注。

### Phase 3 — 媒体嗅探下载 + Obsidian

- 媒体嗅探：标签扫描 + Performance 条目（骨架已含），评估是否需要更深的网络层识别及相应权限。
- 下载：`chrome.downloads` 任务管理与进度。
- Obsidian：`obsidian://` URI + 本地文件夹导出落地。MCP 与本地桥方案已取消，不做（2026-11-29 产品决策）。

## 5. 可行性边界（逐项）

### 5.1 视频帧截图

- 实现路径：把 `video` 绘制到尺寸为 `videoWidth × videoHeight` 的 canvas，再导出 PNG，可得到原始分辨率而非播放器显示尺寸。
- 限制：跨域视频未做 CORS 授权时 canvas 会被污染，`toBlob` / `toDataURL` 抛 `SecurityError`；EME / DRM 保护的视频绘制结果可能为黑屏或直接失败。
- 要求：捕获异常时必须明确报错（如「受跨域或 DRM 保护限制，无法获取原始画面」），**不得假装成功**，不得把黑屏图当作截图交付。

### 5.2 yt-dlp 与浏览器扩展

- yt-dlp 是 Python CLI，**不能嵌入浏览器扩展**运行，扩展沙箱内没有 Python 运行时与文件系统能力。
- 本地伴侣 / Native Messaging 等桥接方案已取消，不做（2026-11-29 产品决策）。
- 扩展本体只做页面内可达媒体资源的识别与 `chrome.downloads` 下载；不处理 DRM、不绕过访问控制。

### 5.3 Obsidian 集成

- 定版方案：`obsidian://` URI 打开 / 新建笔记 + 导出 Markdown 到本地文件夹（用户自行指定为 vault 的 clipping 文件夹）。
- Obsidian MCP 直连与本地桥方案已取消，不做（2026-11-29 产品决策）。
- 导入内容保留 Markdown、图片链接、原文链接、来源信息与 frontmatter 元数据。

### 5.4 PDF 与 DOCX 导出

已取消，不做（2026-11-29 产品决策）。剪藏导出只提供 HTML 与 Markdown。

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

### 5.7 界面设计

界面设计规范（配色、卡片、开关、标签页、按钮、字体、文案原则）见 [DESIGN.md](DESIGN.md)，Popup 与设置页共享 `src/ui/theme.css`。对照翻译的译文视觉区分采用「原文下方 muted 小字 + 左侧 3px 黄竖线」（`#FFD23F`），不采用整段黄底高亮，避免长文阅读时大面积色块干扰。

### 5.8 翻译供应商

采用 OpenAI 兼容接口的 BYOK（Bring Your Own Key）结构：用户自备 `baseURL`、`apiKey`、`model`，可配置多个供应商并切换——复用的是用户在 flip-for-x 中已验证的多供应商思路，代码全部自写（见 LICENSE_AUDIT.md）。无 Key 时功能明确提示「未配置」，不发请求、不假装翻译。语言自动检测在骨架阶段为占位（优先用页面 `lang` 属性与目标语言设置），完整检测在 Phase 1 接入。

## 6. 测试

`node --test tests/` 运行纯逻辑冒烟测试：正文提取（HTML → 结构）、Markdown 转换、CSS selector 生成、倍速计算。纯逻辑从 DOM / chrome API 中抽离，可被 Node 直接 `import`，以便无浏览器环境下验证。

## v0.1.2 变更（2026-11-29，用户实测反馈）
- 功能开关拆分：原「AI 总结与剪藏」拆为独立的 `aiSummary` 与 `clip` 两项；旧版 `ai` 键在 loadSettings 时迁移（migrateSettings）。
- 网页翻译开关快捷键：manifest commands 注册 `toggle-translate`，默认 Alt+F；background 转发为内容脚本 `translate-toggle` 动作，译文可一键还原（覆盖模式记录原文、对照模式移除译文节点）。
- 视频截图按钮嵌入播放器：YouTube 插入 `.ytp-right-controls` 首位、Bilibili 插入底部右侧控制组、通用播放器在视频容器右下角悬浮（进度条上方）；点击截取该视频帧，失败在播放器内提示原因。
- Popup 圆角：浏览器弹窗窗口本身为直角，改为白色外底 + 20px 圆角纸纹内框（.frame）的卡片式呈现。
- 键位显示：设置页 A/S/D 一律大写显示（存储与匹配仍用小写，大小写不敏感）。
- 媒体嗅探分类增强：识别 mime 参数型流媒体地址（如 YouTube videoplayback）与任意位置的 .m3u8/.mpd，按 stream 归类展示。

## v0.1.3 变更（2026-11-29，X 实测反馈）
- 翻译重复修复：collectTextNodes 跳过 [data-nexora-translation] 子树与已译主机内的节点；translatePage 在已译状态下先还原再翻，绝不叠加。
- 翻译错位修复：对照译文不再塞进 A/BUTTON/SPAN 等行内元素，改为插入到最近块级祖先内、行内链顶端元素之后（translationHost）。
- 帖子翻不到修复：原实现按 DOM 顺序逐节点串行请求，X 这类长页面轮不到正文。改为批量请求（约 1000 字/块、分隔符切分、数量对不上时回退逐条）、3 块并发、可视区优先、单次上限 600 段（超出时 Popup 明示）。

## v0.1.4 变更（2026-11-29，元素隐藏实测事故）
- 事故根因：旧版点击即按类名生成选择器（如 div.通用类、甚至裸 div），一次点击命中成百上千元素且被存为站点规则反复应用，页面被大面积隐藏。
- 改为 AdGuard 式流程：悬停只描边 + 标签提示，绝不隐藏；点击后弹出确认面板（Shadow DOM），显示目标描述、选择器与命中数量，可扩大/缩小范围（沿祖先链升降）、可预览隐藏，点「隐藏并保存」才落规则；Esc 随时退出。
- 选择器改为 buildUniqueSelector：沿祖先链拼 tag/class/nth-of-type 并校验唯一性。
- 安全闸：applyRules 忽略裸标签与 * 选择器，旧版已存的危险规则自动失效（用户仍可在设置页清空规则列表）。

## v0.1.5 变更（2026-11-29）
- 倍速 OSD 位置由屏幕右上角改为左上角（top:16px; left:16px）。

## v0.1.6 变更（2026-11-29，X 实测：仍错位 + 用户要求去黄竖线）
- 译文样式去掉黄色竖线（border-left），只保留灰色小字。
- 插入分流 chooseInsertMode：文本直接位于块级元素（段落/帖子正文）才整块换行显示；位于行内元素且块容器为 flex/grid（如导航、标签栏、作者行）或短 UI 文案（≤30 字）时，译文以行内灰色小字直接跟在原文后，不换行、不成盒，从根上避免把弹性布局撑散。

## v0.1.7 变更（2026-11-29，用户要求学反转X + 点选残留事故）
- 翻译引擎 v2（架构借鉴 flip-for-x，MIT，见 LICENSE_AUDIT）：块级单元制（段落/帖子/标题/列表/叶子块），单元内链接/@/# 以 [[L]] 占位符随文翻译并还原为真实链接克隆；逐单元语言方向判断（脚本统计 + lang 属性）；@@ 批量协议（多单元一请求、解析失败回退逐条）；骨架缓存；渲染为克隆兄弟节点（覆盖=克隆接管+隐藏原文，对照=克隆置于原文下方），不再改动页面内部结构；链接/按钮内短文案走行内灰字追加。
- 元素点选改悬浮层：高亮是跟随鼠标的固定定位浮层，不再修改页面元素 style（旧版恢复逻辑会把自己的黄框当原样式存回去，造成满屏残留且关不掉）；点选单例，顶部有退出条，Esc/右键/退出按钮均可取消。
- Popup 标签页顺序改为「当前页」在前且为默认页。

## v0.1.8 变更（2026-11-29，多供应商）
- 设置页翻译服务改为多供应商列表：可新增/编辑/删除，每个条目保存后自动折叠；上移/下移调整顺序，列表顺序即优先级，第一位带「首选」标记。
- 引擎故障顶替：usableProviders 按列表顺序过滤出已配 Key 的服务；翻译批量请求（translateBatchWithFailover）与 AI 总结（callWithFailover）在前一位报错/超时/返回空时自动顺延下一位，全灭才报错。

## v0.1.9 变更（2026-11-29，嗅探经常为空）
- 根因：页面 performance 资源缓冲在 X 这类重型 SPA 上很快被挤掉，且内容脚本 document_idle 注入前的条目默认拿不到，DOM 里的 video 又多是 blob:（MSE），于是经常 0 条。
- 改为网络层捕获为主：background 用 chrome.webRequest.onCompleted 按嗅探分类规则捕获全站媒体请求（新增 webRequest 权限与 host_permissions 全站声明，仍只存本机内存、按标签页保存）。
- 内容侧补强：PerformanceObserver 改 buffered 回溯、资源缓冲扩到 1000；Popup 列表改为内容扫描与后台捕获合并去重。

## v0.1.10 变更（2026-11-29）
- 播放器截图按钮去掉圆形底与描边，相机图标改白色（与播放器原生控制一致），仅保留轻微投影保证在亮画面上可见。

## v0.1.11 变更（2026-11-29）
- M3U8 直接下载为 MP4（新模块 `src/features/media/hls.js`）：解析主/媒体播放列表；fMP4 流（EXT-X-MAP + .m4s）直接拼接 init+分片；MPEG-TS 流用 vendored mux.js 7.0.0（Apache-2.0，`src/vendor/mux.min.js`，经 manifest web_accessible_resources 暴露、动态 import 加载，不用 eval）在页面内转封装。加密流（EXT-X-KEY 非 NONE）与直播流（无 EXT-X-ENDLIST）明确报错不伪装。Popup 媒体列表对 m3u8 资源多一个「下MP4」按钮，进度在页面左下角 toast 显示，原「下载」保留为直下 m3u8 文件。
- 本站自动翻译：Popup「翻译此页」/Alt+F 改为按站点开关——开启后 hostname 记入 `translate.autoSites` 并持久化；内容脚本在该站每次打开时自动起译，MutationObserver 增量翻译新内容（滚动加载、SPA 切页、懒加载评论），已译元素用 WeakSet 跳过；关闭时移除站点记录并还原页面。
- 翻译提示词改编自 flip-for-x 的 READ_SYSTEM（MIT，见 LICENSE_AUDIT v0.1.11 条目）：母语化风格、俚语按意译、术语保留英文等；批量协议加固：user 消息尾加逐单元提醒 trailer、解析容忍模型回抄输入头、剥离被译进正文的提醒文字；单条翻译提示词同步升级。
- 设置页每个供应商的编辑表单新增「测试连接」按钮：用表单当前值（Key 留空则用已存的）发一条最小请求，结果就地显示通/不通与耗时。

## v0.1.12 变更（2026-11-29，用户真机反馈一轮）
- 去掉 HTML 剪藏：Popup 只留「剪藏为 MD」，内容脚本删 clip-html 动作，export.js 删 blocksToHtml/exportAsHtml。MD 剪藏文件名明确以页面标题为准：导出前用 document.title 覆盖提取器给的标题，再走 safeName 清洗。
- 总结全文展示修复：此前总结结果被塞进 Popup 底部一行状态文字并截断 600 字，实际不可用。改为 Popup 内独立「全文总结」卡片（可滚动、全文展示、不完整时附注），状态行只报完成。分块大小 3000→6000 字，减少长文的串行请求数。
- 「翻译此页」按钮加本站开关状态徽标（本站已开启/未开启）：Popup 打开时经 translate-state 动作向内容脚本查询（auto 正在运行或 hostname 在 autoSites 里即为开），切换后刷新。
- 译文颜色跟随正文：对照译文不再用写死的 #66625A（深色页上几乎融进背景），改取原文元素的计算颜色；行内译文改 color:inherit。深浅色下都与正文同色。
- [[L]] 符号泄漏修复（用户截图：个人卡译文里露出 [[L0]] 等原始令牌）：渲染后对译文克隆做文本节点清理（scrubTokens），任何路径漏出的令牌字面量都会被抹掉；发送前 dropStrayTokens 剔除超出本单元真实链接数的令牌。
- 已保存的供应商在折叠行上直接有「测试」按钮（测已存配置，结果走设置页状态行），不必展开编辑表单。
- 翻译快捷键可自定义：设置页「阅读与发送」加 Alt+键设置（translate.toggleKey，默认 f），内容脚本监听 Alt+该键切换本站翻译（输入框内不触发），改后刷新网页生效；manifest 的 Alt+F 命令保留。

## v0.1.13 变更（2026-11-29，悬浮窗改侧边栏）
- 按用户要求，工具栏弹窗改为浏览器右侧边栏（Side Panel API）：manifest 新增 sidePanel 权限与 side_panel.default_path（复用 src/ui/popup.html），action 去掉 default_popup；background 里 setPanelBehavior({ openPanelOnActionClick: true })，点工具栏图标即打开侧栏。
- 侧栏常驻不关：总结结果、媒体列表不再因点一下别处就消失（这也是此前「总结无法正常使用」的加重因素）。面板宽度改为流式（min-width 300px，用户可拖动调整）。
- 面板跨标签页常驻，因此 popup.js 监听 tabs.onActivated / onUpdated(complete)：切换标签页或页面加载完成时自动刷新媒体列表、翻译状态徽标与本站隐藏规则数。

## v0.1.14 变更（2026-11-29）
- AI 总结的输出语言与翻译目标语言一致：总结提示词（分块总结与多块合并两处）明确要求用目标语言书写，语言取自 translate.targetLang（经 providers.languageName 映射为语言名），不再由模型按原文语言自行决定。

## v0.1.16 变更（2026-11-29，集成 flip-for-x 与 Obsidian Clipper + 翻译可靠性重构）
- **翻译引擎双轨**：新增 Google 免费引擎（gtx 端点、无需 Key、逐段纯文本请求）为默认——LLM 批量协议的格式漂移、丢标点、回抄头等整类问题在该引擎下不存在；AI 服务保留为可选引擎（风格更好、可判定谩骂）。providers 列表同时供 AI 总结使用。
- **flip-for-x 功能集成**（通用网页版）：双向翻译开关（外文→目标 / 目标→英文，按单元判定方向 unitTargetFor + detectUnitLang，日语不再因字形相近被误判为中文跳过）；中文简繁本地转换（zhconvert.js 常用字表，作用于中文译文）；屏蔽脏话谩骂（BLOCK 判定并入批量协议，命中则隐藏原单元并给可点开的占位，仅 AI 引擎）；回复语言与输入框翻译（右键菜单「翻译这个输入框」，跟随对方/总是英文/总是目标语言）；不翻译名单 skipSites（手动与自动都拦）；「这些人的帖子不翻译」按通用网页语境落为站点名单。
- **Obsidian Clipper 功能集成**（MIT，见 LICENSE_AUDIT）：整页/选区/高亮三种剪藏来源，高亮模式在页面划选收集；笔记带 YAML 属性（title/source/author/published/created/description/tags），支持 {{title}} {{url}} {{date}} {{content}} {{selection}} {{highlights}} {{summary}} 等模板变量与笔记名格式；投递走 obsidian://（过长自动改下载）或直接下载 MD。设置页新增「Obsidian 剪藏」卡。
- **面板三入口**：本页 / 翻译服务 / 功能开关（原「当前页」「功能」改名，翻译服务单开一页：引擎、方向、显示方式、目标语言、简繁、谩骂开关、回复语言、服务列表与测试、本站开关与不翻译名单）。
- **总结可下载 MD**；**去除网页剪藏**（原 MD 剪藏由 Obsidian 剪藏取代，右键菜单改为「存到 Obsidian」）。
- **视频下载改位**：下载按钮从面板列表移到每个视频自己的进度条/控制条上（YouTube/B 站原生控制条、其他播放器为进度条上方右侧悬浮），只给最佳来源：最高画质带音频的 MP4（渐进式文件优先、HLS 走合成为 MP4，pickBestMp4 纯函数判定）；面板媒体列表改为只读展示。
- **翻译严重缺陷修复（X 侧边栏实测）**：根因三点——① 链接/按钮内短文案用「追加译文」渲染，出现「Show more 显示更多」；② X 按钮里的无障碍隐藏标签（1px 裁剪）被 textContent 扫入单元并翻译，与可见文案拼成「关注点击关注 @用户」；③ 单元可嵌套导致同一文本重复翻译渲染。修复：行内单元一律替换文本（保留图标子元素、快照原文可还原）；isVisuallyHidden（display:none / visibility:hidden / 1px clip）元素不收集、不抽取；aria-hidden 子树整体排除；collectUnits 严格禁止嵌套（最小单元胜）；交互容器判定扩到 [role=button]/[role=link]；行内 <code> 与链接一样走令牌保护；flex/grid 行内单元的对照克隆占满整行防挤压。新增 jsdom DOM 级测试（tests/dom.test.mjs）以 X 关注卡、趋势行、YouTube 评论、GitHub Markdown、表格、帖子卡等真实结构建模回归。

## v0.1.15 变更（2026-11-29，译文丢句号）
- 现象：原句有句号、译文经常没有——批量模式下模型把每个单元当片段，句末标点容易被丢。
- 双保险修复：提示词加一条「保留句末标点」；代码层加确定性后处理 ensureFinalPunctuation（translate.js）——原句以 . ! ? … 。！？结尾（允许尾随引号/括号）而译文没有句末标点时，按目标语言补对应标点（中文补 。！？……，英文补 . ! ? ...），在批量结果落缓存与渲染前统一执行。单元测试覆盖句号/问号/感叹号/引号收尾/省略号/无标点原句/英译方向及与批量解析的组合。
