import type { ClassItem, SectionKey, SourceConfig } from '../types';

export type SourceSeed = Omit<SourceConfig, 'enabled'>;

/**
 * 内置 MacCMS V10 采集接口。接口仅提供影片元数据与播放地址索引，
 * 视频流由本地媒体代理转发播放；如遇失效可在「设置 → 数据源」中停用或添加自定义源。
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
    id: 'wujin',
    name: '无尽资源',
    api: 'https://api.wujinapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '蓝光',
    color: '#35c2ff',
  },
  {
    id: 'zuid',
    name: '最大资源',
    api: 'https://api.zuidapi.com/api.php/provide/vod/',
    builtin: true,
    tag: '超清',
    color: '#9d8cff',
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
      '剧情片',
      '战争片',
      '动画片',
      '悬疑片',
      '犯罪片',
      '奇幻片',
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
    aliases: ['国产剧', '香港剧', '台湾剧', '美国剧', '韩国剧', '日本剧', '海外剧', '泰国剧', '短剧', 'Netflix自制剧'],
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
    aliases: ['国产动漫', '日韩动漫', '欧美动漫', '港台动漫', '海外动漫', '动画片', '有声动漫', '漫剧'],
    fallback: [
      { id: '29', name: '国产动漫' },
      { id: '30', name: '日韩动漫' },
      { id: '31', name: '欧美动漫' },
    ],
  },
  doc: {
    key: 'doc',
    label: '纪录片',
    title: '纪录片频道',
    subtitle: '自然、历史与人文纪实影像',
    aliases: ['纪录片', '记录片'],
    fallback: [{ id: '21', name: '纪录片' }],
  },
  short: {
    key: 'short',
    label: '短剧',
    title: '短剧频道',
    subtitle: '高能反转、一刷到底的精品短剧',
    aliases: ['短剧', '反转爽剧', '脑洞悬疑', '年代穿越', '古装仙侠', '现代都市', '女频恋爱'],
    fallback: [{ id: '41', name: '短剧' }],
  },
};

export const SECTION_LIST: SectionDef[] = [
  SECTIONS.movie,
  SECTIONS.series,
  SECTIONS.variety,
  SECTIONS.anime,
  SECTIONS.doc,
  SECTIONS.short,
];

export function isSectionKey(value: string): value is SectionKey {
  return value in SECTIONS;
}

/**
 * 把当前数据源的分类列表映射成界面使用的子分类（按别名白名单顺序），
 * 避免不同采集站分类 ID 顺序差异导致筛选项错位。
 */
export function resolveSectionCategories(section: SectionKey, classes: ClassItem[]): ClassItem[] {
  const def = SECTIONS[section];
  const matched: ClassItem[] = [];
  const seen = new Set<string>();
  for (const alias of def.aliases) {
    for (const cls of classes) {
      if (cls.name === alias && !seen.has(cls.id)) {
        seen.add(cls.id);
        matched.push(cls);
      }
    }
  }
  if (matched.length > 0) return matched;
  return def.fallback;
}
