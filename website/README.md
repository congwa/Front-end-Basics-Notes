# 狗哥技术知识库

[在线阅读](https://sub2.org/) · [专题](https://sub2.org/topics/) · [时间线](https://sub2.org/timeline/) · [RSS](https://sub2.org/rss.xml)

## 首页座右铭

首页从[仓库 README](../README.md) 读取结语，点「阅读全文」可展开正文和六条基本素质。下方保留搜索和完整时间线。修改原文时保留 `blog:essay`、`blog:motto` 和 `blog:end` 三处注释，以及结语首句的 Markdown 加粗标记。构建时自动生成 `src/readme.md`，无需手工同步。

## 安装和离线阅读

在[首页](https://sub2.org/)选择「安装应用」，浏览器支持时会打开系统安装提示。其他环境可查看[安装说明和本机离线列表](https://sub2.org/offline/)。安装后从图标启动，使用独立窗口。

构建后生成 `/sw.js`，预存首页、分类、专题、时间线、离线列表、图标和静态脚本样式。浏览器按阅读情况保留最多 80 篇正文及加载过的站内配图。网页优先请求在线内容，慢速网络下已有缓存的页面可先阅读。无缓存时提供本机列表和重试入口。外部图片、全文搜索和 RSS 使用网络。设备存储不足或清除浏览器数据会影响离线阅读。

更新首页或资源后，浏览器先安装完整的新版本再切换，不自动刷新正在阅读的标签。图标来自 `assets/gouge.jpg`，修改后用 `npm run icons --prefix website` 重新生成并提交 PNG。安装和离线功能需用 HTTPS 或 localhost 验证。

## 访问统计

站点导航和页脚的[阅读统计](https://stats.sub2.org/)向所有访客开放，展示文章排行、访问趋势、来源分类和互动汇总。搜索词及访客路径仅站主可见。详见[统计口径](../analytics/README.md)。

页脚的[统计设置](https://sub2.org/offline/#privacy)可排除或恢复当前浏览器的访问。排除后会清空待发记录，已缓存的文章和阅读位置不受影响。启用「请勿跟踪」或全球隐私控制（GPC）时自动停用采集。

[采集脚本](src/analytics.ts)与网站一同构建，只向同源 `/api/collect` 发送 JSON。每次打开文档生成独立的页面编号，浏览器恢复同一文档时沿用原编号。阅读时长只累计页面可见且窗口有焦点的时间，连续 60 秒无操作暂停，有操作时继续。每 30 秒、切到后台或退出时报告累计值。阅读深度依据正文底部相对视口的位置计算，达到 90% 计为完成。短文首屏可显示全文，跳转到文末也可能达到完成阈值。

| 事件 | 口径 |
| --- | --- |
| `article_click` | 目标文章路径与入口，区分首页、时间线、专题、分类、搜索、侧栏、前后篇、正文和离线列表 |
| `search` | Pagefind 最终结果数和过滤后的关键词，零结果记为 0，可疑文本替换为 `[redacted]` |
| `code_copy`、`code_expand` | 代码复制成功提示和长代码展开，不含代码内容 |
| `rss_click` | 站内 RSS 链接点击 |
| `pwa_install`、`pwa_open`、`offline_read` | 浏览器通知安装成功、独立窗口打开页面、断网时打开缓存文章 |

构建产物 `article-catalog.json` 仅包含文章路径标识、标题、分类、专题。请求不含 URL 参数或片段，外部来源只取来源站点。搜索过滤无法识别所有个人信息，请避免输入敏感内容。[待发队列](src/analytics-queue.ts)在本机最多保存 120 条记录，重试时丢弃超过 7 天的记录。同页只保留最新的待发阅读进度，恢复联网或下次访问时自动重试。

## 写作

Mermaid 图解按自身尺寸居中展示，宽度不超过正文，高度不超过屏幕的 70% 和 42rem。点击图解或聚焦后按 Enter 放大，长图可上下左右滚动。再次点击或按 Esc 返回原阅读位置。

在 `study/<分类>/<可选专题>/` 中添加 Markdown，按文件名自然排序。第一个一级标题用作页面标题，没有时使用文件名。专题的 `README.md` 用作目录。章节建议使用 `00-`、`01-` 等前缀。可以使用相对链接、`/study/...` 图片、GFM 表格、代码围栏和 Mermaid。首页的文章列表和时间线按 Git 更新日期倒序、按月分组。同日文章按目录与章节顺序逐篇展示，专题目录和配图说明单独在知识库里查阅。

新增文件先 `git add`，导入器只读取 Git 已跟踪的普通文件。空白文档不会进入目录。三个历史无扩展名文件和旧路径映射在 [import.mjs](scripts/import.mjs) 中声明。移动已发布文章前要保持旧路由或补重定向，中文文件名可配置可读的英文别名。

**所有导入的正文都会公开并进入搜索索引**。提交前检查原稿、图片和代码中的隐私及凭据。导入器会遮盖部分本机路径和连接串，并对常见密钥格式报错。搜索索引与站点共用处理后的内容。拒绝外链的图床保留原图链接。GitHub 原文仍为仓库中的原始文件。

## 本地预览与检查

需要 Node.js 24 最新补丁版、npm、Python 3.11+ 和完整 Git 历史。在仓库根目录执行以下命令。

```sh
npm ci --prefix website
npm run build --prefix website
node --test website/scripts/test-analytics.mjs
python3 website/scripts/check.py
python3 deploy/test_publish.py
npm run preview --prefix website
```

`npm run dev --prefix website` 用于修改布局。修改原稿后重跑导入或重启开发服务。全文搜索使用生产构建的 Pagefind 索引，在 preview 中验收。不要直接编辑生成的 `src/catalog.json`、`src/content/docs/`、`public/media/` 或 `dist/`。

## 构建与上线

[GitHub Actions](../.github/workflows/deploy.yml) 使用完整历史构建 Astro 和 Starlight，预渲染 Mermaid，生成中文索引、RSS 和站点地图。检查每篇文档对应的页面、搜索条目数、站内链接与锚点、本地资源和发布包边界。PR 只构建和测试。推送到 main 或手动运行 main 工作流时，独立的发布任务下载本次构建产物并验证公网版本。

SFO 上由 Nginx 提供 [根域](../deploy/sub2.org.conf)，[www](../deploy/www.sub2.org.conf) 保留路径和查询参数跳转到根域。[个人主页](https://cong.sub2.org/) 独立发布。HTML 重新验证缓存，Pagefind 禁止缓存，指纹资源长期缓存且可回读上个版本。发布无需清空整个域名的缓存。

GitHub 的 `sfo` 环境只允许 `main` 分支，环境机密为 `SFO_HOST`、`SFO_HOST_KEY`（SSH 公钥类型和主体）、`SFO_KEY`（专用部署私钥）。专用用户 `sub2-notes` 的授权文件由 root 管理，公钥使用 `restrict,command="/usr/local/libexec/sub2-publish"`。变更[接收程序](../deploy/publish.py)后须由管理员单独校验并安装到该路径，不能由站点账号自更新。

接收端校验提交 ID 和压缩包，拒绝越界路径、软链接、超限及缺失关键文件的版本。部署目录为 `/opt/sub2-notes/releases/`，`current` 原子切换，`previous` 保留上一版，通常保留最近五版。公网 `/revision.txt` 应与发布提交一致。需回退时暂停发布，核对目标目录后在 `/opt/sub2-notes` 下以站点用户执行以下操作。

```sh
test -s previous/index.html && ln -s "$(readlink previous)" rollback.new && mv -Tf rollback.new current
curl -fsS https://sub2.org/revision.txt
```
