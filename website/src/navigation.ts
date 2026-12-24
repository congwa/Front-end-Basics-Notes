import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { bySlug, categories, href, type Note } from './catalog';

// Keep the loaded sidebar scoped to the current subject. Even a deep link has
// chapter navigation without embedding every other subject in each article.
export const onRequest = defineRouteMiddleware(({ locals }) => {
  const route = locals.starlightRoute;
  const current = bySlug.get(route.id);
  if (!current) return;

  const { items } = categories.find(c => c.name === current.category)!;
  const link = (item: Note) => ({
    type: 'link' as const, label: item.title, href: href(item),
    isCurrent: item.slug === current.slug, attrs: {}, badge: undefined,
  });
  const chapters = items.filter(item => item.series === current.series);
  const index = chapters.indexOf(current);
  route.pagination = {
    prev: index > 0 ? link(chapters[index - 1]) : undefined,
    next: index < chapters.length - 1 ? link(chapters[index + 1]) : undefined,
  };
  const groups = Array.from(new Set(items.map(item => item.series)));
  route.sidebar = [
    { type: 'link', label: '← 全部分类', href: '/library/', isCurrent: false, attrs: {}, badge: undefined },
    ...groups.sort((a,b) => Number(b === current.series) - Number(a === current.series))
      .map(name => ({
        type: 'group' as const,
        label: name || current.category,
        collapsed: name !== current.series,
        badge: undefined,
        entries: items.filter(item => item.series === name).map(link),
      })),
  ];
});
