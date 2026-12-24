'use strict';

const privateView = location.pathname.endsWith('/private/');
if (privateView) {
  document.getElementById('scope').textContent = '访客路径展示同一访客在同一 UTC 自然日内连续访问的前 8 个页面。';
}

const periods = { today: '今日', yesterday: '昨日', '7d': '近 7 天', '30d': '近 30 天' };
const views = { reading: '阅读概览', traffic: '访问分析', actions: '互动事件' };
const metrics = {
  pv: '浏览量', uv: '访客数', clicks: '文章点击', avg_seconds: '平均阅读', depth: '平均深度', completion: '完成率',
};
const labels = {
  article_click: '文章点击', search: '站内搜索', code_copy: '复制代码', code_expand: '展开代码',
  pwa_install: '安装 PWA', pwa_open: '独立窗口访问', offline_read: '离线阅读', rss_click: '点击 RSS',
  home: '首页', timeline: '时间线', topics: '专题', library: '分类',
  sidebar: '侧栏', pagination: '上下篇', article: '正文链接', offline: '离线页',
  Desktop: '电脑', Mobile: '手机', Tablet: '平板', Direct: '直接访问', Other: '其他',
};
const perPage = 15;
const $ = id => document.getElementById(id);
const number = value => value.toLocaleString('zh-CN');
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function format(key, value) {
  if (value == null) return '—';
  if (key === 'depth' || key === 'completion') return number(Math.round(value * 10) / 10) + '%';
  if (key !== 'avg_seconds') return number(value);
  const seconds = Math.round(value);
  return seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒';
}

function element(tag, cls, ...content) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...content);
  return node;
}

function heading(text, extra = '') {
  return element('div', 'heading', element('h2', '', text), extra);
}

function empty(text = '所选周期暂无数据') {
  return element('p', 'empty', text);
}

// The URL owns all navigation state, including filters, sorting and pagination.
function route() {
  const params = new URLSearchParams(location.search);
  const option = (key, choices, fallback) => Object.hasOwn(choices, params.get(key)) ? params.get(key) : fallback;
  return {
    period: option('period', periods, '7d'), view: option('view', views, 'reading'),
    category: params.get('category') || '', series: params.get('series') || '',
    sort: option('sort', metrics, 'pv'), asc: params.get('asc') === '1', page: Math.max(1, parseInt(params.get('page'), 10) || 1),
  };
}

function link(text, changes, id, current = false) {
  const a = element('a', '', text);
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  a.href = '?' + params;
  a.dataset.nav = id;
  if (current) a.setAttribute('aria-current', 'page');
  return a;
}

function navigation(state) {
  for (const [id, key, options] of [['views', 'view', views], ['periods', 'period', periods]]) {
    $(id).replaceChildren(...Object.entries(options).map(([value, text]) =>
      link(text, { [key]: value, ...(key === 'period' ? { page: null } : {}) }, value, state[key] === value)
    ));
  }
  document.title = views[state.view] + ' · ' + periods[state.period] + ' · 狗哥';
}

function overview(summary) {
  const list = element('dl', 'metrics');
  for (const [key, name] of Object.entries(metrics)) {
    const value = element('dd', '', format(key, summary[key]));
    if (key === 'avg_seconds') {
      value.className = 'duration';
      value.title = number(summary.samples) + ' 次有效阅读';
    } else if (summary[key] >= 1000000) {
      value.title = value.textContent;
      value.textContent = compact.format(summary[key]);
    }
    list.append(element('div', '', element('dt', '', name), value));
  }
  return list;
}

