import type { ClassItem, SectionKey, SourceConfig } from '../types';

export type SourceSeed = Omit<SourceConfig, 'enabled'>;

/**
 * 内置 MacCMS V10 采集接口。接口仅提供影片元数据与播放地址索引，
 * 视频流由本地媒体代理转发播放；如遇失效可在「设置 → 数据源」中停用或添加自定义源。
 *
 * 2026-12 实测筛选标准（`npm run probe:sources` / `npm run verify:sources`）：
 *   1. 列表接口延迟（3 次中位数）≤ 700ms；
 *   2. 支持 wd 关键词搜索；
 *   3. 首条 m3u8 可拉流，且视频 CDN 分片吞吐（多影片采样中位数）≥ 0.08 MB/s。
 * 顺序按实测分片吞吐由高到低排列（非凡 ≈ 虎牙 > 暴风 ≈ 量子 > 速博 > 360 > 豪华 ≈ 金鹰）；
 * 光速资源（gs.gszyi.com 持续 0.03 MB/s）等慢速 / 不可直连站点未纳入内置。
 *
 * 演员 / 导演检索：MacCMS 的 wd 参数只有部分站点会同时检索 vod_actor / vod_director，
 * 实测「量子资源」「暴风资源」支持（`wd=刘亦菲` 直接返回演员命中项），其余站点仅检索片名。
 * 应用内搜索已对片名 / 演员 / 导演统一匹配，因此内置源同时保留这两个支持演员检索的站点。
 *
 * 2026-12-21 增补：从 TVBox 多仓配置（短剧.txt / fun.json，87 个站点）中筛出 3 个可直连的
 * MacCMS 接口并纳入内置 —— 滴滴资源（28 个专区分类）、火速资源（6 个伦理分类）、
 * 嘿嘿资源（65 个综合分类，走 Cloudflare 国内线路偶发重置，客户端已做瞬断重试）。
 */
export const BUILTIN_SOURCES: SourceSeed[] = [
  {
    id: 'ffzy',
    name: '非凡资源',
    api: 'https://api.ffzyapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '高速',
    color: '#ff7a45',
  },
  {
    id: 'huya',
    name: '虎牙资源',
    api: 'https://www.huyaapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '低延迟',
    color: '#ffb454',
  },
  {
    id: 'lzzy',
    name: '量子资源',
    api: 'https://lzzyapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '片库',
    color: '#35c2ff',
  },
  {
    id: 'subo',
    name: '速博资源',
    api: 'https://subocj.com/api.php/provide/vod/',
    builtin: true,
    tag: '极速',
    color: '#3ddc97',
  },
  {
    id: 'zy360',
    name: '360资源',
    api: 'https://360zyzz.com/api.php/provide/vod/',
    builtin: true,
    tag: '高清',
    color: '#5aa9ff',
  },
  {
    id: 'hhzy',
    name: '豪华资源',
    api: 'https://hhzyapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '蓝光',
    color: '#c084fc',
  },
  {
    id: 'jinying',
    name: '金鹰资源',
    api: 'https://jyzyapi.com/provide/vod/',
    builtin: true,
    tag: '点播',
    color: '#f97316',
  },
  {
    id: 'baofeng',
    name: '暴风资源',
    api: 'https://apibfzy.com/api.php/provide/vod/',
    builtin: true,
    tag: '演员',
    color: '#a3e635',
  },
  {
    id: 'didi',
    name: '滴滴资源',
    api: 'https://api.ddapi.cc/api.php/provide/vod/',
    builtin: true,
    tag: '专区',
    color: '#fb7185',
    // 该分类仍指向已下线的旧 CDN（抽样 5 条仅 1 条可拉流），从频道筛选中隐藏
    skipCategories: ['三级伦理'],
  },
  {
    id: 'huosu',
    name: '火速资源',
    api: 'https://api.huosuapi.cc/api.php/provide/vod/',
    builtin: true,
    tag: '伦理',
    color: '#e879f9',
    // 韩国 / 日本 / 西方伦理 三个分类抽样全部 404，仅保留国产 / 香港 / 台湾伦理
    skipCategories: ['韩国伦理', '日本伦理', '西方伦理'],
  },
  {
    id: 'hehe',
    name: '嘿嘿资源',
    api: 'https://api.heiapi.cc/api.php/provide/vod/',
    builtin: true,
    tag: '综合',
    color: '#60a5fa',
    // 嘿嘿自有分类（走 v.heicdn.com）基本可播；从火速同步来的旧伦理分类多为 404，
    // 另「日本AV」「传媒厂商」分类列表为空，一并隐藏
    skipCategories: ['三级伦理', '韩国伦理', '日本伦理', '西方伦理', '日本AV', '传媒厂商'],
  },
];

