'use strict';

/**
 * zlib_manager.js — EasyPub 内置 Z-Library (heartleo/zlib) 命令行无头驱动与「精校源 Pro Max」评分引擎
 *
 * 职责：
 *  1. 定位内置 tools/zlib/zlib.exe（开发态 / 打包解包态 / 系统兜底），全程 windowsHide 零黑框运行；
 *  2. 代理联动：EasyPub 内置 Mihomo 代理开启时自动透传 ZLIB_PROXY，未开启时尊重系统网络/代理；
 *  3. 登录会话管理：profile（含今日剩余下载配额）/ doctor（测速可用镜像）/ login（邮箱密码或 Cookie）/ logout；
 *     严禁在日志中打印密码、Cookie 原文或敏感凭据；
 *  4. 「精校源 Pro Max」多维质量筛选算法：拉取候选 → 硬过滤错书/魔改/扫图 → 100 分制精校打分 → 去重选 Top 2；
 *  5. 静默下载并解析进度流，支持中途取消。
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// 常用简繁字对照（仅用于主书名匹配归一，避免简体查书漏掉优质繁体书目，同时保留简繁打分区分）
const TRAD_TO_SIMP_MAP = {
    '體': '体', '書': '书', '國': '国', '學': '学', '傳': '传', '龍': '龙', '夢': '梦',
    '劍': '剑', '風': '风', '雲': '云', '無': '无', '與': '与', '為': '为', '這': '这',
    '說': '说', '點': '点', '開': '开', '關': '关', '詭': '诡', '祕': '秘', '紀': '纪',
    '萬': '万', '東': '东', '華': '华', '門': '门', '長': '长', '間': '间', '時': '时',
    '實': '实', '戰': '战', '經': '经', '論': '论', '語': '语', '記': '记', '詩': '诗',
    '詞': '词', '畫': '画', '電': '电', '腦': '脑', '網': '网', '愛': '爱', '戀': '恋',
    '異': '异', '轉': '转', '職': '职', '業': '业', '師': '师', '聖': '圣', '靈': '灵',
    '殺': '杀', '滅': '灭', '絕': '绝', '塵': '尘', '歲': '岁', '歷': '历', '錄': '录',
    '選': '选', '評': '评', '譯': '译', '註': '注', '釋': '释', '編': '编', '餘': '余',
    '後': '后', '裡': '里', '裏': '里', '臺': '台', '灣': '湾', '廣': '广', '慶': '庆',
    '漢': '汉', '紅': '红', '樓': '楼', '遊': '游', '義': '义', '誌': '志', '聞': '闻',
    '見': '见', '觀': '观', '覺': '觉', '歸': '归', '來': '来', '過': '过', '進': '进',
    '還': '还', '邊': '边', '遠': '远', '達': '达', '運': '运', '動': '动', '氣': '气',
    '聲': '声', '聽': '听', '頭': '头', '題': '题', '顏': '颜', '飛': '飞', '鳥': '鸟',
    '魚': '鱼', '馬': '马', '鐵': '铁', '銀': '银', '銅': '铜', '鏡': '镜', '鐘': '钟',
    '針': '针', '線': '线', '紙': '纸', '級': '级', '組': '组', '結': '结', '終': '终',
    '續': '续', '總': '总', '練': '练', '羅': '罗', '蘭': '兰', '葉': '叶', '蒼': '苍',
    '蘇': '苏', '藥': '药', '號': '号', '眾': '众', '衛': '卫', '術': '术', '裝': '装',
    '製': '制', '複': '复', '雜': '杂', '雙': '双', '離': '离', '難': '难', '霧': '雾',
    '靜': '静', '響': '响', '順': '顺', '須': '须', '顧': '顾', '頓': '顿', '領': '领',
    '顯': '显', '類': '类', '飲': '饮', '飯': '饭', '養': '养', '館': '馆', '驅': '驱',
    '驗': '验', '驚': '惊', '鳳': '凤', '鳴': '鸣', '黃': '黄', '黨': '党', '齊': '齐',
    '齒': '齿', '齡': '龄', '龜': '龟', '亂': '乱', '亞': '亚', '產': '产', '親': '亲',
    '億': '亿', '僅': '仅', '從': '从', '倉': '仓', '儀': '仪', '們': '们', '價': '价',
    '優': '优', '會': '会', '偉': '伟', '偽': '伪', '傷': '伤', '傾': '倾', '備': '备',
    '傑': '杰', '儲': '储', '兒': '儿', '兩': '两', '冊': '册', '軍': '军', '農': '农',
    '決': '决', '準': '准', '涼': '凉', '減': '减', '幾': '几', '凱': '凯', '擊': '击',
    '別': '别', '創': '创', '刪': '删', '剛': '刚', '劇': '剧', '劉': '刘', '劑': '剂',
    '務': '务', '勝': '胜', '勞': '劳', '勢': '势', '勸': '劝', '醫': '医', '區': '区',
    '協': '协', '單': '单', '賣': '卖', '卻': '却', '廠': '厂', '廳': '厅', '壓': '压',
    '厭': '厌', '參': '参', '叢': '丛', '發': '发', '變': '变', '敘': '叙', '疊': '叠',
    '嘆': '叹', '嗎': '吗', '員': '员', '問': '问', '啟': '启', '啞': '哑', '喚': '唤',
    '喪': '丧', '喬': '乔', '圍': '围', '園': '园', '圓': '圆', '圖': '图', '團': '团',
    '堅': '坚', '場': '场', '報': '报', '塊': '块', '塗': '涂', '壇': '坛', '壞': '坏',
    '壟': '垄', '壯': '壮', '壺': '壶', '壽': '寿', '夠': '够', '奪': '夺', '獎': '奖',
    '奮': '奋', '婦': '妇', '媽': '妈', '娛': '娱', '嬰': '婴', '孫': '孙', '寧': '宁',
    '審': '审', '寫': '写', '寬': '宽', '寵': '宠', '寶': '宝', '將': '将', '專': '专',
    '尋': '寻', '對': '对', '導': '导', '層': '层', '屬': '属', '岡': '冈', '島': '岛',
    '峽': '峡', '嵐': '岚', '嶺': '岭', '嶽': '岳', '帳': '帐', '帶': '带', '幫': '帮',
    '幣': '币', '幹': '干', '莊': '庄', '庫': '库', '應': '应', '廟': '庙', '廢': '废',
    '張': '张', '強': '强', '彈': '弹', '當': '当', '徹': '彻', '徵': '征', '徑': '径',
    '復': '复', '憶': '忆', '憂': '忧', '懷': '怀', '態': '态', '懇': '恳', '惡': '恶',
    '惱': '恼', '慘': '惨', '慣': '惯', '慮': '虑', '憲': '宪', '懸': '悬', '戲': '戏',
    '戶': '户', '擴': '扩', '掃': '扫', '揚': '扬', '護': '护', '擔': '担', '據': '据',
    '換': '换', '揮': '挥', '損': '损', '搖': '摇', '攝': '摄', '擇': '择', '擋': '挡',
    '擁': '拥', '撲': '扑', '攔': '拦', '攜': '携', '攤': '摊', '敵': '敌', '數': '数',
    '齋': '斋', '斷': '断', '舊': '旧', '曉': '晓', '暫': '暂', '曆': '历', '朧': '胧',
    '機': '机', '權': '权', '條': '条', '楊': '杨', '極': '极', '構': '构', '標': '标',
    '樣': '样', '樹': '树', '橋': '桥', '檢': '检', '檔': '档', '欄': '栏', '歡': '欢',
    '殘': '残', '毀': '毁', '畢': '毕', '沒': '没', '澤': '泽', '潔': '洁', '測': '测',
    '濟': '济', '濤': '涛', '濫': '滥', '濱': '滨', '燈': '灯', '災': '灾', '烏': '乌',
    '煙': '烟', '熱': '热', '營': '营', '爭': '争', '爺': '爷', '爾': '尔', '牆': '墙',
    '牘': '牍', '牽': '牵', '犧': '牺', '狀': '状', '猶': '犹', '獨': '独', '獄': '狱',
    '獅': '狮', '獵': '猎', '獸': '兽', '獻': '献', '現': '现', '環': '环', '璽': '玺',
    '瓊': '琼', '畝': '亩', '療': '疗', '瘋': '疯', '癡': '痴', '監': '监', '盤': '盘',
    '盧': '卢', '睜': '睁', '瞞': '瞒', '瞭': '了', '礦': '矿', '碼': '码', '磚': '砖',
    '確': '确', '禮': '礼', '禱': '祷', '禍': '祸', '祿': '禄', '禪': '禅', '種': '种',
    '稱': '称', '穩': '稳', '積': '积', '窮': '穷', '竊': '窃', '競': '竞', '筆': '笔',
    '築': '筑', '簡': '简', '範': '范', '節': '节', '籠': '笼', '簽': '签', '籌': '筹',
    '籃': '篮', '籍': '籍', '糧': '粮', '糾': '纠', '約': '约', '純': '纯', '綱': '纲',
    '納': '纳', '縱': '纵', '紛': '纷', '紐': '纽', '細': '细', '給': '给', '絡': '络',
    '統': '统', '絲': '丝', '綜': '综', '綠': '绿', '維': '维', '綿': '绵', '緊': '紧',
    '績': '绩', '織': '织', '繞': '绕', '繪': '绘', '繼': '继', '罰': '罚', '罵': '骂',
    '罷': '罢', '習': '习', '聯': '联', '聰': '聪', '肅': '肃', '脈': '脉', '腳': '脚',
    '脫': '脱', '臉': '脸', '騰': '腾', '臟': '脏', '臨': '临', '興': '兴', '舉': '举',
    '艦': '舰', '艙': '舱', '艱': '艰', '艷': '艳', '藝': '艺', '榮': '荣', '萊': '莱',
    '蓮': '莲', '獲': '获', '藍': '蓝', '處': '处', '虛': '虚', '虧': '亏', '蟲': '虫',
    '蝕': '蚀', '衝': '冲', '補': '补', '襲': '袭', '規': '规', '視': '视', '覽': '览',
    '觸': '触', '計': '计', '訂': '订', '認': '认', '討': '讨', '讓': '让', '講': '讲',
    '許': '许', '設': '设', '訪': '访', '證': '证', '識': '识', '訴': '诉', '試': '试',
    '話': '话', '該': '该', '詳': '详', '誤': '误', '讀': '读', '課': '课', '誰': '谁',
    '調': '调', '談': '谈', '請': '请', '諸': '诸', '諾': '诺', '謀': '谋', '謂': '谓',
    '謎': '谜', '謝': '谢', '議': '议', '譽': '誉', '讚': '赞', '豐': '丰', '貝': '贝',
    '貞': '贞', '負': '负', '財': '财', '貢': '贡', '貧': '贫', '貨': '货', '販': '贩',
    '貪': '贪', '貫': '贯', '責': '责', '貯': '贮', '貴': '贵', '買': '买', '貸': '贷',
    '費': '费', '貼': '贴', '賀': '贺', '資': '资', '賞': '赏', '賢': '贤', '賦': '赋',
    '質': '质', '賭': '赌', '賴': '赖', '賺': '赚', '賽': '赛', '贈': '赠', '贊': '赞',
    '贏': '赢', '贖': '赎', '趙': '赵', '趕': '赶', '趨': '趋', '躍': '跃', '軒': '轩',
    '軟': '软', '軸': '轴', '較': '较', '載': '载', '輔': '辅', '輕': '轻', '輛': '辆',
    '輝': '辉', '輩': '辈', '輪': '轮', '輯': '辑', '輸': '输', '轟': '轰', '辭': '辞',
    '辯': '辩', '違': '违', '遙': '遥', '適': '适', '遲': '迟', '遷': '迁', '遺': '遗',
    '邁': '迈', '連': '连', '鄉': '乡', '郵': '邮', '鄭': '郑', '鄰': '邻', '釣': '钓',
    '鈍': '钝', '鈔': '钞', '鋼': '钢', '錢': '钱', '錦': '锦', '錫': '锡', '錯': '错',
    '鍋': '锅', '鍵': '键', '鍛': '锻', '鎮': '镇', '鏈': '链', '鑑': '鉴', '閃': '闪',
    '閉': '闭', '閒': '闲', '悶': '闷', '閣': '阁', '閱': '阅', '闊': '阔', '闡': '阐',
    '隊': '队', '階': '阶', '陽': '阳', '陰': '阴', '陣': '阵', '陸': '陆', '陳': '陈',
    '險': '险', '隨': '随', '隱': '隐', '隻': '只', '雖': '虽', '雞': '鸡', '頁': '页',
    '頂': '顶', '頃': '顷', '項': '项', '預': '预', '頑': '顽', '頒': '颁', '頌': '颂',
    '頗': '颇', '頸': '颈', '頻': '频', '顆': '颗', '額': '额', '願': '愿', '飄': '飘',
    '飾': '饰', '飽': '饱', '餅': '饼', '駁': '驳', '駐': '驻', '駕': '驾', '駝': '驼',
    '駭': '骇', '騎': '骑', '騙': '骗', '騷': '骚', '驕': '骄', '驛': '驿', '驟': '骤',
    '髮': '发', '鬧': '闹', '鬱': '郁', '魯': '鲁', '鮮': '鲜', '鯨': '鲸', '鴉': '鸦',
    '鴨': '鸭', '鴻': '鸿', '鵝': '鹅', '鶴': '鹤', '鷹': '鹰', '麥': '麦', '麵': '面',
    '龐': '庞'
};

const TRAD_MARKERS_RE = /[體書國學傳龍夢劍風雲無與為這說點開關詭祕紀萬東華門長間時實戰經論語記詩詞畫電腦網愛戀異轉職業師聖靈殺滅絕塵歲歷錄選評譯註釋編餘後裡臺灣廣慶漢紅樓遊義誌聞見觀覺歸來過進還邊遠達運動氣聲聽頭題顏飛鳥魚馬鐵銀銅鏡鐘針線紙級組結終續總羅蘭葉蒼蘇藥號眾衛術裝製複雜雙離難霧靜響順須顧頓領顯類飲飯養館驅驗驚鳳鳴黃黨齊齒齡龜]/g;

function toSimpRough(s) {
    return String(s || '').replace(/[\u4e00-\u9fff]/g, (ch) => TRAD_TO_SIMP_MAP[ch] || ch);
}

function countTradChars(s) {
    const m = String(s || '').match(TRAD_MARKERS_RE);
    return m ? m.length : 0;
}

function hasCjk(s) {
    return /[\u4e00-\u9fff]/.test(String(s || ''));
}

function parseSizeBytes(sizeStr) {
    const s = String(sizeStr || '').trim();
    const m = s.match(/([\d.]+)\s*(B|KB|MB|GB)/i);
    if (!m) return 0;
    const val = parseFloat(m[1]);
    if (!isFinite(val)) return 0;
    const unit = m[2].toUpperCase();
    if (unit === 'GB') return Math.round(val * 1024 * 1024 * 1024);
    if (unit === 'MB') return Math.round(val * 1024 * 1024);
    if (unit === 'KB') return Math.round(val * 1024);
    return Math.round(val);
}

function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function stripQueryPunct(s) {
    return toSimpRough(String(s || ''))
        .toLowerCase()
        .replace(/[《》〈〉「」『』【】\[\]()（）<>·・•\-—–_:：,，.。!！?？'"“”‘’/\\|＋+&＆\s\u3000]+/g, '');
}

/**
 * 提取 Z-Library 书名的「核心主书名」：
 * 剥离括号营销文案、副标题、等号外文名、书名号，防止《球状闪电（没有它就没有《三体》）》被误判为《三体》！
 */
