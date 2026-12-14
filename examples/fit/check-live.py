"""Run independently supplied fixtures against a running service. No API keys needed."""
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

url = sys.argv[1].rstrip("/")
folder = Path(sys.argv[2])
files = Path(__file__).parent


def post(method, data, status=200):
    request = Request(url+"/api/"+method, data=json.dumps(data).encode(),
                      headers={"Content-Type":"application/json"})
    try:
        response = urlopen(request, timeout=95)
    except HTTPError as e:
        response = e
    with response:
        result = json.load(response)
        assert response.status==status, (response.status,result.get("error"))
    return result


def encode(file):
    return b64encode(file.read_bytes()).decode()


def route(plan):
    return next(r for r in plan["routes"] if r["id"]==plan["recommended"])


for entry in json.loads((files/"fixtures.json").read_text(encoding="utf-8-sig")):
    file = folder/entry["file"]
    assert sha256(file.read_bytes()).hexdigest()==entry["sha256"]
    task = dict(stl=encode(file),unit="in" if file.stem in {"torus","idler_riser"} else "mm",
                quantity=2,minutes=480,budget=100,parallel=True)
    if file.stem=="missing_triangle":
        error=post("inspect",task,422)["error"]
        assert "异常有向边" in error
        print(file.name,error)
        continue
    mesh=post("inspect",task)
    if file.stem=="plate_holes":
        assert not any(device["fits"] for device in mesh["devices"])
        print(file.name,"oversize",mesh["size"])
        continue
    result=route(post("plan",task))
    print(file.name,mesh["faces"],result["upper_minutes"],result["cost"])

v1=files/"frame-opening-9mm.stl"
v2=files/"frame-opening-11mm.stl"
base=dict(stl=encode(v1),unit="mm",quantity=6,budget=60,minutes=360,parallel=True,fit_minutes=15)
old=post("plan",base)
assert all(len(r["tracks"])==1 and r["batches"][0]["pieces"]==1 for r in old["candidates"])
new=dict(base,original_quantity=6,replace_failed=True,previous_sha256=old["mesh"]["sha256"],
         spent=4,minutes=280,stl=encode(v2),progress={"accepted":0,"ready_in":{"small":75}},unavailable=["large"])
six=post("revision",new)
assert route(six)["queue"][0]>=75 and route(six)["batches"][1]["pieces"]==5
assert six["input"]["progress"]["remaining"]==6
five=post("revision",dict(new,replace_failed=False))
assert [b["pieces"] for b in route(five)["batches"]]==[1,4]
print("retest with B offline, A ready in 75 min",route(six)["upper_minutes"],route(five)["upper_minutes"])
assert "已验收" in post("revision",dict(new,progress={"accepted":1}),422)["error"]
assert "相同" in post("revision",dict(new,stl=base["stl"]),422)["error"]
header_only=b64encode(b"updated header".ljust(80)+v1.read_bytes()[80:]).decode()
assert "三角网格相同" in post("revision",dict(new,stl=header_only,
                               previous_geometry=old["mesh"]["geometry_sha256"]),422)["error"]
pair = dict(previous_stl=base["stl"],previous_unit="mm")
assert post("inspect",dict(pair,stl=header_only))["same_as_previous"]
assert "三角网格相同" in post("revision",dict(new,**pair,stl=header_only),422)["error"]
assert "不一致" in post("revision",dict(new,previous_stl=new["stl"]),422)["error"]
compare = post("inspect",dict(pair,stl=new["stl"]))
assert not compare["same_as_previous"] and compare["previous_opening"]["min_mm"]==9
assert compare["opening"]["min_mm"]==11
assert post("plan",dict(base,budget=1))["recommended"] is None
assert post("inspect",{"unit":"mm"})["opening"] is None
campus=json.load(urlopen(url+"/api/campus",timeout=30))
print(campus["fetched_at"],[(site["name"],site["queue_count"]) for site in campus["sites"]])
