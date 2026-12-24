import notes from './catalog.json';

export type Note = (typeof notes)[number];

export const href = (item: Note) => '/' + item.slug + '/';
export const source = (item: Note) =>
  'https://github.com/congwa/Front-end-Basics-Notes/blob/main/' +
  item.source.split('/').map(encodeURIComponent).join('/');

export const all = notes.sort((a, b) => a.order - b.order);
export const bySlug = new Map(all.map(item => [item.slug, item]));
export const latest = all
  .filter(item => !item.toc && item.category !== '配图说明')
  .sort((a, b) => b.date.localeCompare(a.date) || a.order - b.order);

function groupBy(entries: Note[], key: (item: Note) => string) {
  const map = new Map<string, Note[]>();
  for (const item of entries) {
    const id = key(item);
    if (!map.has(id)) map.set(id, []);
    map.get(id)!.push(item);
  }
  return Array.from(map, ([name, items]) => ({ name, items }));
}

export const months = groupBy(latest, item => item.date.slice(0, 7));
export const categories = groupBy(all, item => item.category)
  .sort((a, b) => b.items.length - a.items.length);
export const series = groupBy(all.filter(n => n.series), n => n.category + '/' + n.series)
  .filter(group => group.items.length > 1)
  .map(({items}) => ({
    name: items[0].series, items, category: items[0].category,
    first: items.find(n => n.toc) ?? items[0],
    count: items.filter(n => !n.toc).length,
  }))
  .sort((a,b) => b.count - a.count);
export const featured = [ /nsh/i, /agents anywhere/i, /langchain v1/i, /rag/i ]
  .map(pattern => series.find(s => pattern.test(s.name)))
  .filter(s => !!s);
for (const item of series) {
  if (featured.length >= 4) break;
  if (!featured.includes(item)) featured.push(item);
}
