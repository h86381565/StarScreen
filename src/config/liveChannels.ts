import type { LiveChannel } from '../types';

/** 内置 4K 直播频道分组名 */
export const BUILTIN_LIVE_GROUP = '4K超高清';
/** 筛选栏「全部」标识 */
export const LIVE_GROUP_ALL = 'all';

/**
 * 内置 4K 超高清直播频道（全部为公开可访问的 IPTV m3u8 地址）。
 * 2026-12-21 实测可拉流：东方卫视 / 湖南卫视 / 河北卫视 / 苏州 / 江苏卫视 / 南国都市。
 * 每个频道的 urls 第一项为主线路，后续为备用线路，播放失败时自动切换。
 */
export const BUILTIN_LIVE_CHANNELS: LiveChannel[] = [
  {
    id: 'live-dfws4k',
    name: '东方卫视 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: ['https://bp-resource-dfl.bestv.cn/148/3/video.m3u8'],
  },
  {
    id: 'live-hnws4k',
    name: '湖南卫视 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: [
      'http://hlsal-ldvt.qing.mgtv.com/nn_live/nn_x64/dWlwPTEyNy4wLjAuMSZ1aWQ9cWluZy1jbXMmbm5fdGltZXpvbmU9OCZjZG5leF9pZD1hbF9obHNfbGR2dCZ1dWlkPTliODY4NmU5ZTM2YzYwMmMmZT02OTE0NjA0JnY9MSZpZD1ITldTWkdTVCZzPTcwN2RiYTc2YzJjNmJmMTQ4MmUyZGYzOWU2NWM3YWFi/HNWSZGST.m3u8',
    ],
  },
  {
    id: 'live-hbws4k',
    name: '河北卫视 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: ['https://event.pull.hebtv.com/live/live101.m3u8'],
  },
  {
    id: 'live-sz4k',
    name: '苏州 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: [
      'https://tylive.kan0512.com/norecord/csztv4k_4k.m3u8',
      'https://live-auth.51kandianshi.com/szgd/csztv4k_hd.m3u8',
    ],
  },
  {
    id: 'live-jsws4k',
    name: '江苏卫视 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: ['http://8.138.7.223/tv/jsws4k.php'],
  },
  {
    id: 'live-ngds4k',
    name: '南国都市 4K',
    group: BUILTIN_LIVE_GROUP,
    quality: '4K',
    origin: 'builtin',
    urls: [
      'https://tencentplay.gztv.com/live/nanguodushi.m3u8?txSecret=550af55c0ea34ce492748481415b6dfa&txTime=1903e7b17de',
    ],
  },
];

/** 频道名去掉后缀，提取台标用的短名（如「东方卫视 4K」→「东方」） */
export function liveMonogram(name: string): string {
  const core = name
    .replace(/\s*(4K|8K|UHD|超高清|高清|HD)\s*/gi, '')
    .replace(/\s+/g, '')
    .replace(/(卫视|都市|综合|影视|频道)$/g, '');
  return (core || name).slice(0, 2);
}

/** 按频道 id 生成稳定的色相，用于频道占位台标背景 */
export function liveChannelHue(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 360;
  return hash;
}
