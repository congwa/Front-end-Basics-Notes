// 从已跟踪的笔记生成 Starlight 文档和搜索、导航共用的目录。原稿与示例工程始终只读。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, extname, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unified } from 'unified'
import parse from 'remark-parse'
import gfm from 'remark-gfm'
import { visit, SKIP } from 'unist-util-visit'
import { toString } from 'mdast-util-to-string'
import { slug as headingId } from 'github-slugger'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = resolve(root, 'website/src/content/docs')
const media = resolve(root, 'website/public/media')
const markdown = unified().use(parse).use(gfm)
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 ** 2 })
const digest = value => createHash('sha256').update(value).digest('hex')
const ordered = new Intl.Collator('zh-CN', { numeric: true })
const groups = {
  '1-vue': ['vue', 'Vue'], '1-情绪管理': ['mind', '情绪管理'], '10-网络': ['network', '网络'],
  '11-单元测试': ['testing', '单元测试'], '2-react': ['react', 'React'],
  '4-前端构建和新型框架分析': ['frameworks', '前端框架'], '5-javascript': ['javascript', 'JavaScript'],
  '6-typescript': ['typescript', 'TypeScript'], '7-前端': ['frontend', '前端'],
  '8-css和新型构建技术': ['css', 'CSS'], '9-animation': ['animation', '动画'],
  'a-算法与数据结构': ['algorithms', '算法与数据结构'], 'ai-ai技术': ['ai', 'AI 技术'],
  'b-biomed': ['biomed', '生物医学'], 'c-操作系统原理': ['os', '操作系统'],
  'd-微信小程序': ['miniprogram', '微信小程序'], 'dd-d2': ['d2', 'D2'],
  'e-github-cli': ['github', 'GitHub'], 'f-database': ['database', '数据库'],
  'f-flutter': ['flutter', 'Flutter'], 'g-golang': ['go', 'Go'],
  'h-后端': ['backend', '分布式与后端'], imgs: ['illustrations', '配图说明'],
  'k-docker': ['docker', 'Docker'], 'l-linux': ['linux', 'Linux'],
  'n-nodejs': ['nodejs', 'Node.js'], 'p-python': ['python', 'Python'],
  'r-软考高项': ['pmp', '软考高项'], 's-nginx': ['nginx', 'Nginx'],
  'sw-switch': ['switch', 'Switch'], 'sy-摄影学习': ['photography', '摄影'],
  'v-vscode': ['vscode', 'VS Code'], 'w-wordpress': ['wordpress', 'WordPress'],
  'z-电脑环境': ['tools', '电脑环境'], 'zl-自律': ['journal', '自律'],
  'zz-沟通原则': ['communication', '沟通'], 'zzz-停车': ['parking', '停车'],
}
const seriesNames = {
  'nsh源码解密': 'nsh 源码解密', 'agents-anywhere源码解密': 'Agents Anywhere 源码解密',
  'langchain_v1': 'LangChain v1', rag: 'RAG', 'z_old langchain-classic（old）': 'LangChain Classic',
  'z_old plan（old）': '早期规划', '1-redis': 'Redis', '3-sql语句训练': 'SQL 训练',
  '1-base': '基础', '3-package': '常用包', '2-book': 'Go 读书笔记', '5-tools': 'Go 工具',
  '2026-10_DSH流式Markdown渲染教程': 'DSH 流式 Markdown', '2-stream': 'Node.js 流',
}
const aliases = {
  'nsh源码解密': 'nsh', 'agents-anywhere源码解密': 'agents-anywhere',
  'Web应用安全的八层防线': 'web-security', '业务中的锁与事务：16种场景与失败恢复': 'locks-and-transactions',
  '分布式理论': 'distributed', '分布式协调与同步': 'coordination', '方案': 'design',
  '以史为鉴，openai sse 到 websocket 的演进': 'openai-sse-websocket',
}
const legacy = new Set([
  'study/ai-ai技术/langchain_v1/LangChain ReAct 思维模式发展史：从 Classic 到 v1',
  'study/ai-ai技术/langchain_v1/LangChain(早期) ReAct 思维链模式完整解析 - AgentExecutor模式 - langchain_classic',
  'study/ai-ai技术/方案/以史为鉴，openai sse 到 websocket 的演进',
])
const relocated = {
  'study/2-react/fetch.md': 'study/7-前端/fetch.md',
  'study/c-操作系统原理/进程管理.md': 'study/c-操作系统原理/操作系统原理LINUX版-徐德民/进程管理.md',
  'study/imgs/raft_node1.png': 'study/imgs/Raft_node1.png',
  'study/img/cav-diff.png': 'study/imgs/cva-diff.png',
  'study/7-base/1px问题思考.md': 'study/7-前端/1px问题思考.md',
  'study/g-golang/1-base/5-信号量/readme.md': 'study/g-golang/3-package/16-semaphore/readme.md',
  '13-grid-mobile': 'study/9-animation/13-grid-mobile',
  'study/d-微信小程序': 'study/d-微信小程序/1-小程序组成原理',
}