export const CUSTOM_SOURCE_COLORS = ['#3ddc97', '#ffb454', '#5aa9ff', '#f472b6', '#c084fc', '#f97316'];

export interface SectionDef {
  key: SectionKey;
  label: string;
  title: string;
  subtitle: string;
  aliases: string[];
  fallback: ClassItem[];
}

export const SECTIONS: Record<SectionKey, SectionDef> = {
  movie: {
    key: 'movie',
    label: '电影',
    title: '电影频道',
    subtitle: '院线大片、口碑佳片与经典电影合集',
    aliases: [
      '动作片',
      '喜剧片',
      '爱情片',
      '科幻片',
      '恐怖片',
      '惊悚片',
      '剧情片',
      '战争片',
      '动画片',
      '悬疑片',
      '犯罪片',
      '奇幻片',
      '灾难片',
      '古装片',
      '历史片',
      '家庭篇',
      '西部片',
      '邵氏电影',
      'Netflix电影',
    ],
    fallback: [
      { id: '6', name: '动作片' },
      { id: '7', name: '喜剧片' },
      { id: '8', name: '爱情片' },
      { id: '9', name: '科幻片' },
      { id: '10', name: '恐怖片' },
      { id: '11', name: '剧情片' },
      { id: '12', name: '战争片' },
    ],
  },
  series: {
    key: 'series',
    label: '剧集',
    title: '剧集频道',
    subtitle: '热播国剧、海外剧集与高分短剧一网打尽',
    aliases: [
      '国产剧',
      '大陆剧',
      '内地剧',
      '香港剧',
      '港澳剧',
      '台湾剧',
      '美国剧',
      '欧美剧',
      '韩国剧',
      '韩剧',
      '日本剧',
      '日剧',
      '海外剧',
      '泰国剧',
      '马泰剧',
      '短剧',
      'Netflix自制剧',
    ],
    fallback: [
      { id: '13', name: '国产剧' },
      { id: '14', name: '香港剧' },
      { id: '15', name: '台湾剧' },
      { id: '16', name: '美国剧' },
      { id: '22', name: '韩国剧' },
      { id: '23', name: '日本剧' },
      { id: '24', name: '海外剧' },
      { id: '37', name: '泰国剧' },
    ],
  },
  variety: {
    key: 'variety',
    label: '综艺',
    title: '综艺频道',
    subtitle: '热门真人秀、脱口秀与音乐舞台',
    aliases: ['大陆综艺', '港台综艺', '日韩综艺', '欧美综艺'],
    fallback: [
      { id: '25', name: '大陆综艺' },
      { id: '26', name: '港台综艺' },
      { id: '27', name: '日韩综艺' },
      { id: '28', name: '欧美综艺' },
    ],
  },
  anime: {
    key: 'anime',
    label: '动漫',
    title: '动漫频道',
    subtitle: '国漫、日番与欧美动画持续更新',
    aliases: [
      '国产动漫',
      '中国动漫',
      '日韩动漫',
      '日本动漫',
      '欧美动漫',
      '港台动漫',
      '海外动漫',
      '动画片',
      '动画电影',
      '动漫电影',
      '有声动漫',
      '漫剧',
      'AI漫剧',
    ],
    fallback: [
      { id: '29', name: '国产动漫' },
      { id: '30', name: '日韩动漫' },
      { id: '31', name: '欧美动漫' },
    ],
  },
  ethics: {
    key: 'ethics',
    label: '伦理片',
    title: '伦理片频道',
    subtitle: '日韩伦理、情感纠葛与话题佳作',
    aliases: [
      '伦理片',
      '理论片',
      '伦理剧',
      '情色片',
      '福利片',
      '三级片',
      'R级片',
      // 专区 / 传媒类采集站分类（滴滴资源、火速资源、嘿嘿资源等）。
      // 这些站的「伦理」分类名（三级伦理 / 韩国伦理 / 日本伦理 / 西方伦理）多指向已下线的
      // 旧 CDN，因此把仍可播的专区 / 传媒 / 无码有码分类排在前面，
      // 这样「全部」聚合与前几个分类胶囊优先落在可播内容上。
      '国产专区',
      '国产视频',
      '国产自拍',
      '国产偷拍',
      '国产探花',
      '国产主播',
      '国产户外',
      '黑料吃瓜',
      '主播视讯',
      '网黄自制',
      '短视频',
      '日本AV',
      '欧美AV',
      '欧美性爱',
      '日本无码',
      '日本有码',
      '中文字幕',
      '中字无码',
      '中字有码',
      '传媒厂商',
      '麻豆传媒',
      '91制片厂',
      '蜜桃传媒',
      '蜜桃影像传媒',
      '果冻传媒',
      '天美传媒',
      '精东影业',
      '星空传媒',
      '星空无限传媒',
      '皇家华人',
      '起点传媒',
      '渡边传媒',
      '葫芦影业',
      '红斯灯影像',
      'SA传媒',
      '水果派解说',
      '糖心Vlog',
      '性视界',
      '其他传媒',
      '扣扣传媒',
      '爱豆传媒',
      '乌托邦传媒',
      '爱神传媒',
      '香蕉传媒',
      '大象传媒',
      '特殊嗜好',
      'SM调教',
      '绿帽换妻',
      '乱伦系列',
      '男同系列',
      '女同系列',
      '成人动漫',
      '美女写真',
      '黑料事件',
      '台北娜娜',
      '玩偶姐姐',
      '饼干姐姐',
      '黑椒盖饭',
      '冉冉学姐',
      '小水水',
      '柚子猫',
      '捅主任',
      '鸡教练',
      '刘玥',
      '米菲兔',
      // 旧版伦理分类：火速资源仍在使用（国产 / 香港 / 台湾伦理可播），排在最后
      '三级伦理',
      '国产伦理',
      '香港伦理',
      '台湾伦理',
      '韩国伦理',
      '日本伦理',
      '西方伦理',
      '欧美伦理',
      '亚洲伦理',
    ],
    fallback: [{ id: '34', name: '伦理片' }],
  },
  short: {
    key: 'short',
    label: '短剧',
    title: '短剧频道',
    subtitle: '高能反转、一刷到底的精品短剧',
    aliases: ['短剧', '爽文短剧', 'ai短剧', '反转爽剧', '脑洞悬疑', '年代穿越', '穿越年代', '古装仙侠', '现代都市', '女频恋爱', '言情总裁', '重生民国', '成长逆袭'],
    fallback: [{ id: '41', name: '短剧' }],
  },
};

