# 狗哥阅读统计

[阅读概览](https://stats.sub2.org/)按北京时间显示今日、昨日、近 7 天或近 30 天的浏览量和访客趋势。点表头排序，按分类和专题筛选文章。[访问分析](https://stats.sub2.org/?view=traffic)展示来源、设备、浏览器、系统与爬虫。[互动事件](https://stats.sub2.org/?view=actions)展示文章入口、搜索次数和其他互动汇总。页面可见时每分钟更新，报表最多缓存 15 秒。

博客顶部导航和页脚的「阅读统计」通向公开看板，无需登录。站主可在[专用入口](https://stats.sub2.org/private/)登录，查看访客路径、搜索词和无结果搜索。主站的「统计设置」仍用于排除本机访问。

## 数据边界

- 浏览器使用[网站内置采集脚本](../website/README.md#访问统计)，仅向同源 POST。网关按照当前版本的文章目录、允许的页面和事件重建载荷。来源仅留外部域名，关键词在浏览器和网关两处过滤。排除自己可使用[统计设置](https://sub2.org/offline/#privacy)。
- [Nanolytica v0.2.0](https://github.com/eringen/nanolytica/releases/tag/v0.2.0) 使用独立 SQLite。受信链路从 Cloudflare 的连接地址到 Nginx、回环网关、专属 Docker 网桥。Go 使用站点盐、地址和浏览器特征生成匿名标识。统计库不保存原始连接 IP。访客数是估算值，换网络可能被重复计算，共享网络且浏览器特征相同也可能合并。
- 页面按 page_id 记录一次浏览，文章有效阅读采用每次浏览最新一条正时长累计快照。点击从目的文章统计。自定义事件按 event_id 去重，允许回填 7 天内的离线事件。若未恢复联网，或在服务写盘前发生故障，部分记录可能缺失。
- 在线人数统计过去 24 小时打开页面且近 5 分钟有上报的访客。路径使用 Nanolytica 收到记录时按 UTC 自然日划分的会话。离线数据可能推迟到达。常见爬虫按到达源站的网页请求和 User-Agent 单独识别，缓存命中或伪装的爬虫可能漏计。
- 中文界面只读分析数据库，不对外暴露原生管理面板。公开接口 /api/report 仅返回白名单内的汇总和已发布文章资料，未识别的来源域名等归入「其他」。公开与私有响应分开缓存。/private/ 及其下的资源和接口要求 Cloudflare Access 邮箱验证码，网关再用[应用 JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)校验签名、有效期、签发者、应用 AUD 和邮箱。登录页及身份验证由 Cloudflare 承担，统计服务和数据均在 SFO。

## 安装和维护

面向 Debian 12 amd64，使用系统 Python 3.11、python3-jwt、python3-cryptography、SQLite 3.35+（含 JSON1）、Docker Compose、Nginx 与 Certbot DNS-01。CI 在独立虚拟环境安装 [测试依赖](requirements.txt)。常驻服务合计限定 0.5 核、128 MiB，Go 分配 0.30 核和 72 MiB，网关分配 0.20 核和 56 MiB。夜间在线备份任务另限 0.10 核和 32 MiB。

下载官方程序并校验，仓库不存放二进制、数据库、环境文件或证书。

```sh
gh release download v0.2.0 -R eringen/nanolytica -p nanolytica_v0.2.0_linux_amd64.tar.gz
echo '999e81389a91be5de36b17bd7bee854a623cbac6b6f602f24e8104c0727c3d45  nanolytica_v0.2.0_linux_amd64.tar.gz' | shasum -a 256 -c -
tar xzf nanolytica_v0.2.0_linux_amd64.tar.gz
```

将解压的 nanolytica、[部署目录](deploy/)内的模板和脚本（含 .dockerignore）、server.py、collector.py、report.py 和 ui/ 放入 SFO 的 /opt/sub2-analytics/，归 root 所有。确认专属网段 172.29.93.0/28、回环 19481 和 19482 可用。若更换网段，同步变更信任的网桥网关。首次安装以 root 执行以下操作。

```sh
cd /opt/sub2-analytics
useradd --system --user-group --home-dir /opt/sub2-analytics --shell /usr/sbin/nologin sub2-analytics
install -d -o sub2-analytics -g sub2-analytics -m 700 data
install -d -m 700 /var/backups/sub2-analytics
python3 bootstrap.py init
docker-compose -p sub2-analytics -f compose.yaml up -d --build
curl --retry 5 --retry-all-errors -fsS http://127.0.0.1:19481/health
python3 bootstrap.py register
```

将独立的 Cloudflare Access 自托管应用范围设为 `stats.sub2.org/private`（含所有子路径），限定一个邮箱和一次性 PIN。启用代理 DNS 前检查仅有这一条允许规则。将 ACCESS_ISSUER（含 https、无尾斜线）、ACCESS_AUD 和 ACCESS_EMAIL 以 systemd 环境文件格式写入 access.env。与 nano.env、site.env 和 .env 一样限 root 读取（0600）。签发同名独立证书并启用续期。主站静态目录中必须已有 article-catalog.json。

```sh
install -m 644 sub2-analytics*.service sub2-analytics-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now sub2-analytics.service sub2-analytics-backup.timer
systemctl start sub2-analytics-backup.service
```

备份当前 Nginx 文件，分别安装[主站配置](../deploy/sub2.org.conf)和[后台配置](../deploy/stats.sub2.org.conf)到 /etc/nginx/conf.d/。执行 `nginx -t && systemctl reload nginx`。启用 stats 代理 DNS 和严格回源校验。检查根路径和 /api/report 匿名返回 200，响应不含 journeys、searches、empty_searches。/private/ 和 /private/api/report 匿名请求进入 Access，直接回源无断言返回 403，主站 DNT 上报返回 204。健康检查只在回环 19481 执行，关注 write_dropped 系列指标。静态站 GitHub Actions 只更新站点和文章目录，修改网关需单独安装文件并重启 sub2-analytics.service。

## 备份和恢复

Nanolytica 每小时清理超过 365 天的数据。北京时间每天 03:15 对两份数据库分别执行 SQLite 在线备份和 quick_check，在 /var/backups/sub2-analytics/ 保留最近七组成功备份。该目录位于同一台服务器，不能抵御整机丢失。凭据需单独保管。

恢复时先停备份定时器、网关和 Compose 服务，保留原 data 目录及 WAL 文件。使用同一份备份中的 users.sqlite 和 analytics.sqlite 建立全新的 data 目录，属主为 sub2-analytics，目录权限 0700，文件权限 0600。保留原站点编号和密钥。启动后检查 health、站点编号和报表，再恢复定时器。采集故障不会阻止静态页面读取。

## 回归

在仓库根目录完成网站构建后执行 `node --test website/scripts/test-analytics.mjs` 和 `python3 -m unittest discover -s analytics -v`。测试使用临时数据库和测试签名，避免向正式站点写入模拟数据。
