"""狗哥文章统计。仅读取 Nanolytica v0.2.0 的 analytics.sqlite。"""

import json
import sqlite3
import time
from bisect import insort
from collections import Counter
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path


BEIJING = timezone(timedelta(hours=8))
DAY = 86_400_000  # SQLite 时间戳为毫秒，浏览器 props.ts 为秒。
PAGES = {
    "/": "首页", "/library/": "分类", "/timeline/": "时间线",
    "/topics/": "专题", "/offline/": "离线文章",
}

# 页面每 30 秒产生一次阅读快照，先在连接私有临时表中筛出 PV，
# 避免各个维度反复扫描全部阅读快照。旧版无 page_id 的独立浏览仍分别计数。
PAGEVIEWS = """
    CREATE TEMP TABLE pageviews AS
    SELECT v.id, v.visitor_id, v.session_id, v.page_id, v.path, v.timestamp,
           v.referrer, v.device, v.browser, v.os
    FROM visits v
    WHERE v.site_id = :site AND v.timestamp >= :start AND v.timestamp < :end
      AND v.duration_sec = 0 AND v.record_kind IN ('pageview', '')
      AND (v.page_id = '' OR v.sample_seq = 1 OR NOT EXISTS (
          SELECT 1 FROM visits p WHERE p.site_id = v.site_id AND p.page_id = v.page_id
          AND p.record_kind = 'pageview' AND p.sample_seq < v.sample_seq
      ))
"""