function svg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function trend({ trend: data, period, generated_at }) {
  const legend = element('div', 'legend', element('span', 'pv', '浏览量 PV'), element('span', 'uv', '访客数 UV'));
  const section = element('section', 'trend', heading('访问趋势', legend));
  if (!data.some(item => item.pv)) {
    section.append(empty('所选周期暂无访问'));
    return section;
  }

  const peak = Math.max(...data.map(item => item.pv));
  const base = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)));
  const step = [1, 2, 3, 5, 7, 10].find(n => n * base * 4 >= peak) * base;
  const axis = element('div', 'axis', ...[4, 3, 2, 1, 0].map(n => element('span', '', number(n * step))));
  const chart = svg('svg', { viewBox: '0 0 1000 200', preserveAspectRatio: 'none', 'aria-hidden': true });
  const points = element('div', 'points');
  const x = i => Math.round((i + .5) * 1000 / data.length);
  // Leave future hours blank rather than drawing a drop to zero.
  const hour = (new Date(generated_at).getUTCHours() + 8) % 24;
  const observations = period === 'today' ? data.slice(0, hour + 1) : data;
  for (const key of ['pv', 'uv']) {
    const line = observations.map((d, i) => x(i) + ',' + (200 - 50 * d[key] / step)).join(' ');
    if (observations.length === 1) {
      chart.append(svg('line', { class: key, x1: x(0) - 15, x2: x(0) + 15, y1: 200 - 50 * data[0][key] / step,
        y2: 200 - 50 * data[0][key] / step, 'vector-effect': 'non-scaling-stroke' }));
    }
    if (key === 'pv') chart.append(svg('polygon', { points: x(0) + ',200 ' + line + ' ' + x(observations.length - 1) + ',200' }));
    chart.append(svg('polyline', { class: key, points: line, 'vector-effect': 'non-scaling-stroke' }));
  }
  const details = element('details', 'data', element('summary', '', data.length === 24 ? '每小时明细' : '每日明细'));
  details.id = 'trend-data';
  const table = element('table', '', element('thead', '', element('tr', '',
    element('th', '', '时间'), element('th', '', '浏览量'), element('th', '', '访客数'))));
  const rows = element('tbody');
  const interval = Math.ceil(data.length / 8);
  data.forEach(({ label, pv, uv }, i) => {
    const tip = element('span', 'tip', label, element('span', '', '浏览量 ' + number(pv)), element('span', '', '访客数 ' + number(uv)));
    const point = element('div', i < data.length / 2 ? 'start' : 'end');
    if (i < observations.length) point.append(tip);
    const last = i === data.length - 1;
    if (last || (i % interval === 0 && i <= data.length - interval / 2 - 1)) {
      point.append(element('span', last || i % (2 * interval) === 0 ? 'tick' : 'tick extra', label));
    }
    points.append(point);
    if (i < observations.length) rows.append(element('tr', '', element('th', '', label), element('td', '', number(pv)), element('td', '', number(uv))));
  });
  table.append(rows);
  details.append(table);
  const plot = element('div', 'plot', axis, element('div', 'graph', chart, points));
  plot.setAttribute('aria-hidden', 'true');
  section.append(plot, details);
  return section;
}

function filter(items, state, key, all) {
  const values = new Set(items.map(item => item[key]).filter(Boolean));
  if (state[key]) values.add(state[key]);
  if (!values.size) return '';
  const details = element('details', 'filter', element('summary', '', state[key] || all));
  details.id = key;
  details.setAttribute('name', 'filter');
  const choices = ['', ...Array.from(values).sort((a, b) => a.localeCompare(b, 'zh-CN'))];
  details.append(element('nav', '', ...choices.map(value =>
    link(value || all, { [key]: value, page: null, ...(key === 'category' ? { series: null } : {}) },
      key + '-' + value, state[key] === value))));
  return details;
}

function articleLink(article) {
  const title = article.title || article.path;
  const url = new URL('https://sub2.org/');
  url.pathname = article.path;
  const a = element('a', '', title);
  a.href = url.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.dataset.article = article.path;
  return element('th', '', a, element('small', '', [...new Set([article.category, article.series].filter(Boolean))].join(' · ')));
}

