"""Read the public catalogue and location counters used by the SJTU print page."""

from datetime import datetime, timedelta
import json
import math
import re
from threading import Lock
from time import monotonic
from urllib.request import Request, urlopen

from .engine import SHANGHAI, conditions

SOURCE = "https://make.sjtu.edu.cn/thdprint/upload"
API = "https://make.sjtu.edu.cn/api/config/thdprint"
CACHE_SECONDS = 15
_lock = Lock()
_cached = None
_expires = 0


def read_result(path, body=None):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = Request(f"{API}/{path}", data=data,
                  headers={"Accept":"application/json", "Content-Type":"application/json"})
    with urlopen(req, timeout=7) as response:
        result = json.loads(response.read(1_048_577))["result"]
    if not isinstance(result,list):
        raise ValueError("Invalid campus response")
    return result


def load_snapshot():
    catalogue = read_result("options")
    materials, sites = [], {}
    for group in catalogue:
        if not group["active"]:
            continue
        for material in group["consumable_list"]:
            if not material["active"]:
                continue
            colors = []
            for color in material["colors"]:
                names = []
                for site in color["locations"]:
                    name = site["name"]
                    if site["active"] and site["location_type"]=="school" and isinstance(name,str) and 0<len(name)<=100:
                        sites[name] = {"name":name, "hours":str(site.get("open_hours") or "")[:400]}
                        names.append(name)
                if names:
                    colors.append({"id":color["id"], "name":color["name"], "sites":sorted(set(names))})
            if colors:
                materials.append({"id":material["id"], "name":material["name"], "price":material.get("price"),
                                  "default_fillrate":material.get("default_fillrate"), "colors":colors})
    if not sites or not materials:
        raise ValueError("Empty campus catalogue")
    counters = read_result("location-stats",{"locations":sorted(sites)})
    for row in counters:
        name = row["location"]
        if name not in sites:
            continue
        for key in ("processing_count","queue_count"):
            value = row.get(key)
            if type(value) is int and value >= 0:
                sites[name][key] = value
    return {"source":SOURCE, "fetched_at":datetime.now(SHANGHAI).isoformat(timespec="seconds"),
            "sites":list(sites.values()), "materials":materials}


def campus_snapshot():
    global _cached, _expires
    with _lock:
        if monotonic() < _expires:
            return _cached
        try:
            _cached = load_snapshot()
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            raise RuntimeError("暂时读不到学校数据，请稍后刷新或打开学校页面核对。") from None
        _expires = monotonic()+CACHE_SECONDS
        return _cached


def weekly_schedule(hours, period):
    conditional = re.search(r"寒假|暑假|寒暑假|学期|节假|春节",hours)
    if conditional:
        label = {"term":"学期","break":"寒暑假"}.get(period)
        if not label:
            return None
        line = next((line for line in hours.splitlines() if label in line and "周" in line),"")
        hours = line[line.find("周"):] if line else ""
    times = re.findall(r"(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})",hours)
    weekly = re.match(r"^周([一二三四五六日])至周([一二三四五六日])(?=\s*\d)",hours)
    if not weekly or not times:
        return None
    week = "一二三四五六日"
    first,last = (week.index(day) for day in weekly.groups())
    return first,last,[tuple(map(int,clock)) for clock in times]


def opening_interval(schedule, start, required):
    first,last,times = schedule
    day = start.replace(hour=0,minute=0,second=0,microsecond=0)
    for _ in range(8):
        if first <= day.weekday() <= last:
            for h1,m1,h2,m2 in times:
                begin = max(start,day+timedelta(hours=h1,minutes=m1))
                end = day+timedelta(hours=h2,minutes=m2)
                if begin+required <= end:
                    return begin,end
        day += timedelta(days=1)
    return None


def pickup_window(hours, start, due, period="", pickup_minutes=1):
    schedule = weekly_schedule(hours,period)
    required = timedelta(minutes=pickup_minutes)
    interval = opening_interval(schedule,start,required) if schedule else None
    if not interval:
        return {"status":"deadline_passed" if due <= start else "verify"}
    begin,end = interval
    if begin+required <= due:
        return {"status":"overlap","from":begin.isoformat(timespec="seconds"),
                "to":min(due,end).isoformat(timespec="seconds")}
    return {"status":"deadline_passed" if due <= start else "closed_before_due",
            "next_from":begin.isoformat(timespec="seconds"),"next_to":end.isoformat(timespec="minutes"),
            "minimum_extra":math.ceil((begin+required-due).total_seconds()/60)}


