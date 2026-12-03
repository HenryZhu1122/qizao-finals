"""Verify the contest scenario through the running HTTP service and save evidence."""

import base64
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from .engine import box, stl_bytes

BASE = "http://127.0.0.1:8796"


def post(data, endpoint="plan"):
    request = Request(f"{BASE}/api/{endpoint}",data=json.dumps(data).encode(),
                      headers={"Content-Type":"application/json"})
    try:
        response = urlopen(request,timeout=100)
    except HTTPError as error:
        response = error
    with response:
        return response.status,json.load(response)


def run():
    defaults = dict(quantity=6,budget=65,minutes=350)
    status,first = post(defaults)
    assert status==200 and first["recommended"]=="large",first
    assert first["routes"][0]["angle"]==90 and first["routes"][0]["plates"]==3
    assert first["routes"][1]["plates"]==2
    for route in first["routes"]:
        assert sum(m["pieces"]*m["repeats"] for m in route["measurements"])==6
        assert sum(m["seconds"]*m["repeats"] for m in route["measurements"])==route["machine_seconds"]
        assert all(m["engine"].startswith("PrusaSlicer") and m["seconds"]>0 for m in route["measurements"])

    status,disruption = post({**defaults,"unavailable":["large"]})
    assert status==200 and disruption["recommended"] is None
    extension = disruption["tradeoffs"][0]["extra_minutes"]
    assert extension>0 and disruption["tradeoffs"][0]["extra_budget"]==0
    status,recovery = post({**defaults,"unavailable":["large"],"minutes":350+extension})
    assert status==200 and recovery["recommended"]=="small"

    status,queue = post({**defaults,"minutes":325})
    assert status==200 and queue["recommended"] is None
    assert next(r for r in queue["routes"] if r["id"]=="large")["outcome"]=="uncertain"
    status,price = post({**defaults,"budget":45})
    assert status==200 and price["recommended"] is None and len(price["tradeoffs"])==2

    status,bad = post({**defaults,"stl":base64.b64encode(stl_bytes(box(20,20,5)[:-1])).decode()})
    assert status==422 and "异常有向边" in bad["error"]
    status,oversized = post({**defaults,"stl":base64.b64encode(stl_bytes(box(240,240,7))).decode()})
    assert status==200 and not oversized["routes"] and len(oversized["unavailable"])==2
    status,bad_input = post({**defaults,"quantity":True})
    assert status==422
    status,upload = post({**defaults,"quantity":1,"stl":base64.b64encode(stl_bytes(box(20,18,4))).decode()})
    assert status==200 and upload["recommended"]=="small" and upload["mesh"]["size"]==[20,18,4]
    ascii_stl = ("solid sample\n" + "".join(
        "facet normal 0 0 0\nouter loop\n" +
        "".join("vertex " + " ".join(map(str,point)) + "\n" for point in face) +
        "endloop\nendfacet\n" for face in box(1,1,0.5)) + "endsolid sample\n").encode()
    ascii_request = {"stl":base64.b64encode(ascii_stl).decode(),"unit":"in"}
    status,preview = post(ascii_request,"inspect")
    assert status==200 and preview["size"]==[25.4,25.4,12.7]
    assert preview["faces"]==len(preview["preview"])==12 and all(r["fits"] for r in preview["devices"])
    status,inches_plan = post({**defaults,**ascii_request,"quantity":1})
    assert status==200 and inches_plan["mesh"]["size"]==preview["size"] and inches_plan["mesh"]["unit"]=="in"
    status,invalid_units = post({**ascii_request,"unit":"meters"},"inspect")
    assert status==422 and "单位" in invalid_units["error"]
    status,oversized_preview = post({"stl":base64.b64encode(stl_bytes(box(240,240,7))).decode()},"inspect")
    assert status==200 and not any(r["fits"] for r in oversized_preview["devices"])
    status,invalid_bytes = post({"stl":base64.b64encode(b"not STL").decode()},"inspect")
    assert status==422
    status,multiple_solids = post({**ascii_request,"stl":base64.b64encode(ascii_stl*2).decode()},"inspect")
    assert status==422 and "异常有向边" in multiple_solids["error"]
    status,open_mesh_preview = post({"stl":base64.b64encode(stl_bytes(box(2,2,2)[:-1])).decode()},"inspect")
    assert status==422 and open_mesh_preview==bad

    new = dict(quantity=6,budget=60,minutes=260,parallel=True,milestone={"pieces":2,"minutes":125})
    status,parallel = post(new)
    assert status==200 and parallel["evaluation"]["feasible_single"] is None
    small_first = next(r for r in parallel["candidates"] if r["id"]==parallel["recommended"])
    baseline = next(r for r in parallel["candidates"] if r["id"]=="parallel-3-3")
    assert small_first["upper_minutes"] <= 260 and small_first["first_upper"] <= 125
    assert baseline["first_upper"] > 125 and baseline["upper_minutes"]==small_first["upper_minutes"]
    assert len(small_first["tracks"])==2 and sum(t["quantity"] for t in small_first["tracks"])==6
    assert all([b["pieces"] for b in t["batches"]]==[1,2] for t in small_first["tracks"])
    assert all(t["batches"][1]["latest_start"] >= t["batches"][0]["latest_end"] for t in small_first["tracks"])
    assert small_first["upper_minutes"]==max(t["upper_minutes"] for t in small_first["tracks"])
    margin = small_first["delay_margins"]["large"]
    assert margin==9
    status,at_margin = post({**new,"delays":{"large":margin}})
    assert status==200 and at_margin["recommended"]==small_first["id"]
    assert next(r for r in at_margin["routes"] if r["id"]==small_first["id"])["delay_margins"]["large"]==0
    status,past_margin = post({**new,"delays":{"large":margin+1}})
    assert status==200 and past_margin["recommended"] is None
    assert past_margin["tradeoffs"][0]["extra_first_minutes"]==1

    status,no_split = post({**new,"parallel":False})
    assert status==200 and no_split["recommended"] is None and no_split["evaluation"]["split_count"]==0

    status,delayed = post({**new,"delays":{"small":0,"large":15}})
    assert status==200 and delayed["recommended"] is None
    assert delayed["evaluation"]["fresh_slices"]==0 and delayed["evaluation"]["reused_slices"]==6
    relaxation = delayed["tradeoffs"][0]
    assert relaxation["extra_first_minutes"]==6 and relaxation["extra_minutes"]==relaxation["extra_budget"]==0
    status,replanned = post({**new,"delays":{"small":0,"large":15},
                             "milestone":{"pieces":2,"minutes":125+relaxation["extra_first_minutes"]}})
    assert status==200 and replanned["recommended"]==small_first["id"]

    status,one_device = post({**new,"unavailable":["large"]})
    assert status==200 and one_device["recommended"] is None and one_device["evaluation"]["split_count"]==0
    assert one_device["tradeoffs"][0]["extra_minutes"]==154
    status,invalid_milestone = post({**new,"milestone":{"pieces":6,"minutes":125}})
    assert status==422

    recovery_case = {**new,"unavailable":["large"],"minutes":320,
                     "progress":{"accepted":2,"spent":14,"ready_in":{}}}
    status, partial = post(recovery_case)
    assert status==200 and partial["recommended"]=="small" and partial["input"]["milestone"] is None
    replacement = next(r for r in partial["routes"] if r["id"]==partial["recommended"])
    assert replacement["tracks"][0]["quantity"]==4
    assert replacement["upper_minutes"]<=320 and replacement["cost"]==round(14+replacement["remaining_cost"],2)
    assert partial["input"]["requested_milestone"]["pieces"]==2
    status, reduced_first = post({**new,"progress":{"accepted":1,"spent":0,"ready_in":{"large":65}}})
    assert status==200 and reduced_first["input"]["milestone"]=={"pieces":1,"minutes":125}
    assert all(t["queue"]==[65,65] for r in reduced_first["routes"] for t in r["tracks"] if t["id"]=="large")
    status, cost_overrun = post({**recovery_case,"progress":{"accepted":2,"spent":59}})
    assert status==200 and cost_overrun["recommended"] is None and cost_overrun["tradeoffs"][0]["extra_budget"]>0
    status, fully_accepted = post({**recovery_case,"progress":{"accepted":6,"spent":25}})
    assert status==200 and fully_accepted["completed"] and not fully_accepted["routes"]
    assert fully_accepted["evaluation"]["fresh_slices"]==fully_accepted["evaluation"]["reused_slices"]==0
    status, invalid_progress = post({**recovery_case,"progress":{"accepted":7,"spent":14}})
    assert status==422 and "已验收" in invalid_progress["error"]
    out = Path(__file__).resolve().parent / "demo-evidence.json"
    out.write_text(json.dumps({"baseline":first,"machine_offline":disruption,"recovery":recovery,
                               "uncertain_queue":queue,"competing_relaxations":price,"uploaded_box":upload,
                               "open_mesh":bad,"oversized":oversized,"invalid_input":bad_input,
                               "ascii_inches_preview":preview,"ascii_inches_plan":inches_plan,
                               "invalid_units":invalid_units,"oversized_preview":oversized_preview,
                               "invalid_bytes":invalid_bytes,"open_mesh_preview":open_mesh_preview,
                               "multiple_solids":multiple_solids,
                               "at_delay_margin":at_margin,"past_delay_margin":past_margin,
                               "parallel_milestone":parallel,"single_only":no_split,"delayed_b":delayed,
                               "replanned_milestone":replanned,"parallel_disabled_by_outage":one_device,
                               "invalid_milestone":invalid_milestone,"production_recovery":partial,
                               "reduced_first_milestone":reduced_first,"recovery_cost_overrun":cost_overrun,
                               "all_accepted":fully_accepted,"invalid_progress":invalid_progress},
                              ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"29 HTTP scenarios passed. First delivery improved by {baseline['first_upper']-small_first['first_upper']} min.")
    print(f"Recovery: 2 already accepted, {replacement['tracks'][0]['quantity']} planned on A, "
          f"upper bound {replacement['upper_minutes']} min, total estimate ¥{replacement['cost']:.2f}.")
    print(out)


if __name__=="__main__":
    run()