export const SECTION_LIST: SectionDef[] = [
  SECTIONS.movie,
  SECTIONS.series,
  SECTIONS.variety,
  SECTIONS.anime,
  SECTIONS.ethics,
  SECTIONS.short,
];

export function isSectionKey(value: string): value is SectionKey {
  return value in SECTIONS;
}

/**
 * 把当前数据源的分类列表映射成界面使用的子分类（按别名白名单顺序），
 * 避免不同采集站分类 ID 顺序差异导致筛选项错位。
 */
export function resolveSectionCategories(
  section: SectionKey,
  classes: ClassItem[],
  skipNames?: string[]
): ClassItem[] {
  const def = SECTIONS[section];
  const skip = new Set(skipNames || []);
  const usable = classes.filter((cls) => cls && cls.name && !skip.has(cls.name));
  const matched: ClassItem[] = [];
  const seen = new Set<string>();
  const seenNames = new Set<string>();
  for (const alias of def.aliases) {
    for (const cls of usable) {
      // 同一名称在部分源里对应多个分类 ID（如嘿嘿资源的两个「水果派解说」），只保留第一个
      if (cls.name === alias && !seen.has(cls.id) && !seenNames.has(cls.name)) {
        seen.add(cls.id);
        seenNames.add(cls.name);
        matched.push(cls);
      }
    }
  }
  if (matched.length > 0) return matched;
  // 非标准分类体系的采集源（如专区类站点，分类 ID 从 20 起）：若标准 fallback ID
  // 在该源中不存在，则直接展示该源的真实分类，避免整个频道空白。
  if (usable.length > 0 && !def.fallback.some((fb) => classes.some((cls) => cls.id === fb.id))) {
    const real = usable.filter((cls) => !/教程|公告|合作/.test(cls.name));
    if (real.length > 0) return real;
  }
  return def.fallback;
}
