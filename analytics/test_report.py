"""Run with python3 -m unittest discover -s analytics."""

import json
import sqlite3
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import report


NOW = datetime(2026, 1, 2, 12, 34, tzinfo=report.BEIJING)
T = int(NOW.timestamp() * 1000)
MIDNIGHT = int(NOW.replace(hour=0, minute=0).timestamp() * 1000)


class Reports(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "analytics.sqlite"
        self.catalog = Path(tmp.name) / "article-catalog.json"
        self.catalog.write_text(json.dumps([
            dict(slug="a", title="第一篇", category="后端", series="笔记"),
            dict(slug="b", title="第二篇", category="前端"),
        ]))
        self.conn = sqlite3.connect(self.db)
        self.addCleanup(self.conn.close)
        # v0.2.0 用到的字段。保留 WAL，与采集进程同时打开数据库。
        self.conn.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE visits (
                id INTEGER PRIMARY KEY, site_id TEXT, timestamp INTEGER, received_at INTEGER,
                visitor_id TEXT, session_id TEXT, page_id TEXT, record_kind TEXT, sample_seq INTEGER,
                path TEXT, duration_sec INTEGER, scroll_depth INTEGER,
                referrer TEXT DEFAULT 'Direct', device TEXT DEFAULT 'Mobile',
                browser TEXT DEFAULT 'Safari', os TEXT DEFAULT 'iOS'
            );
            CREATE TABLE events (id INTEGER PRIMARY KEY, site_id TEXT, timestamp INTEGER,
                                 event_name TEXT, prop_keys TEXT, prop_values TEXT);
            CREATE TABLE bot_visits (site_id TEXT, timestamp INTEGER, bot_name TEXT);
        """)

    def page(self, pid, path="/a/", kind="pageview", seq=1, sec=0, depth=0,
             at=T, visitor="user", site="site", received=None):
        self.conn.execute("""
            INSERT INTO visits(site_id, timestamp, received_at, visitor_id, session_id, page_id,
                               record_kind, sample_seq, path, duration_sec, scroll_depth)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
        """, (site, at, received or at, visitor, visitor, pid, kind, seq, path, sec, depth))

    def event(self, name, site="site", **props):
        self.conn.execute("INSERT INTO events VALUES (NULL,?,?,?,?,?)", (
            site, T, name, json.dumps(list(props)), json.dumps(list(props.values()))))

    def read(self, period="today"):
        self.conn.commit()
        with patch.object(report, "datetime") as clock:
            clock.now.return_value = NOW
            result = report.build(self.db, self.catalog, "site", period)
        json.dumps(result, allow_nan=False)
        return result

    def test_empty_and_no_database_creation(self):
        result = self.read()
        self.assertEqual([row["pv"] for row in result["trend"]], [0] * 24)
        self.assertIsNone(result["summary"]["avg_seconds"])
        for key in ("articles", "events", "bots", "journeys", "searches"):
            self.assertEqual(result[key], [])
        with self.assertRaises(ValueError):
            self.read("all")
        missing = self.db.with_suffix(".missing")
        with self.assertRaises(sqlite3.OperationalError):
            report.build(missing, self.catalog, "site", "today")
        self.assertFalse(missing.exists())

    def test_latest_sample_per_page_and_weighted_average(self):
        self.page("home", "/")
        self.page("home", "/", "engagement", 2, 120, 100)
        self.page("first")
        self.page("first", seq=4)
        self.page("first", kind="vitals", seq=5)
        self.page("first", kind="engagement", seq=3, sec=70, depth=90)
        self.page("first", kind="engagement", seq=2, sec=30, depth=100)
        self.page("second")
        self.page("second", kind="engagement", seq=2, sec=20, depth=89)
        self.page("third", "/b/", visitor="user2")
        self.page("third", "/b/", "engagement", 2, 30, 1, visitor="user2")
        self.page("first", kind="engagement", seq=9, sec=1000, depth=1, site="other")
        self.page("foreign", site="other")
        self.conn.executemany("INSERT INTO bot_visits VALUES (?,?,?)",
                              [("site", T, "Googlebot"), ("other", T, "AnotherBot")])
        result = self.read()
        self.assertEqual(result["summary"], dict(
            pv=4, uv=2, samples=3, avg_seconds=40, depth=60, completion=33.3, bots=1, clicks=0))
        a, b = result["articles"]
        self.assertEqual((a["title"], a["category"], a["series"]), ("第一篇", "后端", "笔记"))
        self.assertEqual((a["pv"], a["uv"], a["avg_seconds"], a["completion"]), (2, 1, 45, 50))
        self.assertEqual((b["pv"], b["series"]), (1, ""))
        self.assertEqual(result["journeys"], [dict(steps=["首页", "第一篇", "第一篇"], count=1)])
        self.assertEqual(result["devices"], [dict(name="Mobile", count=4)])
        self.assertEqual(result["bots"], [dict(name="Googlebot", count=1)])

    def test_calendar_boundaries_and_recent_activity(self):
        self.page("old", at=MIDNIGHT - 29 * report.DAY - 1)
        self.page("month", at=MIDNIGHT - 29 * report.DAY)
        self.page("week", at=MIDNIGHT - 6 * report.DAY)
        self.page("yesterday", at=MIDNIGHT - 1)
        self.page("early", at=MIDNIGHT)
        self.page("recent", at=T - 700_000)
        self.page("recent", kind="engagement", seq=2, sec=570, at=T - 700_000, received=T - 1)
        self.page("idle", at=T - 300_001, visitor="inactive")
        self.page("vitals", kind="vitals", visitor="ignored")
        today, yesterday, week, month = [self.read(p) for p in ("today", "yesterday", "7d", "30d")]
        self.assertEqual([d["summary"]["pv"] for d in (today, yesterday, week, month)], [3, 1, 5, 6])
        self.assertEqual(today["trend"][0], dict(label="00:00", pv=1, uv=1))
        self.assertEqual(yesterday["trend"][-1], dict(label="23:00", pv=1, uv=1))
        self.assertEqual(yesterday["online"], 1)
        self.assertEqual((len(week["trend"]), week["trend"][0]["label"]), (7, "12-27"))
        self.assertEqual((len(month["trend"]), month["trend"][-1]["label"]), (30, "01-02"))

    def test_replayed_clicks_and_offline_searches(self):
        for _ in range(2):
            self.event("article_click", source="search", target="/b/", event_id="x")
            self.event("search", query="redis", results="0", event_id="y", ts=str(MIDNIGHT // 1000 - 1))
        self.event("search", query="redis", results="1", ts=str(MIDNIGHT // 1000 - 1))
        self.event("search", site="other", query="hidden", results="0")
        self.event("pwa_install")
        self.event("code_copy")
        self.event("code_copy")
        today = self.read()
        self.assertEqual(today["searches"], [])
        self.assertEqual(today["entrances"], [dict(name="search", count=1)])
        self.assertEqual(today["summary"]["clicks"], 1)
        self.assertEqual(today["articles"][0]["pv"], 0)
        self.assertIsNone(today["articles"][0]["depth"])
        self.assertEqual(today["articles"][0]["clicks"], 1)
        self.assertEqual({e["name"]: e["count"] for e in today["events"]},
                         {"article_click": 1, "pwa_install": 1, "code_copy": 2})
        self.assertEqual(self.read("yesterday")["searches"], [dict(query="redis", count=2, empty=1)])

    def test_unanswered_queries_have_their_own_ranking(self):
        for i in range(50):
            for _ in range(2):
                self.event("search", query=f"topic {i}", results="3")
        self.event("search", query="新文章", results="0")
        result = self.read()
        self.assertEqual(len(result["searches"]), 50)
        self.assertEqual(result["empty_searches"], [dict(query="新文章", count=1, empty=1)])

    def test_public_projection_keeps_metrics_and_excludes_private_data(self):
        self.page("home", "/")
        self.page("article")
        self.page("article", kind="engagement", seq=2, sec=30, depth=95)
        self.event("article_click", source="timeline", target="/a/")
        self.event("search", query="private query", results="0")
        self.conn.execute("INSERT INTO bot_visits VALUES (?,?,?)", ("site", T, "Googlebot"))
        full = self.read()
        expected = report.public_report(full)
        for key in ("period", "generated_at", "online", "summary", "trend", "articles"):
            self.assertEqual(expected[key], full[key])
        self.assertEqual(expected["articles"][0]["clicks"], 1)
        self.assertEqual(expected["summary"]["completion"], 100)
        self.assertEqual(expected["bots"], [dict(name="Googlebot", count=1)])
        self.assertIn(dict(name="search", count=1), expected["events"])
        self.assertTrue(full["journeys"] and full["searches"] and full["empty_searches"])
        self.assertEqual(set(expected), {
            "period", "generated_at", "online", "summary", "trend", "articles", "sources",
            "devices", "systems", "browsers", "bots", "entrances", "events",
        })
        # 新增私有字段时，顶层及嵌套字段都必须默认拒绝。
        for obj in (full, full["articles"][0], full["trend"][0], full["summary"], full["events"][0]):
            obj["private"] = "private value"
        before = json.dumps(full)
        public = report.public_report(full)
        self.assertEqual(public, expected)
        self.assertNotIn("private", json.dumps(public))
        public["articles"][0]["title"] = "临时标题"
        self.assertEqual(json.dumps(full), before)

    def test_public_projection_groups_untrusted_names_and_accounts_for_long_tail(self):
        for i in range(55):
            self.page(str(i))
        self.conn.execute("UPDATE visits SET referrer = 'private-' || id || '.example'")
        self.conn.execute("UPDATE visits SET referrer = 'GitHub' WHERE id <= 2")
        full = self.read()
        self.assertEqual(len(full["sources"]), 50)
        for key in ("browsers", "systems", "devices", "bots", "events", "entrances"):
            full[key] = [dict(name="private client/1.0", count=1), dict(name="Other", count=2)]
        public = report.public_report(full)
        self.assertEqual(public["sources"], [dict(name="Other", count=53), dict(name="GitHub", count=2)])
        for key in ("browsers", "systems", "devices", "bots", "events", "entrances"):
            self.assertEqual(public[key], [dict(name="Other", count=3)])
        self.assertNotIn("private", json.dumps(public))