def _period(now, period, site):
    days = {"today": 1, "yesterday": 1, "7d": 7, "30d": 30}.get(period)
    if not days:
        raise ValueError("无效的统计周期")
    end = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if period != "yesterday":
        end += timedelta(days=1)
    start = end - timedelta(days=days)
    step = DAY // 24 if days == 1 else DAY
    labels = [
        (start + timedelta(milliseconds=i * step)).strftime("%H:00" if days == 1 else "%m-%d")
        for i in range(days * DAY // step)
    ]
    return labels, {
        "site": site, "start": int(start.timestamp() * 1000), "end": int(end.timestamp() * 1000),
        "now": int(now.timestamp() * 1000), "step": step,
    }


def _visits(db, params, labels):
    # 对同一时间范围取一次快照，维度分别按浏览次数排序。只向 Python 传汇总行。
    dimensions = {
        "sources": "referrer", "devices": "device", "browsers": "browser", "systems": "os",
    }
    result = {}
    for key, column in dimensions.items():
        rows = db.execute(f"""
            SELECT COALESCE(NULLIF({column}, ''), 'Other') AS name, COUNT(*) AS n
            FROM pageviews GROUP BY name ORDER BY n DESC, name LIMIT 50
        """)
        result[key] = [dict(name=name, count=n) for name, n in rows]

    result["trend"] = [dict(label=label, pv=0, uv=0) for label in labels]
    for index, pv, uv in db.execute("""
        SELECT (timestamp - :start) / :step, COUNT(*), COUNT(DISTINCT NULLIF(visitor_id, ''))
        FROM pageviews GROUP BY 1
    """, params):
        result["trend"][index].update(pv=pv, uv=uv)
    pv, uv = db.execute("""
        SELECT COUNT(*), COUNT(DISTINCT NULLIF(visitor_id, '')) FROM pageviews
    """).fetchone()
    # timestamp 是页面打开时刻。长文阅读需要用 received_at 判断近期上报，
    # 限制为最近一天打开的页面，避免每次刷新都扫描全年数据。
    result["online"] = db.execute("""
        SELECT COUNT(DISTINCT NULLIF(visitor_id, '')) FROM visits
        WHERE site_id = :site AND timestamp >= :now - 86400000 AND record_kind != 'vitals'
        AND COALESCE(NULLIF(received_at, 0), timestamp) BETWEEN :now - 300000 AND :now
    """, params).fetchone()[0]
    bots = db.execute("""
        SELECT COALESCE(NULLIF(bot_name, ''), 'Other') AS name, COUNT(*) AS n,
               SUM(COUNT(*)) OVER () AS total
        FROM bot_visits WHERE site_id = :site AND timestamp >= :start AND timestamp < :end
        GROUP BY name ORDER BY n DESC, name LIMIT 50
    """, params).fetchall()
    result["bots"] = [dict(name=name, count=n) for name, n, _ in bots]
    result["summary"] = dict(pv=pv, uv=uv, bots=bots[0][2] if bots else 0, clicks=0)
    return result


def _events(db, params, result, catalog):
    # 上游按接收时间入库，prop_keys/prop_values 是两个平行 JSON 数组。
    # 同一事件重试保留第一次，按原时间归入离线期间，容许 7 天补报及 5 分钟时钟偏差。
    # SQLite 对唯一 MIN(id) 返回对应记录的其他列，避免为重试建立额外的窗口排序。
    rows = db.execute("""
        WITH decoded AS MATERIALIZED (
            SELECT MIN(e.id), e.event_name, e.timestamp,
                   (SELECT json_group_object(k.value, json_extract(e.prop_values, '$[' || k.key || ']'))
                    FROM json_each(e.prop_keys) k WHERE k.type = 'text') AS props
            FROM events e WHERE e.site_id = :site
              AND e.timestamp >= :start - 300000 AND e.timestamp < :end + 604800000
            GROUP BY e.event_name, COALESCE(NULLIF((
                SELECT json_extract(e.prop_values, '$[' || k.key || ']')
                FROM json_each(e.prop_keys) k WHERE k.value = 'event_id'
            ), ''), e.id)
        ), timed AS (
            SELECT event_name, props, timestamp, CAST(json_extract(props, '$.ts') AS INTEGER) * 1000 AS ts
            FROM decoded
        )
        SELECT event_name,
               CASE event_name
                   WHEN 'article_click' THEN COALESCE(json_extract(props, '$.source'), 'Other')
                   WHEN 'search' THEN COALESCE(NULLIF(json_extract(props, '$.query'), ''), '[redacted]')
               END AS label,
               CASE WHEN event_name = 'article_click' THEN json_extract(props, '$.target') END AS target,
               COUNT(*) AS n,
               SUM(CASE WHEN json_extract(props, '$.results') IN ('0', 0) THEN 1 ELSE 0 END) AS empty
        FROM timed
        WHERE CASE WHEN ts BETWEEN timestamp - 604800999 AND timestamp + 300000
                   THEN ts ELSE timestamp END BETWEEN :start AND :end - 1
        GROUP BY event_name, label, target ORDER BY n DESC, label
    """, params)
    events, entrances, clicks = Counter(), Counter(), Counter()
    searches, no_results = [], []
    for event, label, target, n, empty in rows:
        events[event] += n
        if event == "article_click":
            entrances[label] += n
            if target in catalog:
                clicks[target] += n
        elif event == "search":
            if len(searches) < 50:
                searches.append(dict(query=label, count=n, empty=empty))
            # 无结果搜索独立排行，避免热门词挤掉低频的内容缺口。
            if empty:
                insort(no_results, (-empty, -n, label))
                del no_results[50:]
    result["summary"]["clicks"] = events["article_click"]
    result["searches"] = searches
    result["empty_searches"] = [dict(query=q, count=-n, empty=-k) for k, n, q in no_results]
    result["events"] = [dict(name=name, count=n) for name, n in events.most_common(50)]
    result["entrances"] = [dict(name=name, count=n) for name, n in entrances.most_common(50)]
    return clicks


def _metrics(samples, seconds, depth, completed):
    return dict(
        samples=samples,
        avg_seconds=round(seconds / samples, 1) if samples else None,
        depth=round(depth / samples, 1) if samples else None,
        completion=round(100 * completed / samples, 1) if samples else None,
    )


def _articles(db, params, result, catalog, clicks):
    # 阅读上报是累计快照，按 page_id 取最高序号。即使页面内容增长使深度下降，
    # 也不能取最大深度或把多次时长相加。三项指标使用同一批有有效进度的文章 PV。
    rows = db.execute("""
        SELECT p.path, COUNT(*), COUNT(DISTINCT NULLIF(p.visitor_id, '')), COUNT(a.id),
               TOTAL(a.duration_sec), TOTAL(a.scroll_depth), TOTAL(a.scroll_depth >= 90)
        FROM pageviews p LEFT JOIN visits a ON a.id = (
            SELECT id FROM visits
            WHERE site_id = :site AND page_id = p.page_id AND p.page_id != ''
              AND record_kind = 'engagement' AND duration_sec > 0 AND path = p.path
            ORDER BY sample_seq DESC LIMIT 1
        ) GROUP BY p.path
    """, params)
    articles = []
    samples = seconds = depth = completed = 0
    for path, pv, uv, count, duration, scroll, done in rows:
        if path not in catalog:
            continue
        samples += count
        seconds += duration
        depth += scroll
        completed += done
        articles.append(dict(**catalog[path], pv=pv, uv=uv, clicks=clicks.pop(path, 0),
                             **_metrics(count, duration, scroll, done)))
    for path, n in clicks.items():
        articles.append(dict(**catalog[path], pv=0, uv=0, clicks=n, **_metrics(0, 0, 0, 0)))
    result["articles"] = sorted(articles, key=lambda a: (-a["pv"], -a["clicks"], a["path"]))[:1500]
    result["summary"].update(_metrics(samples, seconds, depth, completed))


def _journeys(db, catalog):
    rows = db.execute("""
        WITH steps AS (
            SELECT session_id, path, ROW_NUMBER() OVER (
                PARTITION BY session_id ORDER BY timestamp, id
            ) AS pos FROM pageviews WHERE session_id != ''
        ), paths AS (
            SELECT json_group_array(path) AS journey FROM (
                SELECT * FROM steps WHERE pos <= 8 ORDER BY session_id, pos
            ) GROUP BY session_id HAVING COUNT(*) >= 2
        )
        SELECT journey, COUNT(*) AS n FROM paths GROUP BY journey ORDER BY n DESC, journey LIMIT 50
    """)
    titles = {**PAGES, **{path: article["title"] for path, article in catalog.items()}}
    return [dict(steps=[titles.get(p, "其他页面") for p in json.loads(steps)], count=n)
            for steps, n in rows]


def build(db_path, catalog_path, site_id, period):
    """在同一只读事务内生成一个站点的北京时间报表。"""
    now = datetime.now(BEIJING)
    labels, params = _period(now, period, site_id)
    catalog = {}
    for item in json.loads(Path(catalog_path).read_text(encoding="utf-8")):
        path = "/" + item["slug"].strip("/") + "/"
        catalog[path] = dict(path=path, title=item["title"], category=item.get("category") or "",
                             series=item.get("series") or "")
    uri = Path(db_path).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
        db.execute("PRAGMA temp_store=FILE")
        db.execute("PRAGMA cache_size=-2048")
        db.execute("PRAGMA temp.cache_size=-1024")
        deadline = time.monotonic() + 8
        db.set_progress_handler(lambda: time.monotonic() > deadline, 10000)
        db.execute("BEGIN")
        db.execute(PAGEVIEWS, params)
        db.execute("PRAGMA query_only=ON")
        result = _visits(db, params, labels)
        clicks = _events(db, params, result, catalog)
        _articles(db, params, result, catalog, clicks)
        result["journeys"] = _journeys(db, catalog)
    result.update(period=period, generated_at=now.isoformat(timespec="seconds"))
    return result


# 公开分类独立于采集协议。仅接受 Nanolytica v0.2.0 analytics.go 和本站已知的
# 固定标签，避免新事件、未知来源域名或客户端上报的自由文本自动出现在公开页。
PUBLIC_LABELS = {
    "sources": {
        "Direct", "Gmail", "Outlook", "Yahoo Mail", "Google", "Bing", "DuckDuckGo", "Yahoo",
        "Baidu", "Yandex", "Ecosia", "Brave Search", "Startpage", "Naver", "Facebook",
        "Instagram", "Reddit", "Twitter", "LinkedIn", "YouTube", "TikTok", "Pinterest",
        "Mastodon", "Threads", "Bluesky", "Tumblr", "Discord", "Slack", "Telegram", "WhatsApp",
        "Snapchat", "GitHub", "GitLab", "Bitbucket", "Stack Overflow", "Stack Exchange",
        "Hacker News", "Lobsters", "DEV Community", "Medium", "Substack", "Hashnode",
        "Product Hunt", "Flipboard", "Pocket", "Feedly", "Android App",
    },
    "devices": {"Desktop", "Mobile", "Tablet"},
    "browsers": {"Firefox", "Opera", "Edge", "Chrome", "Safari"},
    "systems": {"Windows", "Android", "iOS", "macOS", "Linux"},
    "bots": {
        "Googlebot", "Bingbot", "Yandex", "Baidu", "DuckDuckBot", "Sogou", "Exabot",
        "Applebot", "PetalBot", "Yahoo Slurp", "Facebook", "Twitterbot", "LinkedIn",
        "WhatsApp", "Telegram", "Discord", "Slack", "Ahrefs", "SEMrush", "Majestic", "Moz",
        "Screaming Frog", "GPTBot", "ChatGPT", "ClaudeBot", "Anthropic", "Common Crawl",
        "ByteSpider", "Cohere", "Perplexity", "Internet Archive", "curl", "wget", "Python Requests",
        "Python urllib", "Go HTTP", "Node Fetch", "Axios", "HTTPX", "Java HTTP", "OkHttp",
        "Apache HC", "libwww-perl", "Postman", "Insomnia", "Headless Chrome", "PhantomJS",
        "Selenium", "Puppeteer", "Playwright", "ApacheBench", "Siege", "wrk", "Locust", "k6",
        "UptimeRobot", "Pingdom", "StatusCake", "Datadog", "New Relic", "Site24x7",
        "Generic Crawler", "Generic Spider", "Other Bot", "Unknown",
    },
    "events": {
        "article_click", "search", "rss_click", "pwa_install", "pwa_open", "offline_read",
        "code_copy", "code_expand",
    },
    "entrances": {
        "home", "timeline", "topics", "library", "search", "sidebar", "pagination",
        "article", "offline",
    },
}


def public_report(full):
    """仅投影公开汇总，私有报表及其缓存不受影响。"""
    metrics = ("pv", "uv", "clicks", "samples", "avg_seconds", "depth", "completion")
    # _articles 只用发布目录中的文章元数据，访问请求中的任意路径不会进入排行。
    article_fields = ("path", "title", "category", "series", *metrics)
    summary = {key: full["summary"][key] for key in (*metrics, "bots")}
    result = {
        "period": full["period"], "generated_at": full["generated_at"], "online": full["online"],
        "summary": summary,
        "trend": [{key: point[key] for key in ("label", "pv", "uv")} for point in full["trend"]],
        "articles": [{key: article[key] for key in article_fields} for article in full["articles"]],
    }
    for key, allowed in PUBLIC_LABELS.items():
        counts = Counter()
        for row in full[key]:
            name = row["name"]
            counts[name if name in allowed else "Other"] += row["count"]
        # 私有报表的来源和爬虫最多展示 50 项，长尾总量也归入“其他”。
        if key in ("sources", "bots"):
            remaining = summary["pv" if key == "sources" else "bots"] - sum(counts.values())
            if remaining > 0:
                counts["Other"] += remaining
        result[key] = [dict(name=name, count=n) for name, n in counts.most_common()]
    return result
