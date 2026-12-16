"""Verify school-site decisions, queue changes and deadline anchoring."""

from copy import deepcopy
from datetime import datetime, timedelta

from .campus import campus_plan, campus_snapshot, pickup_window, pickup_reply
from .engine import SHANGHAI


def check_step_pickups(snapshot, now):
    def plan(arrivals, tasks, deadline=360, accepted=0):
        payload = dict(quantity=len(arrivals)+accepted, accepted=accepted,
                       minutes=deadline, material_id=1, color_id=1, pickup_minutes=10,
                       assembly=dict(deadline=deadline, work=0, requires_kit=False), tasks=tasks,
                       arrivals=arrivals, ready_after={"全量":max(arrivals.values())})
        return campus_plan(payload,snapshot,now)["sites"]

    def trips(site):
        return [(w["label"],w["from"][11:16],w["to"][11:16]) for w in site["windows"]]

    tasks = [dict(name="装框",parts=[1],minutes=70),dict(name="联调",parts=[2],after=[1],minutes=10)]
    site = plan({"1":20,"2":90},tasks,120)[0]
    assert site["impact"]["finish_at"]=="2026-11-20T11:50:00+08:00"
    assert trips(site)==[("1 号件","10:20","10:30"),("全量","11:30","12:00")]
    # One trip, or both parts required by the same step, needs no early reminder.
    assert len(plan({"1":90,"2":90},tasks)[0]["windows"])==1
    assert len(plan({"1":20,"2":90},[dict(name="合装",parts=[1,2],minutes=10)])[0]["windows"])==1

    # Group available parts, skip parts in hand (5) and ignore independent work.
    parallel = [dict(name="布线",parts=[],minutes=20),dict(name="预装",parts=[1,2,5],minutes=20),
                dict(name="联调",parts=[1,3],after=[1,2],minutes=10)]
    site = plan({"1":10,"2":30,"3":70,"4":120},parallel,accepted=1)[0]
    assert trips(site)==[("1、2 号件","10:30","10:40"),("3 号件","11:10","11:20"),("全量","12:00","16:00")]
    # B115 closes at 11:30. A 10-minute trip starting at 11:25 must move to 13:00.
    site = plan({"1":85,"2":240},tasks)[1]
    assert trips(site)==[("1 号件","13:00","13:10"),("全量","14:00","16:00")]
    assert len(plan({"1":85,"2":105},tasks)[1]["windows"])==1


