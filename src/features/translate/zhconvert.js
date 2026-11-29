// Simplified <-> Traditional Chinese conversion, local and instant.
// Character-level map of high-frequency pairs (the same approach
// flip-for-x uses for its 简繁 switch). Character mapping cannot resolve
// context-dependent pairs （发 = 發/髮， 后 = 後/后）, so the most common
// reading wins; it is a display aid, not a professional conversion.

// Each token is "simplified+traditional".
const PAIRS = ('国國 这這 个個 们們 为為 对對 来來 说說 时時 过過 还還 进進 发發 后後 里裡 现現 开開 关關 点點 问問 题題 让讓 给給 从從 当當 长長 门門 间間 样樣 经經 动動 实實 认認 识識 远遠 边邊 达達 选選 迟遲 邮郵 邓鄧 郑鄭 邻鄰 试試 汉漢 讲講 话話 测測 观觀 战戰 声聲 态態 联聯 绍紹 规規 范範 围圍 断斷 '
+ '电電 视視 听聽 读讀 写寫 买買 卖賣 车車 马馬 龙龍 鸟鳥 鱼魚 贝貝 见見 页頁 风風 云雲 气氣 热熱 书書 画畫 乐樂 药藥 医醫 学學 习習 语語 词詞 诗詩 诚誠 请請 谁誰 谢謝 谈談 议議 论論 设設 许許 诉訴 调調 谋謀 谓謂 '
+ '产產 业業 农農 厂廠 广廣 庆慶 库庫 应應 庙廟 废廢 异異 闭閉 闲閒 闹鬧 闻聞 阅閱 队隊 阳陽 阴陰 际際 陈陳 难難 双雙 鸡雞 鸭鴨 万萬 与與 东東 丝絲 丢丟 两兩 严嚴 丧喪 丰豐 临臨 丽麗 举舉 么麼 义義 乌烏 乔喬 乡鄉 乱亂 争爭 亲親 '
+ '仑崙 仓倉 仪儀 价價 众眾 优優 会會 伞傘 伟偉 传傳 伤傷 伦倫 伪偽 体體 余餘 佣傭 侨僑 侠俠 侣侶 侦偵 侧側 俭儉 债債 倾傾 偿償 储儲 儿兒 兑兌 党黨 兰蘭 兴興 养養 兽獸 内內 冈岡 册冊 军軍 冯馮 冲衝 决決 况況 冻凍 净淨 几幾 凤鳳 凭憑 凯凱 击擊 凿鑿 '
+ '刘劉 则則 刚剛 创創 删刪 别別 制製 剂劑 剑劍 剥剝 剧劇 劝勸 办辦 务務 励勵 劲勁 劳勞 势勢 勋勳 华華 协協 单單 卢盧 卫衛 历歷 厉厲 压壓 厌厭 厦廈 厨廚 县縣 参參 变變 叙敘 叠疊 号號 只隻 叶葉 叹嘆 吓嚇 吗嗎 启啟 吴吳 呕嘔 员員 呛嗆 咙嚨 咸鹹 哑啞 哗嘩 哟喲 '
+ '笔筆 签簽 简簡 篮籃 类類 红紅 纪紀 约約 级級 纯純 纸紙 纹紋 纺紡 纽紐 线線 练練 组組 细細 织織 终終 绊絆 结結 绕繞 绘繪 绚絢 络絡 绝絕 统統 绢絹 继繼 绩績 绪緒 绰綽 绳繩 维維 绵綿 绷繃 综綜 绿綠 缀綴 缉緝 缎緞 缓緩 缔締 缕縷 编編 缘緣 缚縛 缝縫 缠纏 缤繽 缩縮 纵縱 纶綸 纷紛 '
+ '钟鐘 银銀 铜銅 铁鐵 铝鋁 铅鉛 错錯 镜鏡 镰鐮 锁鎖 锅鍋 链鏈 镇鎮 锻鍛 鎏鎏 键鍵 镶鑲 长長 门門 闪閃 闭閉 闫閆 阄鬮 阈閾 阉閹 阎閻 阏閼 阐闡 阑闌 阒闃 阓闠 阖闔 阙闕 阚闞 队隊 阳陽 阴陰 阵陣 阶階 际際 陆陸 陇隴 陈陳 陉陘 陋陋 陌陌 降降 限限 陛陛 陡陡 院院 阵陣 '
+ '难難 预預 领領 频頻 颗顆 题題 颜顏 额額 颠顛 颤顫 飕颼 飘飄 飞飛 饥饑 饭飯 饮飲 饱飽 饰飾 饺餃 饼餅 饶饒 饵餌 饷餉 饸餎 饹餎 饾餖 饿餓 馀餘 馁餒 馂餕 馃餜 馅餡 馆館 馇餷 馈饋 馉餶 馊餿 馋饞 馌餪 馍饃 馎餺 馏餾 馐饈 馑饉 馒饅 馔饌 馕饢 '
+ '马馬 驭馭 驮馱 驯馴 驰馳 驱驅 驳駁 驴驢 驶駛 驷駟 驸駙 驹駒 驺騶 驻駐 驼駝 驽駑 驾駕 驿驛 骀駘 骁驍 骄驕 骅驊 骆駱 骇駭 骈駢 骉驫 骊驪 骋騁 验驗 骍騂 骎駸 骏駿 骐騏 骑騎 骒騍 骓騅 骔騌 骕驌 骖驂 騚騚 骘騭 骙騤 骛騖 骜驁 骝騮 骞騫 骟騸 骠驃 骡騾 骢驄 骣驏 骥驥 骦驦 骧驤').split(' ');

const s2t = new Map();
const t2s = new Map();
for (const pair of PAIRS) {
  const [s, t] = [...pair];
  if (!s || !t || s === t) continue;
  if (!s2t.has(s)) s2t.set(s, t);
  if (!t2s.has(t)) t2s.set(t, s);
}

export const S2T_SIZE = s2t.size;

function convert(text, map) {
  const s = String(text || '');
  let out = '';
  for (const ch of s) out += map.get(ch) || ch;
  return out;
}

export function toTraditional(text) { return convert(text, s2t); }
export function toSimplified(text) { return convert(text, t2s); }

/** mode: 'off' | 'simp' | 'trad' */
export function convertScript(text, mode) {
  if (mode === 'trad') return toTraditional(text);
  if (mode === 'simp') return toSimplified(text);
  return String(text || '');
}
