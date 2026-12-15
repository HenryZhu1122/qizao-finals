"""Private, optional rolling 30-day web usage counts. No public reporting route."""
import hashlib
import json
import os
import re
import sqlite3
import sys
from pathlib import Path
from contextlib import closing
from datetime import datetime, timedelta, timezone

ZONE = timezone(timedelta(hours=8))
ACTIONS = {"/api/plan", "/api/team", "/api/team-draft", "/api/agent",
           "/api/revision", "/api/brief", "/api/order-note"}


SCHEMA = """CREATE TABLE IF NOT EXISTS daily(
    day TEXT, browser BLOB, views INTEGER, used INTEGER,
    PRIMARY KEY(day,browser)) WITHOUT ROWID"""


def record(path, visitor, now=None):
    db = os.getenv("QIZAO_USAGE_DB")
    if not db or (path != "/api/status" and path not in ACTIONS):
        return
    if not re.fullmatch("[0-9a-f]{32}", visitor or ""):
        return
    day = (now or datetime.now(ZONE)).date()
    key = hashlib.sha256(visitor.encode("ascii")).digest()[:16]
    view = int(path == "/api/status")
    try:
        with closing(sqlite3.connect(db, timeout=0.3)) as conn, conn:
            conn.execute(SCHEMA)
            conn.execute("DELETE FROM daily WHERE day < ?", ((day-timedelta(days=29)).isoformat(),))
            conn.execute("""INSERT INTO daily VALUES(?,?,?,?)
                ON CONFLICT(day,browser) DO UPDATE SET
                views=views+excluded.views, used=max(used,excluded.used)""",
                (day.isoformat(), key, view, 1-view))
    except sqlite3.Error:
        print("Usage counter unavailable", file=sys.stderr)


def report():
    today = datetime.now(ZONE).date()
    cutoff = (today-timedelta(days=29)).isoformat()
    query = """SELECT coalesce(sum(views),0),count(distinct browser),
               count(distinct case when used=1 then browser end) FROM daily WHERE day>=?"""
    print("起造 · 北京时间", datetime.now(ZONE).strftime("%Y-%m-%d %H:%M"))
    base=Path(os.environ["QIZAO_USAGE_DB"]).with_name("history.json")
    if base.exists():
        snapshot=json.loads(base.read_text(encoding="utf-8"))
        prior=sum(snapshot["days"].values())
        print("旧日志截至",snapshot["until"],"｜成功首页请求",prior,"次（含刷新和测试）")
        for day,n in sorted(snapshot["days"].items()):
            print("  ",day,n,"次")
        print("\n新统计自",snapshot["until"],"起，最多保留近 30 天。以下不含旧日志。")
    print("统计范围          页面访问次数    去重访客    主动使用")
    with closing(sqlite3.connect("file:"+os.environ["QIZAO_USAGE_DB"]+"?mode=ro", uri=True)) as conn:
        for label, row in [("近30天合计",conn.execute(query,(cutoff,)).fetchone()),
                           ("今天      ",conn.execute(query,(today.isoformat(),)).fetchone())]:
            print(label, "%16d%12d%12d" % row)
        print()
        for day,views,visitors,users in conn.execute("""SELECT day,sum(views),count(*),sum(used)
                FROM daily WHERE day>=? GROUP BY day ORDER BY day DESC""",(cutoff,)):
            print(day, "%16d%12d%12d" % (views,visitors,users))
    print("\n刷新增加访问次数。同一浏览器跨天去重，日人数不能直接相加。")
    print("主动使用指成功排程、对话、换版或准备申请等，含交龙案例，不含首页自动预览。")
    print("按匿名浏览器标识估算，含团队手动体验，不能等同于实名人数。")


if __name__ == "__main__":
    if "--init" in sys.argv:
        with closing(sqlite3.connect(os.environ["QIZAO_USAGE_DB"])) as conn:
            conn.execute(SCHEMA)
    else:
        report()