function extractPrimaryTitle(rawName) {
    let s = String(rawName || '').trim();
    if (!s) return '';
    s = s.replace(/^[《「『]+/, '').replace(/[》」』]+$/, '').trim();
    s = s.replace(/\s*=\s*[A-Za-z0-9\s,'":\-!?]+$/, '').trim();
    let main = s
        .replace(/[（(][^）)]*[）)]/g, ' ')
        .replace(/[【\[][^】\]]*[】\]]/g, ' ')
        .replace(/《([^》]+)》/g, '$1')
        .trim();
    main = main.replace(/\s*作者[：:].*$/i, '').trim();
    return main || s;
}

const BENIGN_SUFFIX_RE = /^(?:全集|全本|全文|完整版|未删节版?|无删减版?|精校版?|精校全本|校对版?|精排版?|精装版?|典藏版?|珍藏版?|纪念版?|白金版?|修订版?|增订版?|重订版?|终极版?|收藏版?|完美版?|最终版?|最新版?|正版|出版版|实体版|文字版|高清版|三部曲|二部曲|四部曲|五部曲|全[一二三四五六七八九十百0-9]+[册冊卷部本集]|共[一二三四五六七八九十百0-9]+[册冊卷部本集]|[0-9]+[-~到至][0-9]+[册冊卷部本集]|上中下|上下[册冊卷]?|中译本|中文版|简体版|繁体版|第[一二三四五六七八九十0-9]+[部册冊卷]|适配kindle|kindle版|多看版|微信读书版)+$/i;