def campus_plan(payload, snapshot=None, now=None):
    quantity,_,minutes,_,_,milestone,_,recovery = conditions({
        "quantity":payload.get("quantity"), "budget":1, "minutes":payload.get("minutes"),
        "milestone":payload.get("milestone"), "progress":{"accepted":payload.get("accepted",0),"spent":0}
    })
    snapshot = snapshot if snapshot is not None else campus_snapshot()
    now = now or datetime.now(SHANGHAI)
    try:
        anchor = datetime.fromisoformat(payload["deadline_anchor"]) if "deadline_anchor" in payload else now
        if anchor.tzinfo is None or anchor > now+timedelta(minutes=1) or anchor < now-timedelta(days=30):
            raise ValueError
        anchor = anchor.astimezone(SHANGHAI)
    except (TypeError,ValueError):
        raise ValueError("任务计时起点无效，请重新填写限时。") from None
    material_id,color_id = payload.get("material_id"),payload.get("color_id")
    if type(material_id) is not int or type(color_id) is not int:
        raise ValueError("请从学校当前目录选择材料与颜色。")
    material = next((m for m in snapshot["materials"] if m["id"]==material_id),None)
    color = next((c for c in material["colors"] if c["id"]==color_id),None) if material else None
    if not color:
        raise ValueError("学校已变更材料或颜色，请根据最新目录重新选择。")
    period = payload.get("period","")
    if period not in ("","term","break"):
        raise ValueError("请从页面选择所处校历时段。")
    pickup_minutes = payload.get("pickup_minutes",1)
    if type(pickup_minutes) is not int or not 1 <= pickup_minutes <= 120:
        raise ValueError("取件窗口须为 1—120 分钟。")
    first_remaining = max(0,milestone["pieces"]-recovery["accepted"]) if milestone else 0
    checkpoints = [{"label":"首批","pieces":first_remaining,"due":anchor+timedelta(minutes=milestone["minutes"])}] if first_remaining else []
    if recovery["remaining"]:
        checkpoints.append({"label":"全量","pieces":recovery["remaining"],"due":anchor+timedelta(minutes=minutes)})
    ready = payload.get("ready_after",{})
    if not isinstance(ready,dict) or any(key not in ("首批","全量") or type(v) is not int or
                                         not 0 <= v <= 1000000 for key,v in ready.items()):
        raise ValueError("请核对预计完工时间。")
    starts = {p["label"]:max(now,anchor+timedelta(minutes=ready.get(p["label"],0)))
              for p in checkpoints}
    rows = []
    for site in snapshot["sites"]:
        name = site["name"]
        windows = [{"label":p["label"],**pickup_window(site["hours"],starts[p["label"]],p["due"],period,pickup_minutes)}
                   for p in checkpoints]
        available = name in color["sites"]
        has_window = all(w["status"] in ("overlap","verify") for w in windows)
        alternatives = [c for c in material["colors"] if name in c["sites"] and c!=color]
        edits = {}
        if not available and alternatives:
            alternate = alternatives[0]
            edits.update({"color_id":alternate["id"],"color":alternate["name"]})
        for window in windows:
            extra = window.get("minimum_extra",0)
            if extra and window["label"]=="首批":
                edits["first_minutes"] = milestone["minutes"]+extra
            if extra and window["label"]=="全量":
                edits["minutes"] = minutes+extra
        if edits.get("first_minutes",0)>edits.get("minutes",minutes):
            edits["minutes"] = edits["first_minutes"]
        reachable = all(w["status"] in ("overlap","verify") or w.get("minimum_extra") for w in windows)
        if not checkpoints or not (available or alternatives) or not reachable or any(
            edits.get(key,0)>10080 for key in ("minutes","first_minutes")
        ):
            edits = {}
        rows.append({**site, "matches_color":available,"windows":windows,
                     "eligible_to_check":available and has_window,
                     "other_colors":[c["name"] for c in alternatives],"option":edits})
    comparable = [site for site in rows if site["eligible_to_check"]]
    priority = []
    if comparable and checkpoints and all("queue_count" in site for site in comparable):
        lowest = min(r["queue_count"] for r in comparable)
        priority = [r["name"] for r in comparable if r["queue_count"]==lowest]
    return {"source":SOURCE,"snapshot_at":snapshot["fetched_at"],"planned_at":now.isoformat(timespec="seconds"),
            "quantity":quantity,"accepted":recovery["accepted"],"remaining":recovery["remaining"],"period":period,
            "pickup_minutes":pickup_minutes,
            "material":material["name"],"color":color["name"],"unit_points":material["price"],"checkpoints":[
                {**p,"due":p["due"].isoformat(timespec="seconds")} for p in checkpoints],
            "sites":rows,"priority_to_check":priority,"delivery_estimate":None}
