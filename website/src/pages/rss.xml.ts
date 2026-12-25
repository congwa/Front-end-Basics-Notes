import rss from '@astrojs/rss';
import { latest, href } from '../catalog';
import type { APIContext } from 'astro';

export function GET({ site }: APIContext) {
  const title = '狗哥 · AI 时代的全栈工程师';
  return rss({
    title,
    description: '狗哥的技术笔记与源码解读',
    site: site!,
    items: latest.slice(0, 40).map(item => ({
      title: item.title, description: item.description, link: href(item),
      categories: [item.category], pubDate: new Date(item.date + 'T00:00:00+08:00'),
    })),
    customData: `<language>zh-CN</language><image><url>${new URL('/icons/gouge-64.png', site)}</url><title>${title}</title><link>${site}</link><width>64</width><height>64</height></image>`,
  });
}