function articles(data, state) {
  const { sort, asc, series, category } = state;
  const byCategory = data.filter(a => !category || a.category === category);
  const matches = byCategory.filter(a => !series || a.series === series);
  const section = element('section', 'ranking', heading('文章排行', element('div', 'filters',
    filter(data, state, 'category', '全部分类'), filter(byCategory, state, 'series', '全部专题'))));
  if (!matches.length) {
    section.append(empty(category || series ? '所选分类或专题暂无访问，请切换筛选条件。' : '所选周期暂无文章访问'));
    return section;
  }
  matches.sort((a, b) => {
    if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null);
    return (asc ? 1 : -1) * (a[sort] - b[sort]);
  });

  const pages = Math.ceil(matches.length / perPage);
  const page = Math.min(state.page, pages);
  const head = element('tr', '', element('th', '', number(matches.length) + ' 篇文章'));
  for (const [key, label] of Object.entries(metrics)) {
    const active = key === sort;
    const next = link(label + (active ? asc ? ' ↑' : ' ↓' : ''), { sort: key, asc: active && !asc ? 1 : null, page: null }, 'sort-' + key);
    const cell = element('th', '', next);
    if (active) cell.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
    head.append(cell);
  }
  const rows = element('tbody');
  for (const article of matches.slice((page - 1) * perPage, page * perPage)) {
    const row = element('tr', '', articleLink(article));
    for (const key of Object.keys(metrics)) {
      const cell = element('td', key === sort ? 'active' : '', format(key, article[key]));
      cell.dataset.label = metrics[key];
      if (key === 'avg_seconds') cell.title = number(article.samples) + ' 次有效阅读';
      if (key === 'depth' && article.depth != null) {
        const meter = element('progress');
        meter.max = 100;
        meter.value = article.depth || 0;
        meter.setAttribute('aria-hidden', 'true');
        cell.append(meter);
      }
      row.append(cell);
    }
    rows.append(row);
  }
  section.append(element('div', 'scroll', element('table', '', element('thead', '', head), rows)));
  if (pages > 1) {
    const nav = element('nav', 'pagination');
    nav.setAttribute('aria-label', '文章分页');
    for (let i = 1; i <= pages; i++) {
      if (i === 1 || i === pages || Math.abs(i - page) <= 1) nav.append(link(i, { page: i }, 'page-' + i, page === i));
      else if (Math.abs(i - page) === 2) nav.append('…');
    }
    section.append(nav);
  }
  return section;
}

function breakdown(key, title, items, total, unit) {
  const section = element('section', '', heading(title, element('small', '', number(total) + ' ' + unit)));
  if (!items.length) {
    section.append(empty());
    return section;
  }
  const list = element('ol', 'bars');
  for (const { name, count } of items) {
    const label = key === 'entrances' && name === 'search' ? '搜索结果' : Object.hasOwn(labels, name) ? labels[name] : name;
    const bar = element('progress');
    bar.max = total || 1;
    bar.value = count;
    bar.setAttribute('aria-hidden', 'true');
    const percent = total ? format('depth', count * 100 / total) : '—';
    list.append(element('li', '', element('span', '', label), bar, number(count), element('small', '', percent)));
  }
  if (items.length > 8) {
    const toggle = element('details', 'more', element('summary', '', '查看全部 ' + items.length + ' 项'));
    toggle.id = 'more-' + key;
    section.append(toggle);
  }
  section.append(list);
  return section;
}

function traffic(data) {
  const counts = element('div', 'split');
  for (const [key, title] of Object.entries({ sources: '访问来源', devices: '设备类型', browsers: '浏览器', systems: '操作系统' })) {
    counts.append(breakdown(key, title, data[key], data.summary.pv, '次浏览'));
  }
  const bots = breakdown('bots', '爬虫流量', data.bots, data.summary.bots, '次请求');
  if (!privateView || !Array.isArray(data.journeys)) return [counts, bots];
  const paths = element('section', 'paths', heading('访客路径', element('small', '', '会话次数')));
  if (!data.journeys.length) paths.append(empty('暂无连续访问记录'));
  for (const journey of data.journeys) {
    const steps = element('ol', '', ...journey.steps.map(step => element('li', '', step)));
    paths.append(element('div', '', steps, number(journey.count)));
  }
  return [counts, paths, bots];
}

function actions(data) {
  const total = data.events.reduce((sum, item) => sum + item.count, 0);
  const counts = element('div', 'split',
    breakdown('events', '事件统计', data.events, total, '次触发'),
    breakdown('entrances', '文章入口', data.entrances, data.summary.clicks, '次点击'));
  if (!privateView || !Array.isArray(data.searches) || !Array.isArray(data.empty_searches)) return [counts];
  const onlyEmpty = new URLSearchParams(location.search).get('empty') === '1';
  const links = element('nav', 'choices', link('全部', { empty: null }, 'all-search', !onlyEmpty), link('无结果', { empty: 1 }, 'empty-search', onlyEmpty));
  links.setAttribute('aria-label', '按搜索结果筛选');
  const search = element('section', 'searches', heading('搜索词', links));
  const rows = element('tbody');
  const list = onlyEmpty ? data.empty_searches : data.searches;
  for (const { query, count, empty } of list) {
    rows.append(element('tr', '', element('th', '', query === '[redacted]' ? '已隐藏' : query),
      element('td', '', number(count)), element('td', '', number(empty))));
  }
  const head = element('tr', '', element('th', '', '关键词'), element('th', '', '搜索次数'), element('th', '', '无结果次数'));
  search.append(rows.children.length ? element('table', '', element('thead', '', head), rows) : empty());
  return [counts, search];
}