function segment(name) {
  if (Object.hasOwn(aliases, name)) return aliases[name]
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
  return ascii === name.toLowerCase() ? ascii : [ascii, digest(name).slice(0, 8)].filter(Boolean).join('-')
}

function metadata(source) {
  const [, group, ...path] = source.split('/')
  const [prefix, category] = Object.hasOwn(groups, group) ? groups[group] : [segment(group), group.replace(/^\w+-/, '')]
  const file = path.pop().replace(/\.md$/i, '')
  const index = /^(readme|index)$/i.test(file)
  const series = path.length ? seriesNames[path[0]] ?? path[0].replace(/^\d+-/, '') : ''
  const route = [prefix, ...path.map(segment)]
  const chapter = /^(\d\d)-/.exec(file)
  if (!index) route.push(chapter && ['nsh', 'agents-anywhere'].includes(route[1]) ? chapter[1] : segment(file))
  return { category, series, slug: route.join('/'), index, label: index ? series || category : file }
}

// 只读取 git 中的普通文件，不让软链接、未跟踪草稿或示例构建产物进入站点。
const files = new Set(git('ls-files', '--stage', '-z', '--', 'study').split('\0')
  .filter(line => /^100\d+ /.test(line)).map(line => line.slice(line.indexOf('\t') + 1)))
const dates = new Map()
let date
for (const item of git('log', '--no-renames', '--format=%x00%as', '--name-only', '-z', '--', 'study').split('\0')) {
  const value = item.replace(/^\n/, '')
  if (/^\d{4}-\d\d-\d\d$/.test(value)) date = value
  if (value.startsWith('study/') && !dates.has(value)) dates.set(value, date)
}