const DERIVATIVE_BAD_RE = /(加料版?|魔改|同人|续写|二创|试读|节选|样章|导读|解读|精读|拆书|读懂|解析|赏析|讲透|精讲|细读|通读|心得|伴读|学习指南|读后感|书评|读书笔记|名师讲|讲义|习题|试题|考点|攻略|漫画|绘本|连环画|有声|剧本|台词本|影评|评论集|研究论文|前传|外传|后传)/i;

const JINGXIAO_KEYWORD_RE = /(精校|校对|精排|精装|典藏|珍藏|未删节|无删减|完整版|全本|多看|知轩藏书|起点中文|微信读书|kindle|ideal|理想国|译林|新经典|磨铁|读客|湛庐|三联|中信)/i;

const REAL_PUBLISHER_RE = /(出版社|出版公司|出版集团|出版传媒|书局|书店|印书馆|文库|press|penguin|harper|oxford|cambridge|vintage|random\s*house|macmillan|simon|bloomsbury|knopf|farrar|norton|理想国|译林|新经典|磨铁|读客|湛庐|果麦|后浪|未读|中信|三联|商务印书馆|中华书局|上海译文|人民文学|作家|十月文艺|南海出版|浙江文艺|湖南文艺|重庆出版|起点中文|多看|知轩藏书|中文在线|北京联合|广西师范)/i;

const GARBAGE_PUB_RE = /^(\d{5,}|unknown|none|null|n\/a|无|未知|自制|网络|互联网|www\.|http)/i;

function cleanAuthorList(authors) {
    const arr = Array.isArray(authors) ? authors : (typeof authors === 'string' && authors.trim() ? [authors] : []);
    if (!arr.length) return [];
    const seen = new Set();
    const out = [];
    for (const raw of arr) {
        let a = String(raw || '').trim();
        if (!a) continue;
        // 清理类似 "刘慈欣 [刘慈欣]" 重复括号
        a = a.replace(/\s*\[([^\]]+)\]\s*$/, (m, inner) => {
            const base = a.slice(0, a.indexOf('[')).trim();
            return stripQueryPunct(base) === stripQueryPunct(inner) ? '' : m;
        }).trim();
        if (!a) continue;
        const key = stripQueryPunct(a);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(a);
    }
    return out;
}

/**
 * 「精校源 Pro Max」本地多维优选评分算法：
 *  - 输入：原始 books 列表 + 查询书名 + 可选作者
 *  - 输出：{ picked: Top2[], totalRaw, qualifiedCount, algorithmSummary }
 */
