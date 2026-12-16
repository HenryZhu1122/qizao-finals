"""Read the public catalogue and location counters used by the SJTU print page."""

from datetime import date, datetime, timedelta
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
                        sites[name] = {"name":name, "hours":str(site.get("open_hours") or "")[:400],
                                       "address":str(site.get("detail_location") or name)[:240]}
                        names.append(name)
                if names:
                    colors.append({"id":color["id"], "name":color["name"], "sites":sorted(set(names))})
            if colors:
                materials.append({"id":material["id"], "name":material["name"], "price":material.get("price"),
                                  "default_fillrate":material.get("default_fillrate"), "colors":colors})
    if not sites or not materials:
        raise ValueError("Empty campus catalogue")
    try:
        counters = read_result("location-stats",{"locations":sorted(sites)})
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        # Catalogue and opening hours are still useful. Never invent zero queues.
        counters = []
    for row in counters:
        name = row["location"]
        if name not in sites:
            continue
        for key in ("processing_count","queue_count"):
            value = row.get(key)
            if type(value) is int and value >= 0:
                sites[name][key] = value
    now = datetime.now(SHANGHAI)
    for site in sites.values():
        slot = next_slot(site["hours"], now, timedelta(minutes=1), "auto")
        if slot:
            site["next_open"],site["close"] = [t.isoformat(timespec="seconds") for t in slot]
    return {"source":SOURCE, "fetched_at":now.isoformat(timespec="seconds"),
            "calendar":academic_period(now.date()),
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
    """Keep clock ranges attached to their own weekday block, or defer to the site."""
    if re.search(r"寒假|暑假|寒暑假|学期|节假|春节",hours):
        label = {"term":"学期","break":"寒暑假"}.get(period)
        if not label:
            return None
        selected = []
        active = False
        for line in hours.splitlines():
            tags = set(re.findall(r"寒暑假|寒假|暑假|学期|节假|春节",line))
            if tags:
                active = label in tags
                if active and len(tags)>1:
                    return None
                line = line[line.find("周"):] if "周" in line else ""
            if active:
                selected.append(line)
        hours = "\n".join(selected)

    hours = hours.strip()
    blocks = list(re.finditer(r"周([一二三四五六日])(?:\s*至\s*周([一二三四五六日]))?\s*[:：]?",hours))
    if not blocks or blocks[0].start():
        return None
    week = "一二三四五六日"
    schedule = [[] for _ in week]
    clock = re.compile(r"(\d{1,2})[:：](\d{2})\s*[-–—]\s*(\d{1,2})[:：](\d{2})")
    for i,block in enumerate(blocks):
        first,last = week.index(block[1]),week.index(block[2] or block[1])
        text = hours[block.end():blocks[i+1].start() if i+1<len(blocks) else None]
        times = clock.findall(text)
        if first>last or not times or clock.sub("",text).strip(" \r\n\t，,;；、。"):
            return None
        for values in times:
            h1,m1,h2,m2 = map(int,values)
            begin,end = 60*h1+m1,60*h2+m2
            if m1>=60 or m2>=60 or not begin<end<=1440:
                return None
            for day in range(first,last+1):
                schedule[day].append((begin,end))
    return [sorted(times) for times in schedule]


def opening_interval(schedule, start, required):
    day = start.replace(hour=0,minute=0,second=0,microsecond=0)
    for _ in range(8):
        for opening,closing in schedule[day.weekday()]:
            begin = max(start,day+timedelta(minutes=opening))
            end = day+timedelta(minutes=closing)
            if begin+required <= end:
                return begin,end
        day += timedelta(days=1)
    return None


def academic_period(day):
    """SJTU undergraduate calendar https://jwc.sjtu.edu.cn/info/1252/127301.htm.
    The summer course block overlaps summer vacation. Do not infer opening times there.
    """
    if date(2026,9,14) <= day <= date(2027,1,17) or date(2027,2,17) <= day <= date(2027,6,22):
        return "term"
    if date(2027,1,18) <= day <= date(2027,2,16) or date(2027,7,21) <= day <= date(2027,9,5):
        return "break"
    return ""


def next_slot(hours, start, required, period):
    if period != "auto":
        schedule = weekly_schedule(hours,period)
        return opening_interval(schedule,start,required) if schedule else None
    # Resolve each candidate day, not just today's term. Holiday staffing isn't public.
    for i in range(8):
        when = start if not i else (start+timedelta(days=i)).replace(hour=0,minute=0,second=0,microsecond=0)
        d = when.date()
        # Holiday and make-up teaching days do not prove workshop staffing.
        if date(2027,2,5) <= d <= date(2027,2,11) or (
            "其余节假日均正常开放" not in hours and d.year==2027 and (
                (d.month==1 and d.day<=3) or (d.month==4 and 3<=d.day<=5)
                or (d.month==5 and d.day in (1,2,3,4,5,8)) or (d.month==6 and d.day==9)
            )
        ):
            return None
        schedule = weekly_schedule(hours,academic_period(when.date()))
        if not schedule:
            return None
        slot = opening_interval(schedule,when,required)
        if slot and slot[0].date()==when.date():
            return slot
    return None


def pickup_window(hours, start, due, period="", pickup_minutes=1):
    required = timedelta(minutes=pickup_minutes)
    interval = next_slot(hours, start, required, period)
    if not interval:
        return {"status":"deadline_passed" if due <= start else "verify"}
    begin,end = interval
    if begin+required <= due:
        return {"status":"overlap","from":begin.isoformat(timespec="seconds"),
                "to":min(due,end).isoformat(timespec="seconds")}
    return {"status":"deadline_passed" if due <= start else "closed_before_due",
            "next_from":begin.isoformat(timespec="seconds"),"next_to":end.isoformat(timespec="minutes"),
            "minimum_extra":math.ceil((begin+required-due).total_seconds()/60)}


def pickup_impact(windows, reserve, anchor, now, work, requires_kit, deadline):
    """Earliest possible handoff under published hours, conditional on the slice estimate."""
    if not windows:
        return None
    times = {}
    for window in windows:
        begin = window.get("from") or window.get("next_from")
        if not begin:
            return None
        times[window["label"]] = datetime.fromisoformat(begin)+timedelta(minutes=reserve)
    kit = times.get("首批", times["全量"]) if requires_kit else anchor
    end = max(times["全量"],kit+timedelta(minutes=work),now)
    return {"kit_at":kit.isoformat(timespec="seconds"), "full_at":times["全量"].isoformat(timespec="seconds"),
            "finish_at":end.isoformat(timespec="seconds"),
            "margin":math.floor(((anchor+timedelta(minutes=deadline))-end).total_seconds()/60)}


def step_pickups(timing, arrivals, slots, anchor):
    """Group parts needed before the final trip, keeping each planned start feasible."""
    full = max(arrivals.values(), default=0)
    needed = {}
    for step in sorted(timing, key=lambda step: step["start"]):
        if step["start"] >= full:
            break
        for part in step["parts"]:
            if part in arrivals:  # Parts already in hand have no arrival.
                needed.setdefault(part, step["start"])

    trips = []
    while needed:
        due = min(needed.values())
        # Collect all available parts on the trip for the earliest outstanding step.
        parts = sorted(part for part in needed if arrivals[part] <= due)
        slot = max((slots[part] for part in parts), key=lambda w: w["from"])
        end = min(datetime.fromisoformat(slot["to"]), anchor + timedelta(minutes=due))
        trips.append({**slot, "parts":parts, "label":"、".join(map(str,parts))+" 号件",
                      "to":end.isoformat(timespec="seconds")})
        for part in parts:
            del needed[part]
    return trips


def validate_arrivals(arrivals, parts, tasks, quantity, accepted, ready):
    """Only a part already in hand may be absent from the completion times."""
    remaining = quantity-accepted
    if (not isinstance(arrivals,dict) or len(arrivals)>min(5,remaining)
            or any(not isinstance(k,str) or len(k)!=1 or k not in "12345"
                   or type(v) is not int or not 0<=v<=1000000 for k,v in arrivals.items())):
        raise ValueError("请核对各件完工时间。")
    if remaining and (not arrivals or max(arrivals.values())!=ready.get("全量")):
        raise ValueError("待打零件的最晚完工时间须与全量完工时间一致。")

    pending = set(map(int,arrivals))
    referenced = {part for task in tasks for part in task["parts"]}
    if parts is None:
        # Older clients only supplied totals. Each gap in the 1-based part
        # numbers needs at least one accepted piece to account for it.
        if max(pending|referenced,default=0)-len(pending)>accepted:
            raise ValueError("请核对已拿齐的零件和待打件的完工时间。")
        return
    if (not isinstance(parts,list) or not 1<=len(parts)<=5
            or any(not isinstance(p,dict) or type(p.get("done")) is not bool
                   or type(p.get("qty")) is not int or not 1<=p["qty"]<=16 for p in parts)
            or sum(p["qty"] for p in parts)!=quantity
            or sum(p["qty"] for p in parts if p["done"])!=accepted
            or max(referenced,default=0)>len(parts)
            or pending!={i for i,p in enumerate(parts,1) if not p["done"]}):
        raise ValueError("装配零件编号、件数、已拿齐状态和完工时间不一致，请重新排程。")


def pickup_reply(plan):
    """Ground timing claims in a fresh check, never in the model's arithmetic."""
    if not plan["remaining"]:
        return "清单中的零件已经全部拿齐，无需再安排取件。"
    sites = [s for s in plan["sites"] if s["impact"]]
    if not sites:
        return "目前没有能核实取件时段的地点。请看看所选颜色、校历和工坊通知。"
    sites.sort(key=lambda s:-s["impact"]["margin"])
    available = [s["name"] for s in sites if s["eligible_to_check"]]
    lines = [("可先问"+"、".join(available)+"。") if available else "可核对的地点都赶不上当前截止时间。"]
    for site in sites:
        impact = site["impact"]
        margin = impact["margin"]
        full = datetime.fromisoformat(impact["full_at"]).strftime("%m/%d %H:%M")
        end = datetime.fromisoformat(impact["finish_at"]).strftime("%m/%d %H:%M")
        lines.append(f"{site['name']} 最早 {full} 取齐，{end} 完成，"+
                     (f"余 {margin} 分钟。" if margin>=0 else f"超时 {-margin} 分钟。"))
    lines.append("已考虑闭馆和装配时间，机器工时仍是估算，请先向工坊确认。")
    return "\n".join(lines)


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
    if period not in ("","auto","term","break"):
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
    team = payload.get("assembly")
    if team is not None and (not isinstance(team,dict) or type(team.get("work")) is not int
            or not 0<=team["work"]<=720 or type(team.get("requires_kit")) is not bool
            or type(team.get("deadline")) is not int or not 1<=team["deadline"]<=10080):
        raise ValueError("请核对装配时间和交付期限。")
    from .team import steps,run_steps
    tasks=steps(payload.get("tasks",[]),min(5,quantity))
    arrivals=payload.get("arrivals",{})
    if tasks:
        if not team:
            raise ValueError("请核对装配时间和交付期限。")
        validate_arrivals(arrivals,payload.get("part_status"),tasks,quantity,recovery["accepted"],ready)
    rows = []
    for site in snapshot["sites"]:
        name = site["name"]
        windows = [{"label":p["label"],**pickup_window(site["hours"],starts[p["label"]],p["due"],period,pickup_minutes)}
                   for p in checkpoints]
        available = name in color["sites"]
        impact = pickup_impact(windows,pickup_minutes,anchor,now,**team) if available and team and ready else None
        if tasks and available and impact:
            actual={}
            slots={}
            for part,minute in arrivals.items():
                start=max(now,anchor+timedelta(minutes=minute))
                win=pickup_window(site["hours"],start,anchor+timedelta(minutes=team["deadline"]),period,pickup_minutes)
                when=win.get("from") or win.get("next_from")
                if not when:
                    impact=None
                    break
                slots[int(part)]=win
                actual[int(part)]=math.ceil((datetime.fromisoformat(when)-anchor).total_seconds()/60)+pickup_minutes
            if impact:
                timing=run_steps(tasks,actual)
                full=math.ceil((datetime.fromisoformat(impact["full_at"])-anchor).total_seconds()/60)
                finish=max(full,max(x["end"] for x in timing))
                impact.update(finish_at=(anchor+timedelta(minutes=finish)).isoformat(timespec="seconds"),
                              kit_at=(anchor+timedelta(minutes=min(x["start"] for x in timing))).isoformat(timespec="seconds"),
                              margin=team["deadline"]-finish,steps=timing)
                if impact["margin"] >= 0 and all(w["status"]=="overlap" for w in slots.values()):
                    windows[:0] = step_pickups(timing,actual,slots,anchor)
        has_window = all(w["status"]=="overlap" for w in windows)
        if (impact and impact["margin"] < 0) or (tasks and ready and not impact):
            has_window = False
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
        rows.append({**site, "matches_color":available,"windows":windows,"impact":impact,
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