def check_arrival_consistency(snapshot, now):
    task = dict(quantity=1,minutes=120,material_id=1,color_id=1,pickup_minutes=10,
                assembly=dict(deadline=120,work=0,requires_kit=False),
                tasks=[dict(name="装配",parts=[1],minutes=60)],
                arrivals={"1":90},ready_after={"全量":90})

    def site(**changes):
        return campus_plan({**task,**changes},snapshot,now)["sites"][0]

    assert site()["impact"]["finish_at"]=="2026-11-20T12:40:00+08:00"
    assert not site()["eligible_to_check"]
    # The first category is already in hand, with two copies. A task may
    # start immediately, but the team still needs the second category.
    partial = dict(quantity=3,accepted=2,arrivals={"2":90},
                   part_status=[dict(qty=2,done=True),dict(qty=1,done=False)])
    impact = site(**partial)["impact"]
    assert impact["steps"][0]["start"]==0 and impact["finish_at"]==impact["full_at"]
    assert site(quantity=3,accepted=2,arrivals={"2":90})["impact"]==impact
    assert not site(accepted=1,arrivals={},part_status=[dict(qty=1,done=True)])["windows"]
    for bad in [dict(arrivals={}), dict(arrivals={"1":10}), dict(arrivals={"2":90}),
                dict(arrivals={"1":90,"2":90}),dict(ready_after={}),
                dict(accepted=1),dict(part_status=[dict(qty=1,done=True)]),
                {**partial,"arrivals":{"1":90}}, {**partial,"accepted":1},
                {**partial,"tasks":[dict(name="装配",parts=[3],minutes=10)]},
                dict(part_status=[dict(qty=True,done=False)])]:
        try:
            site(**bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def check_weekday_blocks():
    monday = datetime(2026,12,14,18,tzinfo=SHANGHAI)
    saturday = monday+timedelta(days=5)

    def window(hours, start, period="term"):
        return pickup_window(hours,start,start+timedelta(hours=1),period,10)

    mixed = "周一至周五 09:00-11:30\n周六至周日 18:00–21:00"
    seasonal = "学期：\n"+mixed+"\n寒暑假：周一至周日 09:00-11:00"
    for hours in (mixed,mixed.replace("\n","；"),seasonal):
        assert window(hours,monday)["status"]=="closed_before_due"
        assert window(hours,monday)["next_from"]=="2026-12-15T09:00:00+08:00"
        assert window(hours,saturday)["status"]=="overlap"
        assert window(hours,saturday.replace(hour=10))["status"]=="closed_before_due"
    assert window(seasonal,saturday,"break")["status"]=="closed_before_due"
    assert window(seasonal,saturday.replace(hour=10),"break")["status"]=="overlap"
    for hours in ("周一至周日 09:65-19:00", "周一至周五 08:00-20:00\n周末时间待定",
                  "周一至周日 19:00-18:00", "周五至周二 18:00-19:00"):
        assert window(hours,monday)["status"]=="verify"


def run(live_source=True):
    snapshot = {
        "fetched_at":"2026-11-20T10:00:00+08:00",
        "sites":[{"name":"学创C101", "queue_count":12,"processing_count":1,
                  "hours":"周一至周日 08:00-22:00"},
                 {"name":"龙宾楼负一层B115","queue_count":3,"processing_count":1,
                  "hours":"周一至周五 09:00-11:30, 13:00-16:30"}],
        "materials":[{"id":1,"name":"PLA","price":12,"colors":[
            {"id":1,"name":"随机","sites":["学创C101","龙宾楼负一层B115"]},
            {"id":2,"name":"白色","sites":["学创C101"]}
        ]}]
    }
    now = datetime(2026,11,20,10,tzinfo=SHANGHAI)
    check_step_pickups(snapshot, now)
    check_arrival_consistency(snapshot, now)
    check_weekday_blocks()
    task = {"quantity":6,"minutes":260,"milestone":{"pieces":2,"minutes":125},"material_id":1,
            "color_id":1,"deadline_anchor":now.isoformat()}
    original = campus_plan(task,snapshot,now)
    assert original["priority_to_check"]==["龙宾楼负一层B115"]
    assert original["delivery_estimate"] is None
    # 11:40 completion misses the short queue's morning window.
    kit = campus_plan({**task,"ready_after":{"首批":100,"全量":200}},snapshot,now)
    assert kit["priority_to_check"]==["学创C101"]
    assert kit["sites"][1]["windows"][0]["status"]=="closed_before_due"
    assert campus_plan({**task,"color_id":2},snapshot,now)["priority_to_check"]==["学创C101"]

    changed = deepcopy(snapshot)
    changed["sites"][1]["queue_count"] = 14
    refreshed = campus_plan(task,changed,now+timedelta(minutes=1))
    assert refreshed["priority_to_check"]==["学创C101"]
    assert refreshed["checkpoints"]==original["checkpoints"]

    changed["sites"][1].pop("queue_count")
    assert not campus_plan(task,changed,now)["priority_to_check"]
    now = now.replace(hour=17)
    evening = campus_plan({**task,"deadline_anchor":now.isoformat()},snapshot,now)
    assert evening["priority_to_check"]==["学创C101"]
    assert evening["sites"][1]["windows"][0]["status"]=="closed_before_due"
    white = campus_plan({**task,"deadline_anchor":now.isoformat(),"color_id":2},snapshot,now)
    edit = white["sites"][1]["option"]
    assert edit["color_id"]==1 and edit["first_minutes"]==edit["minutes"]
    assert white["sites"][1]["windows"][0]["next_from"]=="2026-11-23T09:00:00+08:00"
    adjusted = campus_plan({**task,"deadline_anchor":now.isoformat(),"color_id":edit["color_id"],
                            "minutes":edit["minutes"],"milestone":{"pieces":2,"minutes":edit["first_minutes"]}},
                           snapshot,now)
    assert adjusted["priority_to_check"]==["龙宾楼负一层B115"]
    assert all(w["status"]=="overlap" for w in adjusted["sites"][1]["windows"])
    buffered = campus_plan({**task,"deadline_anchor":now.isoformat(),"color_id":2,"pickup_minutes":15},snapshot,now)
    assert buffered["sites"][1]["option"]["minutes"]==edit["minutes"]+14
    assert campus_plan({**task,"color_id":2},snapshot,now.replace(hour=10))["sites"][1]["option"]=={
        "color_id":1,"color":"随机"}
    partial = campus_plan({**task,"deadline_anchor":now.isoformat(),"accepted":2},snapshot,now)
    assert partial["checkpoints"][0]["label"]=="全量" and partial["remaining"]==4

    seasonal = deepcopy(snapshot)
    seasonal["sites"][0]["hours"] = "春季学期、秋季学期：周一至周日8:00-22:00\n寒暑假：周一至周日18:00-22:00"
    task = {**task,"deadline_anchor":now.isoformat(),"minutes":45,"milestone":None}
    assert campus_plan(task,seasonal,now)["sites"][0]["windows"][0]["status"]=="verify"
    assert campus_plan({**task,"period":"term"},seasonal,now)["sites"][0]["windows"][0]["status"]=="overlap"
    assert campus_plan({**task,"period":"break"},seasonal,now)["sites"][0]["windows"][0]["minimum_extra"]==16
    last_minutes = campus_plan({**task,"deadline_anchor":now.replace(hour=16,minute=25).isoformat(),
                                "minutes":20,"pickup_minutes":15},snapshot,now.replace(hour=16,minute=25))
    assert last_minutes["sites"][1]["windows"][0]["next_from"]=="2026-11-23T09:00:00+08:00"

    # Cross the Jan 18 winter-break boundary while waiting for the next window.
    t = datetime(2027,1,17,22,1,tzinfo=SHANGHAI)
    hours = seasonal["sites"][0]["hours"]
    future = pickup_window(hours,t,t+timedelta(days=1),"auto",10)
    assert future["from"]=="2027-01-18T18:00:00+08:00"
    unknown = pickup_window(hours,t.replace(year=2028),t.replace(year=2028)+timedelta(days=1),"auto",10)
    assert unknown["status"]=="verify"
    evening = datetime(2026,12,12,21,30,tzinfo=SHANGHAI)
    team = dict(task,period="auto",deadline_anchor=evening.isoformat(),minutes=240,
                milestone={"pieces":4,"minutes":180},ready_after={"首批":83,"全量":207},
                pickup_minutes=10,assembly=dict(work=60,requires_kit=True,deadline=240))
    after_hours = campus_plan(team,seasonal,evening)
    assert not after_hours["priority_to_check"]
    reply = pickup_reply(after_hours)
    assert "赶不上" in reply and "12/13 09:10" in reply and "12/14 10:10" in reply
    assert after_hours["sites"][0]["impact"]["finish_at"]=="2026-12-13T09:10:00+08:00"
    assert after_hours["sites"][1]["impact"]["finish_at"]=="2026-12-14T10:10:00+08:00"
    once = campus_plan(dict(team,milestone=None,minutes=180,ready_after={"全量":166}),seasonal,evening)
    assert once["sites"][0]["impact"]["margin"]==-460
    assert len(once["checkpoints"])==1
    if not live_source:
        print("Offline campus scenarios passed.")
        return
    live = campus_snapshot()
    assert live["sites"] and live["materials"] and any("queue_count" in site for site in live["sites"])
    print("Campus scenarios passed, including live source.")
    print(live["fetched_at"],[(s["name"],s.get("queue_count")) for s in live["sites"]])


if __name__=="__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline",action="store_true",help="Skip the live campus API check.")
    run(live_source=not parser.parse_args().offline)