function forPublication(raw, source) {
  // 示例配置和截图说明中可能出现本机路径、含认证信息的连接串。先处理原文再派生标题、摘要、索引。
  let text = raw.replace(/\r\n?/g, '\n').trim()
    .replace(/\/(Users|home)\/[\w.-]+\//g, '/$1/user/')
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1user:REDACTED@')
    .replace(/<!-- GFM-TOC -->/g, '')
    .replace(/\bghp_[\w-]{14,}/g, 'GITHUB_TOKEN')
  if (/-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY|\b(?:sk-|github_pat_|AKIA|glpat-|xox[baprs]-)[\w-]{16,}/.test(text)) {
    throw new Error('疑似密钥，禁止发布 ' + source)
  }
  // 这篇旧稿的五个 SKILL.md 示例内嵌了代码块，外层同样是三反引号，会吞掉后半篇的标题。
  if (source === 'study/ai-ai技术/协议/skills 协议.md') {
    text = text.replace(/^```markdown\n(---\nname: [\s\S]*?)^```(?=\n\n\*\*(?:使用|references\/|scripts\/))/gm,
      '````markdown\n$1````')
  }
  return text
}

const documents = new Map()
let empty = 0
for (const source of files) {
  if (!/\.md$/i.test(source) && !legacy.has(source)) continue
  const text = forPublication(readFileSync(resolve(root, source), 'utf8'), source)
  if (!text) { empty++; continue }
  const meta = metadata(source)
  const doc = { source, text, ...meta }
  documents.set(source, doc)
  if (meta.index) documents.set(dirname(source), doc)
}
const entries = [...new Set(documents.values())]
entries.sort((a, b) => {
  const same = dirname(a.source) === dirname(b.source)
  if (same && a.index !== b.index) return a.index ? -1 : 1
  return ordered.compare(a.index ? dirname(a.source) : a.source, b.index ? dirname(b.source) : b.source)
})

const images = new Map()
function copyImage(file) {
  if (images.has(file)) return images.get(file)
  let ext = extname(file).toLowerCase().replace('.awebp', '.webp').replace('.avis', '.avif')
  if (!/^\.(?:png|jpe?g|gif|svg|webp|avif)$/.test(ext)) throw new Error('不支持的图片 ' + file)
  const bytes = readFileSync(resolve(root, file))
  // 部分旧图片后缀为 .webp，但文件实际存储 JPEG，按图片头修正响应类型。
  if (bytes[0] === 0xff && bytes[1] === 0xd8) ext = '.jpg'
  if (ext === '.svg' && /<script|<foreignObject|javascript:|\son\w+\s*=/i.test(bytes.toString())) throw new Error('SVG 需要检查 ' + file)
  const name = digest(bytes).slice(0, 20) + ext
  writeFileSync(resolve(media, name), bytes)
  images.set(file, '/media/' + name)
  return images.get(file)
}

// 以下旧图床对本站的嵌入请求返回拒绝响应。保留指向原图的说明链接，避免每次阅读都触发错误。
const externalLinks = new Set([
  'cdn.nlark.com', 'img2018.cnblogs.com', 'images2018.cnblogs.com', 'img2020.cnblogs.com',
  'img-blog.csdnimg.cn', 'p3-juejin.byteimg.com', 'p9-juejin.byteimg.com', 'pic1.zhimg.com', 'pic3.zhimg.com',
])
const errors = []
function destination(node, source) {
  let url = node.url.replace(/^https:\/\/github\.com\/congwa\/Front-end-Basics-Notes\/(?:tree|blob)\/main\/(study\/)/, '/$1')
  if (/^(?:https?:\/\/|mailto:|#)/i.test(url)) return url
  if (/^[a-z][\w+.-]*:|^\/\//i.test(url)) throw new Error('链接协议需要检查 ' + source)
  if (source.endsWith('/rag/rag.md')) {
    const base = node.type === 'image' ? 'https://raw.githubusercontent.com/NirDiamant/RAG_Techniques/main/' : 'https://github.com/NirDiamant/RAG_Techniques/blob/main/'
    return base + url
  }
  const [, path, suffix] = url.match(/^([^?#]*)(.*)$/)
  const base = /^\/?study\//.test(path) || path.startsWith('/') ? '' : dirname(source)
  const file = posix.join(base, decodeURIComponent(path).replace(/^\//, '')).replace(/\/$/, '')
  const target = Object.hasOwn(relocated, file) ? relocated[file] : file
  const doc = documents.get(target)
  if (doc) return '/' + doc.slug + '/' + suffix
  if (files.has(target)) {
    if (node.type === 'image') return copyImage(target)
    return 'https://github.com/congwa/Front-end-Basics-Notes/blob/main/' + target.split('/').map(encodeURIComponent).join('/') + suffix
  }
  if (file !== 'study/n-nodejs/1-base/1-server/LICENSE') errors.push(source + ' → ' + target)
  return null
}

// 编辑器导出的围栏有时带行号或文件路径，转成高亮器能识别的语言。
function codeLanguage(raw) {
  const lang = raw.toLowerCase()
  const names = { ng: 'nginx', absh: 'bash', '#!/bin/bash': 'bash', conf: 'ini',
    plaintext: 'text', redis: 'text', gitignore: 'text', url: 'text' }
  if (lang.startsWith('python:') || lang.endsWith('.py')) return 'python'
  if (lang.endsWith('.json')) return 'json'
  return Object.hasOwn(names, lang) ? names[lang] : lang
}

// 按 Markdown 语法树的区间替换，避免误改代码示例、Mermaid 和正文中的路径。
function transform(doc, order) {
  const { text, source, slug, category, series, index, label } = doc
  const tree = markdown.parse(text)
  const h1 = tree.children.find(node => node.type === 'heading' && node.depth === 1)
  const title = (h1 && toString(h1).trim() || label).replace(/\.md$/i, '')
  const intro = tree.children.filter(node => node.type === 'paragraph').map(node => toString(node).trim())
    .find(line => line.length >= 12 && !/^(?:TODO|https?:)/i.test(line))
  const description = (intro || [category, series, title].filter(Boolean).join(' · ')).replace(/\s+/g, ' ').slice(0, 145)
  const toc = index && entries.some(other => other !== doc && other.source.startsWith(dirname(source) + '/'))
  const item = { slug, title, category, series, date: dates.get(source) ?? new Date().toISOString().slice(0, 10), description, source, order, toc }
  const edits = []
  visit(tree, node => {
    if (!node.position) return
    const start = node.position.start.offset
    const end = node.position.end.offset
    if (node === h1) { edits.push([start, end, '']); return SKIP }
    if (node.type === 'heading' && node.depth === 1) edits.push([start, start, '#'])
    if (node.type === 'code' && node.lang) {
      const raw = text.slice(start, end)
      const fence = raw.replace(node.lang, codeLanguage(node.lang))
      const normalized = node.lang === 'mermaid'
        ? fence.replace('C[agent factory bind_tools(strict=True, response_format)]', 'C["agent factory bind_tools(strict=True, response_format)"]')
          .replace('F[ProviderStrategyBinding.parse -> structured_response]', 'F["ProviderStrategyBinding.parse -> structured_response"]')
        : fence
      if (normalized !== raw) edits.push([start, end, normalized])
    }
    if (node.type === 'image' && /^https?:\/\//i.test(node.url)) {
      // 原稿中一些“传送门”误写成图片。这些资源是网页，应保留可点击的出处。
      const { hostname, pathname } = new URL(node.url)
      if (externalLinks.has(hostname)) {
        const alt = node.alt && node.alt !== 'img' ? '查看原图 · ' + node.alt : '查看原图'
        edits.push([start, end, '[' + alt + '](' + node.url + ')'])
      } else if (hostname === 'www.webhek.com' || hostname === 'c.biancheng.net') {
        const target = hostname === 'c.biancheng.net' ? 'm.biancheng.net' : hostname
        edits.push([start, end, text.slice(start, end).replace('http://' + hostname, 'https://' + target)])
      } else if (/\.html?$/.test(pathname) || ['developers.google.cn', 'zhuanlan.zhihu.com'].includes(hostname)) {
        edits.push([start, start + 1, ''])
      } else if (node.url === 'https://i.imgur.com/xxxxx.png') {
        edits.push([start, end, '`' + text.slice(start, end) + '`'])
      }
    }
    if (node.type === 'html') {
      const safe = node.value.replace(/<\/?font\b[^>]*>/gi, '')
        .replace(/<(?!\/?(?:details|summary|p|b|br|table|tr|td|div)(?:\s+align="center")?\s*\/?>)/gi, '&lt;')
      edits.push([start, end, safe])
    }
    if (!['link', 'image', 'definition'].includes(node.type)) return
    if (node.url === '') { edits.push([start, end, '`' + text.slice(start, end) + '`']); return SKIP }
    const url = node.url === '#' + headingId(title) ? '#_top' : destination(node, source)
    if (url === node.url) return
    if (!url) { edits.push([start, end, toString(node)]); return SKIP }
    const offset = text.lastIndexOf(node.url, end - node.url.length)
    if (offset < start) throw new Error('链接格式需要检查 ' + source)
    edits.push([offset, offset + node.url.length, url])
  })
  let body = text
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
    body = body.slice(0, start) + replacement + body.slice(end)
  }
  const frontmatter = { title, description, sidebar: { order } }
  const header = Object.entries(frontmatter).map(([k,v]) => k + ': ' + JSON.stringify(v)).join('\n')
  const file = resolve(output, slug + '.md')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '---\n' + header + '\n---\n\n' + body.trim() + '\n')
  return item
}

if (!entries.length) throw new Error('未找到文章，拒绝生成空站点')
const routes = new Set()
for (const entry of entries) {
  if (entry.source === 'study/4-前端构建和新型框架分析/vite.md') entry.slug = 'frameworks/vite-overview'
  if (routes.has(entry.slug)) throw new Error('重复路由 ' + entry.slug + ' ' + entry.source)
  routes.add(entry.slug)
}
for (const dir of [output, media]) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}
const catalog = entries.map(transform)
writeFileSync(resolve(root, 'website/src/catalog.json'), JSON.stringify(catalog, null, 2) + '\n')
console.log('已导入 ' + catalog.length + ' 个文档，' + images.size + ' 张图片，跳过 ' + empty + ' 个空文件。')
if (errors.length) throw new Error('有未解析的链接\n' + errors.join('\n'))

// 首页只引用 README 的正文与座右铭。仓库导航和部署说明不上首页。
const readme = readFileSync(resolve(root, 'README.md'), 'utf8')
const essay = readme.match(/<!-- blog:essay -->([\s\S]*?)<!-- blog:motto -->/)?.[1].trim()
const motto = readme.match(/<!-- blog:motto -->\s*一句话总结：\*\*(.+?)\*\*\s*(.+?)\s*<!-- blog:end -->/)
if (!essay || !motto) throw new Error('请检查 README.md 的 blog:essay、blog:motto 和 blog:end 标记')
const typeset = text => text.replace(/"([^"\n]+)"/g, '“$1”')
writeFileSync(resolve(root, 'website/src/readme.md'), [
  '---', 'quote: ' + JSON.stringify(typeset(motto[1])),
  'closing: ' + JSON.stringify(motto[2]), '---', '', typeset(essay), '',
].join('\n'))