function render(data, state) {
  const root = $('report');
  const prior = document.activeElement;
  const opened = [...root.querySelectorAll('details[open]')].map(d => d.id);
  const position = root.querySelector('.scroll')?.scrollLeft || 0;
  const parts = state.view === 'traffic' ? traffic(data) : state.view === 'actions' ? actions(data)
    : [overview(data.summary), trend(data), articles(data.articles, state)];
  root.replaceChildren(...parts);
  for (const id of opened) if ($(id)) $(id).open = true;
  const scroll = root.querySelector('.scroll');
  if (scroll) scroll.scrollLeft = position;
  if (prior && !prior.isConnected) {
    const target = [...root.querySelectorAll('a')].find(a => prior.dataset.nav && a.dataset.nav === prior.dataset.nav ||
      prior.dataset.article && a.dataset.article === prior.dataset.article);
    (target || $(prior.parentElement?.id)?.querySelector('summary'))?.focus({ preventScroll: true });
  }
  $('online').hidden = false;
  $('online').textContent = number(data.online) + ' 人在线';
  $('online').title = '最近 5 分钟内的访客';
  $('timestamp').textContent = '北京时间 ' + time.format(new Date(data.generated_at)) + ' 更新';
}

let report;
let pending;
let timer;

async function refresh() {
  clearTimeout(timer);
  pending?.abort();
  const request = new AbortController();
  pending = request;
  const { period } = route();
  const timeout = setTimeout(() => request.abort(), 15000);
  if (!report) $('status').textContent = '正在读取统计数据…';
  try {
    const response = await fetch('./api/report?period=' + period, { cache: 'no-store', redirect: 'manual', signal: request.signal });
    if (request !== pending) return;
    if (response.status === 401 || response.status === 403 || response.type === 'opaqueredirect') {
      report = null;
      $('report').replaceChildren();
      $('timestamp').textContent = '';
    }
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== pending) return;
    if (data.period !== period) throw new Error();
    render(data, route());
    report = data;
    $('status').replaceChildren();
  } catch {
    if (request !== pending) return;
    const reload = element('a', '', '重新加载');
    reload.href = location.search || './';
    $('online').hidden = true;
    const message = privateView ? '无法读取报表，请检查网络或登录状态。' : '暂时无法读取统计数据。';
    $('status').replaceChildren(report ? '更新失败，仍显示上次数据。' : message, reload);
  } finally {
    clearTimeout(timeout);
    if (request === pending) {
      pending = null;
      if (!document.hidden) timer = setTimeout(refresh, 60000);
    }
  }
}

function navigate() {
  const state = route();
  navigation(state);
  if (report?.period === state.period) {
    render(report, state);
    if ($('status').textContent) refresh();
  } else {
    report = null;
    $('report').replaceChildren();
    $('timestamp').textContent = '';
    $('online').hidden = true;
    refresh();
  }
}

document.addEventListener('click', event => {
  const a = event.target.closest('a[data-nav]');
  const filter = event.target.closest('.filter');
  for (const menu of document.querySelectorAll('.filter[open]')) {
    if (menu !== filter || a) menu.open = false;
  }
  if (!a || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  if (a.href !== location.href) history.pushState(null, '', a.href);
  navigate();
  const id = a.dataset.nav;
  const newLink = [...document.querySelectorAll('a[data-nav]')].find(node => node.dataset.nav === id);
  (filter?.id ? $(filter.id)?.querySelector('summary') : newLink)?.focus({ preventScroll: true });
  if (id.startsWith('page-')) document.querySelector('.ranking')?.scrollIntoView();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const menu = document.querySelector('.filter[open]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
window.addEventListener('popstate', navigate);
window.addEventListener('online', refresh);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else refresh();
});
navigate();