function scoreAndPickTop2(rawBooks, rawQueryTitle, rawQueryAuthor = '', limit = 2) {
    const queryTitle = String(rawQueryTitle || '').trim().replace(/^[《「『]+|[》」』]+$/g, '').trim();
    const queryAuthor = String(rawQueryAuthor || '').trim();
    const qNorm = stripQueryPunct(queryTitle);
    const qAuthorNorm = stripQueryPunct(queryAuthor);
    const queryHasCjk = hasCjk(queryTitle);
    const queryIsTrad = countTradChars(queryTitle) > 0;
    const queryHasDerivative = DERIVATIVE_BAD_RE.test(queryTitle);
    const nowYear = new Date().getFullYear();

    if (!qNorm || !Array.isArray(rawBooks) || rawBooks.length === 0) {
        return { picked: [], totalRaw: Array.isArray(rawBooks) ? rawBooks.length : 0, qualifiedCount: 0 };
    }

    // 1. 先按 ID 去重并做格式 & 主书名硬门禁过滤
    const byId = new Map();
    for (const b of rawBooks) {
        if (!b || !b.id) continue;
        if (!byId.has(b.id)) byId.set(b.id, b);
    }

const SUPPORTED_REFLOW_EXTS = new Set(['epub', 'txt', 'azw3', 'mobi', 'kf8', 'azw']);

    const candidates = [];
    for (const b of byId.values()) {
        const ext = String(b.extension || '').toLowerCase().trim();
        if (!SUPPORTED_REFLOW_EXTS.has(ext)) continue;

        const rawName = String(b.name || '').trim();
        if (!rawName) continue;

        const primary = extractPrimaryTitle(rawName);
        const pNorm = stripQueryPunct(primary);
        const colonHead = primary.includes('：') || primary.includes(':') ? primary.split(/[：:]/)[0].trim() : '';
        const colonHeadNorm = colonHead ? stripQueryPunct(colonHead) : '';
        const fullNorm = stripQueryPunct(rawName);
        if (!pNorm) continue;

        // 判定主书名匹配等级（严防副标题蹭词与短名泛匹配劫持）
        let titleTier = 0; // 3=精确一致, 2=主书名+良性全集/精校后缀或主副标题, 1=紧凑包含
        let titleScore = 0;

        if (pNorm === qNorm) {
            titleTier = 3;
            titleScore = 30;
        } else if (colonHeadNorm && colonHeadNorm === qNorm) {
            // 例如《三体：地球往事》或带宣传副标题，最高记为 tier=2（24分），绝不压过精确正主
            titleTier = 2;
            titleScore = 24;
        } else if (pNorm.startsWith(qNorm)) {
            const tail = pNorm.slice(qNorm.length);
            const maxTail = qNorm.length <= 2 ? 2 : 4;
            if (BENIGN_SUFFIX_RE.test(tail)) {
                titleTier = 2;
                titleScore = 27;
            } else if (tail.length <= maxTail && !/前传|后传|外传|之上|之下|为了|就是|就为|宇宙|真好/.test(tail)) {
                titleTier = 1;
                titleScore = 18;
            }
        } else if (pNorm.endsWith(qNorm)) {
            const head = pNorm.slice(0, pNorm.length - qNorm.length);
            if (/^(?:全本|精校|精排|典藏|新版|经典|中文|原版)$/.test(head)) {
                titleTier = 2;
                titleScore = 25;
            }
        } else if (qNorm.length >= 4 && pNorm.includes(qNorm) && (pNorm.length - qNorm.length) <= 4) {
            titleTier = 1;
            titleScore = 16;
        }

        // 若主书名根本没匹配上（例如《球状闪电》只在括号里提了《三体》），直接淘汰！
        if (titleTier === 0) continue;

        // 衍生/魔改/试读过滤（除非用户自己就是要找这些词）
        if (!queryHasDerivative && DERIVATIVE_BAD_RE.test(rawName)) {
            continue;
        }

        const sizeBytes = parseSizeBytes(b.size);
        const authors = cleanAuthorList(b.authors);
        const authorText = authors.join(' / ');
        const authorNorm = stripQueryPunct(authorText);

        // 若用户指定了作者（书名 @ 作者），检查作者匹配度
        let authorMatchBonus = 0;
        if (qAuthorNorm) {
            if (authorNorm && (authorNorm.includes(qAuthorNorm) || qAuthorNorm.includes(authorNorm))) {
                authorMatchBonus = 14;
            } else {
                // 明确指定了作者却对不上 → 降大权甚至直接过滤
                if (authorNorm && !/unknown|佚名|未知/.test(authorNorm)) {
                    continue;
                }
                authorMatchBonus = -12;
            }
        }

        candidates.push({
            raw: b,
            id: String(b.id),
            hash: String(b.hash || ''),
            name: rawName,
            primaryTitle: primary,
            ext,
            size: String(b.size || formatBytes(sizeBytes)),
            sizeBytes,
            authors,
            authorText,
            publisher: String(b.publisher || '').trim(),
            year: parseInt(b.year, 10) || 0,
            language: String(b.language || '').trim(),
            isbn: String(b.isbn_13 || b.isbn || '').trim(),
            rating: parseFloat(b.rating) || 0,
            quality: parseFloat(b.quality) || 0,
            cover: String(b.cover || '').trim(),
            titleTier,
            titleScore,
            authorMatchBonus,
            fullNorm
        });
    }

    if (candidates.length === 0) {
        return { picked: [], totalRaw: byId.size, qualifiedCount: 0 };
    }

    // 计算通过硬过滤候选的「有效体积中位数」，用于识别缺章残本 / 试读本
    const validSizes = candidates.map((c) => c.sizeBytes).filter((n) => n > 0).sort((a, b) => a - b);
    const medianBytes = validSizes.length ? validSizes[Math.floor(validSizes.length / 2)] : 0;

    // 2. 多维精校基因打分（满标约 100 分，附可解释徽章）
    const scored = candidates.map((c) => {
        let score = c.titleScore + c.authorMatchBonus;
        const badges = [];
        const pub = c.publisher;
        const rawName = c.name;

        // (A) 精校 / 权威出版信号（最高 ~28 分）
        const hasJingxiaoName = JINGXIAO_KEYWORD_RE.test(rawName);
        const hasJingxiaoPub = JINGXIAO_KEYWORD_RE.test(pub);
        const isRealPub = !!(pub && !GARBAGE_PUB_RE.test(pub) && REAL_PUBLISHER_RE.test(pub));
        const hasNamedPub = !!(pub && !GARBAGE_PUB_RE.test(pub) && pub.length >= 2);

        if (/知轩藏书/i.test(pub) || /知轩藏书/i.test(rawName)) {
            score += 15;
            badges.push('知轩藏书精校');
        } else if (/多看|微信读书|精校|精排|校对|未删节|无删减|典藏|珍藏/i.test(rawName + ' ' + pub)) {
            score += 12;
            badges.push(/精校|校对/.test(rawName + pub) ? '精校版' : '精排/典藏');
        } else if (hasJingxiaoName || hasJingxiaoPub) {
            score += 8;
            badges.push('优质版本');
        }

        if (isRealPub) {
            score += 10;
            if (!badges.some((x) => x.includes('精校') || x.includes('知轩'))) {
                badges.push('权威出版社');
            }
        } else if (hasNamedPub) {
            score += 4;
        } else if (pub && GARBAGE_PUB_RE.test(pub)) {
            score -= 3;
        }

        if (c.isbn && c.isbn.length >= 10) {
            score += 4;
        }
        if (c.year >= 1950 && c.year <= nowYear + 1) {
            score += 2;
            if (c.year >= 2015) score += 1.5;
        }

        // 作者信息干净度
        const dirtyAuthor = !c.authorText || /\.txt$/i.test(c.authorText) || /^unknown$/i.test(c.authorText);
        if (dirtyAuthor) {
            score -= 6;
        } else {
            score += 2;
        }

        // 全集/三部曲完整性轻加分（针对系列名检索，如《三体》命中《三体全集》）
        if (/全集|三部曲|全本|完整|共\d+册/.test(rawName)) {
            score += 3;
            badges.push('完整全本');
        }

        // (B) Z-Library 社区双分（最高 20 分，不误杀 q=0 新传精品，严惩差评）
        if (c.quality > 0) {
            score += Math.min(12, (c.quality / 5) * 12);
        } else {
            score += 4.5; // 中性分，防止优质新传精校版因为无人打分被埋没
        }

        if (c.rating > 0) {
            if (c.rating <= 2.5) {
                score -= 18; // 差评熔断：常见于乱码、残章、错书
            } else {
                score += Math.min(8, (c.rating / 5) * 8);
            }
        } else {
            score += 3;
        }

        if (c.quality >= 4.5 && c.rating >= 4.5) {
            badges.push('社区 5.0 满分');
        } else if (c.quality >= 4.5) {
            badges.push(`质量 ${c.quality.toFixed(1)}`);
        }

        // (C) 体积健康度 & 格式适配度（最高 16 分）
        if (c.sizeBytes > 0) {
            if (c.sizeBytes < 35 * 1024) {
                score -= 22; // 明显残本/试读样章
            } else if (medianBytes >= 400 * 1024 && c.sizeBytes < medianBytes * 0.22) {
                score -= 16; // 远低于同书中位大小，大概率缺部/删减
            } else if (c.ext !== 'txt' && c.sizeBytes > 45 * 1024 * 1024) {
                score -= 6; // 超大电子书包常见扫图包或塞满多套字体
            } else if (medianBytes > 0 && c.sizeBytes >= medianBytes * 0.5 && c.sizeBytes <= medianBytes * 3.0) {
                score += 10;
            } else {
                score += 6;
            }
        }

        if (c.ext === 'epub') {
            score += 4; // EPUB 自带规范 TOC 目录与正版封面，拆解重排分章最准
        } else if (c.ext === 'azw3' || c.ext === 'kf8') {
            score += 3; // AZW3 (KF8) 底层同为 XHTML + NCX 目录 + 正版封面，重排质量仅次于 EPUB
        } else if (c.ext === 'txt') {
            score += 2; // 纯净 TXT 免拆，带精校基因同样极佳
        } else if (c.ext === 'mobi' || c.ext === 'azw') {
            score += 1; // MOBI 可本地拆解 HTML + NCX/filepos 目录并重排
        }

        // (D) 语种与简繁匹配（最高 10 分）
        const langLow = c.language.toLowerCase();
        if (queryHasCjk) {
            if (/chinese|中文|汉语|zh/.test(langLow)) {
                score += 8;
            } else if (langLow && !/chinese|zh/.test(langLow)) {
                score -= 24; // 中文书名搜出外语译本降权
            } else {
                score += 3;
            }
            if (!queryIsTrad && countTradChars(rawName) >= 2) {
                score -= 4; // 简体查询时繁体略低一档（不淘汰）
            }
        } else {
            if (/english|en/.test(langLow)) score += 8;
        }

        // 若有真实封面（非占位图）轻微加分
        if (c.cover && !/cover-not-exists/i.test(c.cover)) {
            score += 1.5;
        }

        // 精简徽章最多留 3 个
        const uniqBadges = [...new Set(badges)].slice(0, 3);
        if (uniqBadges.length === 0) {
            if (c.ext === 'epub') uniqBadges.push('EPUB 精排');
            else if (c.ext === 'azw3' || c.ext === 'kf8') uniqBadges.push('AZW3 精排');
            else if (c.ext === 'mobi' || c.ext === 'azw') uniqBadges.push('MOBI 电子书');
            else uniqBadges.push('TXT 纯文本');
        }

        return {
            ...c,
            score: Math.min(100, Math.max(0, Math.round(score * 10) / 10)),
            badges: uniqBadges
        };
    });

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.quality !== a.quality) return b.quality - a.quality;
        if (b.rating !== a.rating) return b.rating - a.rating;
        return b.sizeBytes - a.sizeBytes;
    });

    // 3. 近似重复去重（同格式 + 同出版社 + 同年份 + 体积相差 < 6%）
    const deduped = [];
    for (const item of scored) {
        const isDup = deduped.some((kept) => {
            if (kept.ext !== item.ext) return false;
            const samePub = stripQueryPunct(kept.publisher) === stripQueryPunct(item.publisher);
            const sameYear = kept.year === item.year;
            const maxS = Math.max(kept.sizeBytes, item.sizeBytes, 1);
            const closeSize = Math.abs(kept.sizeBytes - item.sizeBytes) / maxS <= 0.06;
            const sameTitle = stripQueryPunct(kept.name) === stripQueryPunct(item.name);
            return (samePub && sameYear && closeSize) || (sameTitle && closeSize);
        });
        if (!isDup) deduped.push(item);
    }

    // 4. 选出 Top N（默认 Top 2），且保证第 2 名与第 1 名有版本/出版社/格式区分度
    const picked = [];
    if (deduped.length > 0) {
        picked.push(deduped[0]);
    }
    if (limit > 1 && deduped.length > 1) {
        const first = deduped[0];
        let second = null;
        // 优先挑一个不同出版社或不同格式或不同年份的高分互补版（分差不能太悬殊，≤ 14 分内）
        for (let i = 1; i < deduped.length; i++) {
            const cand = deduped[i];
            if (first.score - cand.score > 14 && second === null) break;
            const diffExt = cand.ext !== first.ext;
            const diffPub = stripQueryPunct(cand.publisher) !== stripQueryPunct(first.publisher);
            const diffTitle = stripQueryPunct(cand.name) !== stripQueryPunct(first.name);
            const diffYear = cand.year && first.year && cand.year !== first.year;
            if (diffExt || diffPub || diffTitle || diffYear) {
                second = cand;
                break;
            }
        }
        picked.push(second || deduped[1]);
    }

    const cleanOut = picked.slice(0, limit).map((item, idx) => ({
        rank: idx + 1,
        id: item.id,
        hash: item.hash,
        name: item.name,
        primaryTitle: item.primaryTitle,
        authors: item.authors,
        authorText: item.authorText || '未知作者',
        publisher: item.publisher,
        year: item.year || '',
        language: item.language,
        extension: item.ext,
        size: item.size,
        sizeBytes: item.sizeBytes,
        rating: item.rating,
        quality: item.quality,
        isbn: item.isbn,
        cover: item.cover,
        score: item.score,
        badges: item.badges
    }));

    return {
        picked: cleanOut,
        totalRaw: byId.size,
        qualifiedCount: deduped.length
    };
}

function createZlibManager(opts = {}) {
    const app = opts.app;
    const isPackaged = !!(app && app.isPackaged);
    const baseDir = opts.baseDir || __dirname;
    const proxyManager = opts.proxyManager || null;
    const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : () => {};

    let cachedStatus = null;
    let cachedAt = 0;
    let activeDownloadChild = null;
    let activeDownloadCancelled = false;

    function resolveZlibBin() {
        const candidates = [];
        if (isPackaged && process.resourcesPath) {
            candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'tools', 'zlib', 'zlib.exe'));
            candidates.push(path.join(process.resourcesPath, 'tools', 'zlib', 'zlib.exe'));
        }
        candidates.push(path.join(baseDir, 'tools', 'zlib', 'zlib.exe'));

        // 系统 WinGet 默认包位置兜底
        const localApp = process.env.LOCALAPPDATA || '';
        if (localApp) {
            const wingetPkgs = path.join(localApp, 'Microsoft', 'WinGet', 'Packages');
            try {
                if (fs.existsSync(wingetPkgs)) {
                    for (const name of fs.readdirSync(wingetPkgs)) {
                        if (/^heartleo\.zlib/i.test(name)) {
                            candidates.push(path.join(wingetPkgs, name, 'zlib.exe'));
                        }
                    }
                }
            } catch (e) {}
            candidates.push(path.join(localApp, 'Microsoft', 'WinGet', 'Links', 'zlib.exe'));
        }

        for (const p of candidates) {
            try {
                if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
                    return p;
                }
            } catch (e) {}
        }

        // 最后尝试 PATH 里的 zlib.exe
        const pathEnv = String(process.env.PATH || '').split(path.delimiter);
        for (const dir of pathEnv) {
            if (!dir) continue;
            const p = path.join(dir, process.platform === 'win32' ? 'zlib.exe' : 'zlib');
            try {
                if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
            } catch (e) {}
        }
        return null;
    }

    function buildEnv(optsEnv = {}) {
        const env = Object.assign({}, process.env, {
            NO_COLOR: '1',
            CLICOLOR: '0',
            TERM: 'dumb'
        });
        // 如果 EasyPub 内置 Mihomo 节点已开启，自动将代理透传给 zlib
        const explicitProxy = optsEnv.proxyUrl;
        const activeProxy = explicitProxy !== undefined
            ? explicitProxy
            : (proxyManager && typeof proxyManager.getProxyUrl === 'function' ? proxyManager.getProxyUrl() : '');
        if (activeProxy) {
            env.ZLIB_PROXY = activeProxy;
        }
        if (optsEnv.extra) {
            Object.assign(env, optsEnv.extra);
        }
        return env;
    }

    /**
     * 静默执行 zlib 命令（严禁弹黑框、严禁挂死在 stdin、严禁泄露敏感参数）
     */
    function runZlib(args, runOpts = {}) {
        const bin = resolveZlibBin();
        if (!bin) {
            return Promise.resolve({
                ok: false,
                code: -1,
                stdout: '',
                stderr: '未找到内置 zlib.exe',
                notInstalled: true
            });
        }
        const timeoutMs = runOpts.timeoutMs || 25000;
        // 严禁将 app.asar 虚拟归档路径作为 cwd（打包态 Windows CreateProcessW 会必报 ENOENT）
        let cwd = runOpts.cwd || path.dirname(bin);
        if (/\.asar(?:[\\/]|$)/i.test(String(cwd || ''))) {
            cwd = path.dirname(bin);
        }
        const env = buildEnv({ proxyUrl: runOpts.proxyUrl, extra: runOpts.env });

        return new Promise((resolve) => {
            let stdout = '';
            let stderr = '';
            let settled = false;
            let timer = null;

            const child = spawn(bin, args, {
                cwd,
                env,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe']
            });

            if (runOpts.trackDownload) {
                activeDownloadChild = child;
                activeDownloadCancelled = false;
            }

            const finish = (res) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                if (runOpts.trackDownload && activeDownloadChild === child) {
                    activeDownloadChild = null;
                }
                resolve(res);
            };

            timer = setTimeout(() => {
                try { child.kill(); } catch (e) {}
                finish({
                    ok: false,
                    code: -2,
                    stdout,
                    stderr: stderr || '请求超时（请检查网络或开启顶栏节点后重试）',
                    timedOut: true
                });
            }, timeoutMs);

            if (child.stdout) {
                child.stdout.on('data', (chunk) => {
                    const s = chunk.toString('utf8');
                    stdout += s;
                    if (typeof runOpts.onStdout === 'function') {
                        try { runOpts.onStdout(s); } catch (e) {}
                    }
                });
            }
            if (child.stderr) {
                child.stderr.on('data', (chunk) => {
                    const s = chunk.toString('utf8');
                    stderr += s;
                    if (typeof runOpts.onStderr === 'function') {
                        try { runOpts.onStderr(s); } catch (e) {}
                    }
                });
            }
            child.on('error', (err) => {
                finish({
                    ok: false,
                    code: -1,
                    stdout,
                    stderr: err.message || String(err)
                });
            });
            child.on('close', (code) => {
                finish({
                    ok: code === 0,
                    code: code == null ? -1 : code,
                    stdout,
                    stderr,
                    cancelled: !!(runOpts.trackDownload && activeDownloadCancelled)
                });
            });
        });
    }

    function parseJsonLoose(text) {
        const s = String(text || '').trim();
        if (!s) return null;
        try {
            return JSON.parse(s);
        } catch (e) {}
        // 兜底：从末尾找第一个完整的 JSON 对象或数组
        const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
            if (lines[i].startsWith('{') || lines[i].startsWith('[')) {
                try { return JSON.parse(lines[i]); } catch (e) {}
            }
        }
        const firstBrace = Math.min(
            s.indexOf('{') >= 0 ? s.indexOf('{') : Infinity,
            s.indexOf('[') >= 0 ? s.indexOf('[') : Infinity
        );
        if (isFinite(firstBrace)) {
            try { return JSON.parse(s.slice(firstBrace)); } catch (e) {}
        }
        return null;
    }

    function cleanCliError(stderr, stdout, secretValues = []) {
        let raw = String(stderr || stdout || '').trim();
        if (!raw) return '操作失败';
        for (const sec of secretValues) {
            if (sec && sec.length >= 3) {
                raw = raw.split(sec).join('***');
            }
        }
        raw = raw
            .replace(/(remix_userkey|remix_userid|cookie|password|token)\s*[:=]\s*\S+/gi, '$1=***')
            .replace(/^[\s✗×✘!]+/, '')
            .replace(/^Error:\s*/i, '')
            .split(/\r?\n/)[0]
            .trim()
            .slice(0, 180);
        return raw || '操作失败';
    }

    function maskEmail(email) {
        const s = String(email || '').trim();
        const at = s.indexOf('@');
        if (at <= 1) return s;
        return s.slice(0, Math.min(2, at)) + '***' + s.slice(at);
    }

    function emitStatus(st) {
        try { onStateChange(st); } catch (e) {}
    }

    async function readConfigDomain() {
        const r = await runZlib(['config', '--json'], { timeoutMs: 8000 });
        if (!r.ok) return '';
        const arr = parseJsonLoose(r.stdout);
        if (!Array.isArray(arr)) return '';
        const item = arr.find((x) => x && x.key === 'ZLIB_DOMAIN');
        return item ? String(item.saved || item.value || '').trim() : '';
    }

    /**
     * 获取当前登录态与每日剩余下载配额（带 25 秒轻量缓存）
     */
    async function getStatus(options = {}) {
        const force = !!options.force;
        const now = Date.now();
        if (!force && cachedStatus && (now - cachedAt) < 25000) {
            return cachedStatus;
        }
        const bin = resolveZlibBin();
        if (!bin) {
            const st = {
                installed: false,
                loggedIn: false,
                name: '',
                email: '',
                domain: '',
                quotaKnown: false,
                dailyRemaining: null,
                dailyAllowed: null,
                dailyAmount: null,
                premium: false,
                error: '未找到内置 Z-Library 组件'
            };
            cachedStatus = st;
            cachedAt = now;
            emitStatus(st);
            return st;
        }

        const [profRes, domain] = await Promise.all([
            runZlib(['profile', '--json'], { timeoutMs: 15000 }),
            readConfigDomain().catch(() => '')
        ]);

        let st;
        if (profRes.ok) {
            const data = parseJsonLoose(profRes.stdout) || {};
            const quotaKnown = !!(data.quota_known || typeof data.daily_remaining === 'number' || typeof data.daily_allowed === 'number');
            st = {
                installed: true,
                loggedIn: true,
                id: String(data.id || ''),
                name: String(data.name || '').trim(),
                email: String(data.email || '').trim(),
                maskedEmail: maskEmail(data.email || ''),
                domain: domain || 'https://z-lib.gd',
                quotaKnown,
                dailyRemaining: typeof data.daily_remaining === 'number' ? data.daily_remaining : null,
                dailyAllowed: typeof data.daily_allowed === 'number' ? data.daily_allowed : null,
                dailyAmount: typeof data.daily_amount === 'number' ? data.daily_amount : null,
                premium: !!data.premium,
                error: ''
            };
        } else {
            const errTxt = cleanCliError(profRes.stderr, profRes.stdout);
            const looksNotLoggedIn = /not logged in|login|session|auth|unauthorized|credential/i.test(errTxt);
            st = {
                installed: true,
                loggedIn: false,
                name: '',
                email: '',
                maskedEmail: '',
                domain: domain || 'https://z-lib.gd',
                quotaKnown: false,
                dailyRemaining: null,
                dailyAllowed: null,
                dailyAmount: null,
                premium: false,
                error: looksNotLoggedIn ? '' : errTxt
            };
        }

        cachedStatus = st;
        cachedAt = Date.now();
        emitStatus(st);
        return st;
    }

    /**
     * 测速并返回当前网络可达的 Z-Library 镜像域名列表
     */
    async function doctor() {
        const r = await runZlib(['doctor', '--json'], { timeoutMs: 25000 });
        if (!r.ok) {
            return {
                ok: false,
                domains: [],
                error: cleanCliError(r.stderr, r.stdout)
            };
        }
        const arr = parseJsonLoose(r.stdout);
        const healthy = [];
        if (Array.isArray(arr)) {
            for (const item of arr) {
                if (!item || !item.domain) continue;
                const d = String(item.domain).trim();
                // 优先过滤只做论文的 article.sk，保留图书主域在前面
                if (item.status === 'healthy' || item.http_status === 200) {
                    healthy.push({
                        domain: d,
                        status: item.status || 'healthy',
                        httpStatus: item.http_status || 200,
                        isBookDomain: !/articles?\.sk/i.test(d)
                    });
                }
            }
        }
        healthy.sort((a, b) => Number(b.isBookDomain) - Number(a.isBookDomain));
        return {
            ok: true,
            domains: healthy,
            recommended: (healthy[0] && healthy[0].domain) || ''
        };
    }

    /**
     * 登录 Z-Library（支持邮箱密码 或 Netscape Cookie 文件）
     * 严禁把密码写入任何日志。
     */
    async function login(payload = {}) {
        const email = String(payload.email || '').trim();
        const password = String(payload.password || '');
        const cookiesPath = String(payload.cookiesPath || '').trim();
        let domain = String(payload.domain || '').trim();

        if (!cookiesPath && (!email || !password)) {
            return { ok: false, error: '请输入 Z-Library 邮箱和密码' };
        }
        if (cookiesPath && !fs.existsSync(cookiesPath)) {
            return { ok: false, error: '所选 Cookie 文件不存在' };
        }

        // 若未填域名，先读本地已配置域名；还是空则自动 doctor 选一个可用主域，防止 CLI 等 stdin 挂死
        if (!domain) {
            domain = await readConfigDomain().catch(() => '');
        }
        if (!domain) {
            const doc = await doctor();
            if (doc.ok && doc.recommended) {
                domain = doc.recommended;
            } else {
                domain = 'https://z-lib.gd';
            }
        }
        if (!/^https?:\/\//i.test(domain)) {
            domain = 'https://' + domain;
        }

        const args = ['login', '--domain', domain];
        if (cookiesPath) {
            args.push('--cookies', cookiesPath);
        } else {
            args.push('--email', email, '--password', password);
        }

        const r = await runZlib(args, { timeoutMs: 30000 });
        if (!r.ok) {
            const errMsg = cleanCliError(r.stderr, r.stdout, [password, cookiesPath]);
            return { ok: false, error: errMsg || '登录失败，请检查邮箱密码、可用域名或尝试开启节点' };
        }

        const status = await getStatus({ force: true });
        return {
            ok: !!status.loggedIn,
            status,
            error: status.loggedIn ? '' : '登录命令已返回但未能读取账号状态，请稍后刷新重试'
        };
    }

    /**
     * 退出登录（清空本地会话）
     */
    async function logout() {
        const r = await runZlib(['logout'], { timeoutMs: 10000 });
        const status = await getStatus({ force: true });
        return {
            ok: r.ok || !status.loggedIn,
            status,
            error: r.ok ? '' : cleanCliError(r.stderr, r.stdout)
        };
    }

    /**
     * 「精校源 Pro Max」快速探测 + Top 2 精校版精选
     */
    async function searchTopQuality(rawBookInput, opts = {}) {
        const limit = opts.limit || 2;
        const input = String(rawBookInput || '').replace(/\uFF20/g, '@').trim();
        if (!input) {
            return { ok: false, picked: [], error: '书名不能为空' };
        }
        let titlePart = input;
        let authorPart = String(opts.author || '').trim();
        const atIdx = input.indexOf('@');
        if (atIdx >= 0) {
            titlePart = input.slice(0, atIdx).trim();
            if (!authorPart) authorPart = input.slice(atIdx + 1).trim();
        }
        titlePart = titlePart.replace(/^[《「『]+|[》」』]+$/g, '').trim();
        if (!titlePart) {
            return { ok: false, picked: [], error: '书名不能为空' };
        }

        const st = await getStatus({ force: !!opts.forceStatus });
        if (!st.installed) {
            return { ok: false, notInstalled: true, picked: [], status: st, error: '未找到内置 Z-Library 组件' };
        }
        if (!st.loggedIn) {
            return { ok: false, needLogin: true, picked: [], status: st, error: 'Z-Library 尚未登录' };
        }

        // 第 1 趟：--exact + --ext epub --ext txt（优先最快直出 EPUB/TXT，用 -- 防 - 开头书名被当成 flag）
        const exactArgs = ['search', '--exact', '--ext', 'epub', '--ext', 'txt', '--json', '-n', '30', '--', titlePart];
        const r1 = await runZlib(exactArgs, { timeoutMs: opts.timeoutMs || 18000 });
        let combined = [];
        let lastErr = '';

        if (r1.ok) {
            const j1 = parseJsonLoose(r1.stdout);
            if (j1 && Array.isArray(j1.books)) combined = combined.concat(j1.books);
        } else {
            lastErr = cleanCliError(r1.stderr, r1.stdout);
            if (/not logged in|unauthorized|session/i.test(lastErr)) {
                const st2 = await getStatus({ force: true });
                return { ok: false, needLogin: true, picked: [], status: st2, error: 'Z-Library 登录会话已失效，请重新登录' };
            }
        }

        let evalRes = scoreAndPickTop2(combined, titlePart, authorPart, limit);

        // 第 2 趟：如果 exact EPUB/TXT 有效高分候选不足 limit 条，做非 exact 补召回（应对简繁/标点差异）
        if (evalRes.picked.length < limit) {
            const broadArgs = ['search', '--ext', 'epub', '--ext', 'txt', '--json', '-n', '30', '--', titlePart];
            const r2 = await runZlib(broadArgs, { timeoutMs: opts.timeoutMs || 18000 });
            if (r2.ok) {
                const j2 = parseJsonLoose(r2.stdout);
                if (j2 && Array.isArray(j2.books)) {
                    combined = combined.concat(j2.books);
                    evalRes = scoreAndPickTop2(combined, titlePart, authorPart, limit);
                }
            } else if (!lastErr) {
                lastErr = cleanCliError(r2.stderr, r2.stdout);
            }
        }

        // 第 3 趟：若 EPUB/TXT 仍不足 limit 条，自动补搜 Kindle 格式（AZW3 / MOBI）
        // 解决 Z-Library 大量中文出版精校书仅有 AZW3/MOBI、无 EPUB/TXT 的问题
        let usedKindleFallback = false;
        if (evalRes.picked.length < limit) {
            usedKindleFallback = true;
            const kindleExactArgs = ['search', '--exact', '--ext', 'azw3', '--ext', 'mobi', '--json', '-n', '30', '--', titlePart];
            const r3 = await runZlib(kindleExactArgs, { timeoutMs: opts.timeoutMs || 18000 });
            if (r3.ok) {
                const j3 = parseJsonLoose(r3.stdout);
                if (j3 && Array.isArray(j3.books)) {
                    combined = combined.concat(j3.books);
                    evalRes = scoreAndPickTop2(combined, titlePart, authorPart, limit);
                }
            } else if (!lastErr) {
                lastErr = cleanCliError(r3.stderr, r3.stdout);
            }
        }

        if (evalRes.picked.length < limit) {
            const kindleBroadArgs = ['search', '--ext', 'azw3', '--ext', 'mobi', '--json', '-n', '30', '--', titlePart];
            const r4 = await runZlib(kindleBroadArgs, { timeoutMs: opts.timeoutMs || 18000 });
            if (r4.ok) {
                const j4 = parseJsonLoose(r4.stdout);
                if (j4 && Array.isArray(j4.books)) {
                    combined = combined.concat(j4.books);
                    evalRes = scoreAndPickTop2(combined, titlePart, authorPart, limit);
                }
            } else if (!lastErr) {
                lastErr = cleanCliError(r4.stderr, r4.stdout);
            }
        }

        if (evalRes.picked.length === 0) {
            // 轻量诊断：检查是否全库仅有 PDF 版，给用户直白解释而非含糊报错
            let onlyPdfCount = 0;
            try {
                const pdfRes = await runZlib(['search', '--exact', '--ext', 'pdf', '--json', '-n', '10', '--', titlePart], { timeoutMs: 10000 });
                if (pdfRes.ok) {
                    const jp = parseJsonLoose(pdfRes.stdout);
                    const pdfBooks = (jp && Array.isArray(jp.books)) ? jp.books : [];
                    const qNorm = stripQueryPunct(titlePart);
                    onlyPdfCount = pdfBooks.filter((b) => {
                        const pNorm = stripQueryPunct(extractPrimaryTitle(b && b.name));
                        return pNorm && (pNorm === qNorm || pNorm.startsWith(qNorm));
                    }).length;
                }
            } catch (e) {}

            const emptyHint = onlyPdfCount > 0
                ? `Z-Library 上该书仅有 PDF 版（${onlyPdfCount} 条），暂不自动重排，可改选下方网文源`
                : '未在 Z-Lib 筛出高匹配可重排版本（EPUB/TXT/AZW3/MOBI），可改选下方网文源';

            return {
                ok: true,
                hit: false,
                queryTitle: titlePart,
                queryAuthor: authorPart,
                picked: [],
                totalRaw: evalRes.totalRaw,
                onlyPdfCount,
                emptyHint,
                usedKindleFallback,
                status: st,
                error: lastErr || ''
            };
        }

        return {
            ok: true,
            hit: true,
            queryTitle: titlePart,
            queryAuthor: authorPart,
            picked: evalRes.picked,
            totalRaw: evalRes.totalRaw,
            qualifiedCount: evalRes.qualifiedCount,
            usedKindleFallback,
            status: st
        };
    }

    /**
     * 静默下载指定书籍 ID 到 destDir（windowsHide 零黑框，stderr 进度实时转发）
     */
    async function downloadBook(bookId, destDir, onProgress = null, bookHash = '') {
        let id = String(bookId || '').trim();
        if (!id) return { ok: false, error: '缺少书籍 ID' };
        if (!id.includes(':') && bookHash) {
            id = `${id}:${String(bookHash).trim()}`;
        }
        fs.mkdirSync(destDir, { recursive: true });

        const startedAt = Date.now();
        const beforeFiles = new Set();
        try {
            for (const f of fs.readdirSync(destDir)) beforeFiles.add(f);
        } catch (e) {}

        const args = ['download', '-d', destDir, '--json', '--no-embed', '--', id];
        const r = await runZlib(args, {
            timeoutMs: 10 * 60 * 1000,
            trackDownload: true,
            onStderr: (chunk) => {
                if (typeof onProgress !== 'function') return;
                const clean = String(chunk || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
                if (!clean) return;
                const pctMatch = clean.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
                onProgress({
                    text: clean.split(/\r?\n/).pop().trim(),
                    percent: pctMatch ? Math.min(100, Math.round(parseFloat(pctMatch[1]))) : null
                });
            }
        });

        if (r.cancelled) {
            return { ok: false, cancelled: true, error: '已取消下载' };
        }

        const parsed = parseJsonLoose(r.stdout);
        let savedPath = '';
        if (parsed && typeof parsed === 'object') {
            const cand = parsed.path || parsed.file || parsed.file_path || parsed.saved_path || '';
            if (cand) {
                savedPath = path.isAbsolute(cand) ? cand : path.join(destDir, cand);
            }
        }

        // 双保险：若 JSON 未给出或路径不存在，按时间下界扫描 destDir 新增文件
        if (!savedPath || !fs.existsSync(savedPath)) {
            try {
                const fresh = fs.readdirSync(destDir)
                    .filter((f) => /\.(epub|txt|azw3|mobi|kf8|azw)$/i.test(f))
                    .map((f) => {
                        const full = path.join(destDir, f);
                        const st = fs.statSync(full);
                        return { name: f, full, mtime: Math.max(st.mtimeMs, st.birthtimeMs || 0), isNew: !beforeFiles.has(f) };
                    })
                    .filter((x) => x.isNew || x.mtime >= startedAt - 2000)
                    .sort((a, b) => b.mtime - a.mtime);
                if (fresh.length > 0) savedPath = fresh[0].full;
            } catch (e) {}
        }

        // 无论成败异步刷新配额状态
        getStatus({ force: true }).catch(() => {});

        if (!r.ok || !savedPath || !fs.existsSync(savedPath)) {
            const errMsg = cleanCliError(r.stderr, r.stdout);
            if (/daily limit|quota|limit reached|exceeded/i.test(errMsg)) {
                return { ok: false, quotaExceeded: true, error: '今日 Z-Library 下载配额已用完，请明天再试或切换其他书源' };
            }
            if (/not logged in|unauthorized|session/i.test(errMsg)) {
                return { ok: false, needLogin: true, error: 'Z-Library 登录状态已过期，请点击顶栏重新登录' };
            }
            return { ok: false, error: errMsg || '下载失败，未找到保存的文件' };
        }

        return {
            ok: true,
            filePath: savedPath,
            fileName: path.basename(savedPath),
            ext: path.extname(savedPath).toLowerCase().replace(/^\./, '')
        };
    }

    function cancelDownload() {
        if (activeDownloadChild) {
            activeDownloadCancelled = true;
            try { activeDownloadChild.kill(); } catch (e) {}
            activeDownloadChild = null;
            return { ok: true };
        }
        return { ok: false };
    }

    return {
        resolveZlibBin,
        getStatus,
        doctor,
        login,
        logout,
        searchTopQuality,
        downloadBook,
        cancelDownload
    };
}

module.exports = {
    createZlibManager,
    scoreAndPickTop2,
    extractPrimaryTitle,
    parseSizeBytes,
    toSimpRough
};
